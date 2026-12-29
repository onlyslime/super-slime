import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {withReadDeadline} from './transfer.js'
import {PartTransfers} from './part-transfers.js'
import {EarlierModules,writeRevision} from './previous-modules.js'
import {brotliDecompressSync,gunzipSync} from 'node:zlib'
import {dirname,join,resolve,isAbsolute} from 'node:path'
import {existsSync,readFileSync,writeFileSync,renameSync,lstatSync,statSync,mkdirSync} from 'node:fs'
import {lstat,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises'
import {bundled,closure,type FeatureState,type Library,type Part} from '../shared/modules.js'

const digest=(data:Buffer)=>createHash('sha256').update(data).digest('hex')
export function checkRepository(source:string) {
  if(!source)return ''
  if(isAbsolute(source)&&!source.startsWith('\\\\')&&!source.startsWith('//'))return resolve(source)
  let u:URL
  try{u=new URL(source)}catch{throw Error('请选择存有功能包的本地文件夹或填写 HTTPS 仓库地址')}
  if((u.protocol!=='https:'&&!(u.protocol==='http:'&&u.hostname==='127.0.0.1'))||u.username||u.password||u.search||u.hash)throw Error('仅支持没有附加参数的 HTTPS 仓库地址')
  return u.href.replace(/\/?$/,'/')
}

function makeFolder(path:string){
  mkdirSync(path,{recursive:true})
  if(lstatSync(path).isSymbolicLink()) throw Error('应用缓存不能使用目录链接')
}
type Transfer=(bytes:number,total:number)=>void
class TemporaryResponse extends Error {}
async function fetchPart(source:string,p:Part,signal:AbortSignal,progress?:Transfer){
  const url=p.remote?new URL(p.remote):new URL(p.key+'.ssm',source)
  let high=0
  const report=(n:number)=>{if(n>=high){high=n;progress?.(n,p.size)}}
  const once=()=>withReadDeadline(signal,async(active,touch)=>{
    const response=await fetch(url,{redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:active})
    if(!response.ok||!response.body){
      await response.body?.cancel().catch(()=>{})
      const message='获取功能文件失败，状态码 '+response.status
      if([408,500,502,503,504].includes(response.status)&&!response.headers.has('retry-after'))throw new TemporaryResponse(message)
      throw Error(message)
    }
    const chunks:Uint8Array[]=[]
    let size=0,last=0
    report(0)
    for await(const data of response.body){
      active.throwIfAborted()
      if(!data.length)continue
      touch()
      size+=data.length
      if(size>p.size)throw Error('功能文件的大小与清单不符')
      if(Date.now()-last>=125||size===p.size){last=Date.now();report(size)}
      chunks.push(data)
    }
    return Buffer.concat(chunks)
  })
  // Only retry transient transport errors. A cancelled action, a bad hash,
  // an incorrect size or a server with its own Retry-After must stop here.
  try{return await once()}catch(e){
    signal.throwIfAborted()
    if(!(e instanceof TemporaryResponse||e instanceof TypeError&&e.cause))throw e
    await delay(500,undefined,{signal})
    return once()
  }
}
/** The root manifest is shipped with the shell. Servers can only send a byte-for-byte match. */
export class Features {
  readonly library?:Library
  readonly base:string
  readonly root:string
  readonly source:()=>string
  readonly earlier?:EarlierModules
  private readonly verified=new Map<string,string>()
  readonly usage=new Map<string,Set<string>>()
  readonly inFlight=new PartTransfers()
  constructor(base:string,data:string,source:()=>string) {
    this.base=base
    this.source=source
    const file=join(base,'library.json')
    this.root=join(data,'features')
    if(!existsSync(file))return
    const lib=this.library=JSON.parse(readFileSync(file,'utf8')) as Library
    if(lib.platform!=='windows'||!/^[\da-f]{20}$/.test(lib.revision))throw Error('功能清单异常')
    makeFolder(this.root)
    this.root=join(this.root,lib.revision)
    makeFolder(this.root)
    for(const key of ['plugins','chunks','vendor'])makeFolder(join(this.root,key))
    for(const [key,p]of Object.entries(lib.parts)){
      if(p.codec!==undefined&&(p.codec!=='br'||p.remote))throw Error('不支持此模块压缩格式')
      if(p.font){
        const {family,weight,style}=p.font
        const exact=p.remote?.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/katex@\d+\.\d+\.\d+\/dist\/fonts\/(KaTeX_[a-zA-Z0-9-]+\.woff2)$/)
        if(!exact||key!=='vendor/'+exact[1]||!/^KaTeX_[A-Za-z0-9]+$/.test(family)||
          !exact[1].startsWith(family+'-')||!['400','700'].includes(weight)||!['normal','italic'].includes(style)||
          p.key!==p.hash||p.size!==p.bytes||p.bytes>256*1024||p.imports.length)throw Error('公式字体清单无效')
      }
      const ok=!!p.font||(p.remote
        ? /^vendor\/[a-z0-9-]+\.cjs$/.test(key)&&p.key===p.hash&&p.size===p.bytes&&/^https:\/\/cdn\.jsdelivr\.net\/npm\/(?:@pdf-lib\/)?[a-z0-9-]+@\d+\.\d+\.\d+\/[\w./-]+\.c?js$/.test(p.remote)&&!p.remote.includes('..')
        : /^(plugins|chunks)\/[a-zA-Z0-9._-]+\.mjs$/.test(key))
      if(!ok||key!==p.path||![p.hash,p.key].every(s=>/^[0-9a-f]{64}$/.test(s))||![p.bytes,p.size].every(n=>Number.isSafeInteger(n)&&n>0&&n<=20*1024*1024))throw Error('功能清单路径无效')
    }
    this.earlier=new EarlierModules(this.root,lib)
    if(!existsSync(join(this.root,'revision.json')))writeRevision(this.root,lib)
    try{
      const state=JSON.parse(readFileSync(join(this.root,'state.json'),'utf8'))
      for(const [key,names] of Object.entries(state)){
        if(!Object.hasOwn(lib.initial,key)||!Array.isArray(names))continue
        const actual=new Set<string>()
        for(const name of names)if(typeof name==='string'&&Object.hasOwn(lib.parts,name)&&this.present(lib.parts[name]))actual.add(name)
        if(actual.size)this.usage.set(key,actual)
      }
    }catch{/* Repair missing items on the next open. */}
  }
  private present(p:Part) {
    try{
      const path=join(this.root,p.path)
      if(lstatSync(dirname(path)).isSymbolicLink())return false
      const stat=lstatSync(path)
      return stat.isFile()&&stat.size===p.bytes&&stat.nlink===1
    }catch{return false}
  }
  // The cache screen and the next launch must not report equal-length
  // corruption as ready. Read each distinct body once per file identity.
  // Execution always does its own fresh byte verification in file().
  private valid(p:Part){
    const file=join(this.root,p.path)
    try{
      if(lstatSync(dirname(file)).isSymbolicLink())return false
      const st=lstatSync(file,{bigint:true})
      if(!st.isFile()||Number(st.size)!==p.bytes||st.nlink!==1n)return false
      const stamp=[st.dev,st.ino,st.ctimeNs,st.mtimeNs,st.size].join('/')
      if(this.verified.get(p.path)===stamp)return true
      this.verified.delete(p.path)
      if(digest(readFileSync(file))!==p.hash)return false
      this.verified.set(p.path,stamp)
      return true
    }catch{return false}
  }
  private save(){
    const file=join(this.root,'state.json'),temp=file+'.'+randomUUID()+'.tmp'
    const content=Object.fromEntries(Array.from(this.usage,([id,parts])=>[id,Array.from(parts).sort()]))
    writeFileSync(temp,JSON.stringify(content),{flag:'wx'})
    renameSync(temp,file)
  }
  private repository(){
    const custom=this.source()
    if(custom)return checkRepository(custom)
    const home=dirname(this.base)
    for(const dir of [join(home,'modules'),resolve(home,'..','super-slime-modules','windows')]){
      if(existsSync(join(dir,'library.json')))return dir
    }
    return checkRepository(this.library?.repository||'')
  }
  state():FeatureState {
    const lib=this.library
    if(!lib)return bundled
    const usage:Record<string,number>={}
    const all=new Set<string>(),cached:string[]=[],damaged:string[]=[]
    const bad=new Set<string>()
    for(const [id,set]of this.usage){
      usage[id]=0
      let invalid=false
      for(const name of set){
        if(bad.has(name)||!all.has(name)&&!this.valid(lib.parts[name])){
          bad.add(name);invalid=true;continue
        }
        all.add(name);usage[id]+=lib.parts[name].bytes
      }
      if(invalid)damaged.push(id)
      else if(closure(lib,lib.initial[id]).every(p=>set.has(p)))cached.push(id)
    }
    const source=this.repository()
    const providers=Object.values(lib.parts).filter(p=>p.remote).map(p=>p.remote!)
    return {modular:true,source,providers,local:!!source&&isAbsolute(source),version:lib.version,cached,usage,damaged,bytes:Array.from(all).reduce((total,name)=>total+lib.parts[name].bytes,0)}
  }
  private async reuse(p:Part,signal:AbortSignal) {
    // Catalog or adapter changes may change the revision without changing the provider.
    // Never trust an older manifest, user-visible path or index, only the new pinned digest.
    const versions=await readdir(dirname(this.root),{withFileTypes:true})
    for(const version of versions){
      if(!version.isDirectory()||version.isSymbolicLink()||!/^[0-9a-f]{20}$/.test(version.name)||version.name===this.library?.revision)continue
      const path=join(dirname(this.root),version.name,p.path)
      try{
        signal.throwIfAborted()
        if((await lstat(dirname(path))).isSymbolicLink())continue
        const s=await lstat(path)
        if(s.isFile()&&s.nlink===1&&s.size===p.bytes){
          const bytes=await readFile(path,{signal})
          if(digest(bytes)===p.hash)return bytes
        }
      }catch{signal.throwIfAborted()}
    }
  }
  private async file(p:Part,signal:AbortSignal,progress?:Transfer) {
    signal.throwIfAborted()
    const file=join(this.root,p.path)
    if(lstatSync(dirname(file)).isSymbolicLink())throw Error('缓存目录不能是链接')
    if(existsSync(file)){
      const st=await lstat(file)
      if(!st.isFile()||st.nlink!==1)throw Error('缓存路径无效，请检查应用数据目录')
      if(st.size===p.bytes&&digest(await readFile(file))===p.hash)return
    }
    this.verified.delete(p.path)
    const source=this.repository()
    const local=isAbsolute(source)?join(source,p.key+'.ssm'):''
    // A matching unpacked module from an older release is also usable offline.
    // Only the hash and length in the current application decide compatibility.
    let body:Buffer|undefined=p.remote||!local||!existsSync(local)?await this.reuse(p,signal):undefined
    if(!body){
      if(!source&&!p.remote)throw Error('缺少工具文件，请从原压缩包重新解压 modules 文件夹。')
      let data:Buffer
      try{
        if(local&&(!p.remote||existsSync(local))){
          const meta=await lstat(local)
          if(!meta.isFile()||meta.size!==p.size)throw Error('文件类型或长度有误')
          data=await readFile(local,{signal})
        }else data=await fetchPart(source,p,signal,progress)
      }catch{
        signal.throwIfAborted()
        throw Error(p.remote?'暂时无法获取所需组件，请检查网络后重试':isAbsolute(source)?'本机仓库缺少当前版本需要的文件，请重新选择仓库':'功能文件获取失败，请检查网络后重试')
      }
      if(data.length!==p.size||digest(data)!==p.key)throw Error('功能文件校验失败，未启用')
      const unpack=p.codec==='br'?brotliDecompressSync:gunzipSync
      body=p.remote?data:unpack(data,{maxOutputLength:p.bytes})
    }
    if(body.length!==p.bytes||digest(body)!==p.hash)throw Error('功能模块内容不一致，已停止加载')
    const temp=file+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(temp,body,{flag:'wx',signal})
      signal.throwIfAborted()
      await rename(temp,file)
    }finally{await rm(temp,{force:true}).catch(()=>{})}
  }
  async ensure(id:string,signal:AbortSignal,target?:string,progress?:Transfer):Promise<string>{
    if(!this.library)return ''
    const lib=this.library
    if(!Object.hasOwn(lib.initial,id))throw Error('工具不在本机安装清单内')
    const names=closure(lib,target?[target]:lib.initial[id])
    const fonts=names.filter(name=>lib.parts[name].font)
    const measured=fonts.length?names.filter(name=>lib.parts[name].remote):[]
    const total=measured.reduce((sum,k)=>sum+lib.parts[k].size,0)
    const received=new Map<string,number>(),complete=new Set<string>()
    const load=async(name:string)=>{
      const part=lib.parts[name]
      const tick=total?(n:number)=>{
        if(!part.remote||signal.aborted)return
        received.set(name,n)
        progress?.([...received.values()].reduce((a,b)=>a+b,0),total)
      }:progress
      await this.inFlight.get(name,signal,(stop,emit)=>this.file(part,stop,emit),tick)
      complete.add(name)
      if(total&&part.remote)tick?.(part.size,part.size)
    }
    try{
      for(const name of names)if(!lib.parts[name].font)await load(name)
      for(let start=0;start<fonts.length;start+=5){
        signal.throwIfAborted()
        const batch=await Promise.allSettled(fonts.slice(start,start+5).map(load))
        for(const item of batch)if(item.status==='rejected')throw item.reason
      }
      signal.throwIfAborted()
      return join(this.root,target??lib.initial[id][0])
    }finally{
      // A partial preparation is reusable and removable but never counted as ready.
      if(complete.size){
        const used=this.usage.get(id)??new Set<string>()
        const previous=used.size
        complete.forEach(name=>used.add(name))
        this.usage.set(id,used)
        if(previous!==used.size)this.save()
      }
    }
  }
  async formulaFonts(){
    const lib=this.library
    if(!lib)return []
    const fonts=Object.values(lib.parts).filter(p=>p.font)
    if(!fonts.length)return []
    if(fonts.length!==20||!fonts.every(p=>this.usage.get('science.latex')?.has(p.path)))throw Error('请重新打开公式工具以准备字体')
    const output=[]
    for(const p of fonts){
      const path=join(this.root,p.path)
      if(lstatSync(dirname(path)).isSymbolicLink()||!this.present(p))throw Error('公式字体缓存不完整，请重新打开工具')
      const bytes=await readFile(path)
      if(bytes.length!==p.bytes||digest(bytes)!==p.hash)throw Error('字体校验失败，请重新打开工具')
      output.push({...p.font!,data:bytes.toString('base64')})
    }
    return output
  }
  async remove(id:string) {
    if(!this.library||!this.usage.has(id))throw Error('此工具未缓存')
    if(this.inFlight.size)throw Error('请等待功能文件就绪')
    const old=this.usage.get(id)!
    this.usage.delete(id)
    for(const name of old){
      if(Array.from(this.usage.values()).some(set=>set.has(name)))continue
      const p=this.library.parts[name],file=join(this.root,name)
      this.verified.delete(p.path)
      if(!lstatSync(dirname(file)).isSymbolicLink()&&this.present(p)&&digest(await readFile(file))===p.hash)await rm(file,{force:true})
    }
    this.save()
    return this.state()
  }
}
