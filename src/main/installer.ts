import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { packages, dirFor, archiveName, packageSize, type Asset } from './packages.js'

import {withReadDeadline} from './transfer.js'

const run=promisify(execFile)
const tar=join(process.env.SystemRoot??'C:\\Windows','System32','tar.exe')
const marker='super-slime-component.json'
type Progress=(value:number,label:string,received?:number,total?:number)=>void
const size=async(path:string)=>(await stat(path).catch(()=>null))?.size??0

export async function verifyAsset(file:string,asset:Asset) {
  if(await size(file)!==asset.size) throw new Error('文件长度不正确，请重新下载 '+archiveName(asset))
  const hash=createHash(asset.sha512?'sha512':'sha256')
  for await(const chunk of createReadStream(file))hash.update(chunk)
  if(hash.digest('hex')!==(asset.sha512??asset.sha256)?.toLowerCase()) throw new Error('官方校验值不匹配，已阻止安装 '+archiveName(asset))
}

export async function download(asset:Asset,file:string,signal:AbortSignal,update:(n:number)=>void) {
  const prior=await lstat(file).catch(()=>null)
  if(prior&&(!prior.isFile()||prior.isSymbolicLink()||prior.nlink!==1))throw Error('缓存路径异常')
  if(prior&&prior.size>asset.size)await rm(file)
  let errors=0,direct=asset.url
  while(await size(file)<asset.size) {
    signal.throwIfAborted()
    let offset=await size(file)
    const initial=offset
    const end=Math.min(offset+1048575,asset.size-1)
    try{
      await withReadDeadline(signal,async(active,touch)=>{
        const response=await fetch(direct,{
          headers:{'Accept':'application/octet-stream','Accept-Encoding':'identity',Range:'bytes='+offset+'-'+end,'User-Agent':'super-slime-ComponentManager/1.0'},
          credentials:'omit',referrerPolicy:'no-referrer',signal:active
        })
        if(!response.url.startsWith('https://')||!response.body)throw new Error('下载地址不可用')
        const partial=response.status===206
        const expected=partial?end+1:asset.size
        const length=response.headers.get('content-length')
        const encoding=response.headers.get('content-encoding')
        if(!partial&&response.status!==200||encoding&&encoding.toLowerCase()!=='identity'||
          length!==null&&Number(length)!==(partial?end+1-offset:asset.size)||
          (partial?response.headers.get('content-range')!=='bytes '+offset+'-'+end+'/'+asset.size:response.headers.has('content-range'))){
          await response.body.cancel()
          throw new Error('服务器返回的分段或长度信息不符，HTTP '+response.status)
        }
        direct=response.url
        // Windows append handles cannot truncate an old prefix after HTTP 200.
        const handle=await open(file,!partial&&offset?'r+':'a')
        try{
          const status=await handle.stat()
          if(status.size!==offset||status.nlink!==1||!status.isFile())throw new Error('缓存已发生变更')
          // If Range is ignored, consume this complete response once. Never
          // concatenate it with an old prefix, or restart another full request.
          if(!partial&&offset){await handle.truncate(0);offset=0;update(0)}
          touch()
          for await(const value of response.body) {
            active.throwIfAborted()
            if(offset+value.length>expected)throw new Error('下载内容超出预期')
            if(!value.length)continue
            await handle.writeFile(value)
            offset+=value.length
            touch()
            update(offset)
          }
        }finally{await handle.close()}
        if(offset!==expected)throw new Error('未收到完整分段')
      })
      errors=0
    }catch(e) {
      signal.throwIfAborted()
      if(offset>initial && await size(file)>initial) errors=0
      if(++errors>=6)throw new Error('下载中断，重试时可继续。'+((e as Error).cause instanceof Error?((e as Error).cause as Error).message:(e as Error).message))
      if(offset<=initial)direct=(errors%2&&asset.fallback)||asset.url
      await delay(500*errors,undefined,{signal})
    }
  }
  signal.throwIfAborted()
  try{await verifyAsset(file,asset)}catch(e){await rm(file,{force:true});throw e}
}

async function unpack(archive:string,target:string,signal:AbortSignal,extra:string[]=[],selected:string[]=[]) {
  await mkdir(target,{recursive:true})
  await run(tar,['-xf',archive,'-C',target,...extra,...selected],{signal,windowsHide:true,timeout:180000,cwd:target})
}
async function installOcr(assets:string[],dir:string,scratch:string,signal:AbortSignal) {
  // Extract the official installer without running it. The 7-Zip SFX contains a standard 7z archive.
  const sfx=await readFile(assets[1])
  const pos=sfx.lastIndexOf(Buffer.from('377abcaf271c','hex'))
  if(pos<=0)throw new Error('无法读取官方解包工具')
  const temp=join(scratch,'7z.7z')
  await writeFile(temp,sfx.subarray(pos),{flag:'wx'})
  await unpack(temp,scratch,signal,[],['7z.exe','7z.dll','License.txt'])
  await run(join(scratch,'7z.exe'),['x','-aoa','-bsp0',assets[0],'-o'+dir,'tesseract.exe','*.dll','tessdata\\*'],{signal,windowsHide:true,timeout:120000,cwd:scratch})
  await mkdir(join(dir,'tessdata'),{recursive:true})
  for(const [i,name] of ['chi_sim','eng'].entries())await copyFile(assets[i+2],join(dir,'tessdata',name+'.traineddata'))
}
async function ownership(root:string,id:string) {
  const dest=dirFor(root,id)
  if(dirname(resolve(dest))!==resolve(root))throw new Error('组件路径异常')
  const st=await lstat(dest).catch(()=>null)
  if(!st)return false
  const meta=await readFile(join(dest,marker),'utf8').then(s=>JSON.parse(s)).catch(()=>null)
  if(!st.isDirectory()||st.isSymbolicLink()||meta?.owner!=='super-slime'||meta?.id!==(packages[id].base??id)) throw new Error('该文件夹不属于 super-slime，已保留原状')
  return true
}
export async function removePackage(root:string,id:string) {
  if(!await ownership(root,id)) throw new Error('只能卸载本应用安装的组件')
  const dest=dirFor(root,id)
  await rm(dest,{recursive:true,force:true,maxRetries:3})
}
export async function installPackage(
  root:string,id:string,signal:AbortSignal,progress:Progress,local?:string
) {
  const dest=dirFor(root,id)
  id=packages[id].base??id
  const bundle=packages[id],total=packageSize(id)
  await mkdir(root,{recursive:true})
  if((await lstat(root)).isSymbolicLink()) throw new Error('组件根目录不能是符号链接')
  const downloads=join(root,'.downloads')
  await mkdir(downloads,{recursive:true})
  if((await lstat(downloads)).isSymbolicLink()) throw new Error('下载目录不能是符号链接')
  const scratch=await mkdtemp(join(root,'.prepare-'))
  const stage=join(scratch,'package')
  await mkdir(stage)
  const paths:string[]=[]
  let received=0,tick=0
  try {
    for(const asset of bundle.assets) {
      signal.throwIfAborted()
      const label=archiveName(asset)
      const file=local?join(local,label):join(downloads,asset.sha512??asset.sha256!)+'.part'
      const st=await lstat(file).catch(()=>null)
      if(st&&(!st.isFile()||st.isSymbolicLink()||st.nlink!==1))throw new Error('缓存路径异常')
      if(local)await verifyAsset(file,asset)
      else await download(asset,file,signal,n=>{
        if(Date.now()-tick>140) {tick=Date.now();progress(.85*(received+n)/total,'正在下载 '+label,received+n,total)}
      })
      received+=asset.size
      progress(.85*received/total,'校验通过 '+label,received,total)
      paths.push(file)
    }
    signal.throwIfAborted()
    progress(.88,'正在解压')
    if(id==='tesseract')await installOcr(paths,stage,scratch,signal)
    else if(id==='whisper-model'||id==='u2netp')await copyFile(paths[0],join(stage,bundle.entry))
    else if(bundle.assets[0].module){
      for(const [i,asset] of bundle.assets.entries()){
        const dir=join(stage,'node_modules',asset.module!)
        const picked=asset.module==='pdfjs-dist'?['package/package.json','package/LICENSE','package/legacy/build/pdf.mjs','package/legacy/build/pdf.worker.mjs','package/cmaps','package/standard_fonts','package/wasm','package/iccs']:[]
        await unpack(paths[i],dir,signal,['--strip-components','1','--exclude=*.map'],picked)
      }
    } else await unpack(paths[0],stage,signal,[],bundle.select)
    if(!await size(join(stage,bundle.entry)))throw new Error('安装包内未找到入口文件')
    if(id==='ffmpeg'&&!await size(join(stage,packages.ffprobe.entry)))throw new Error('缺少 FFprobe')
    const info={owner:'super-slime',id,version:bundle.version,assets:bundle.assets,installedAt:new Date().toISOString()}
    await writeFile(join(stage,marker),JSON.stringify(info,null,2),{flag:'wx'})
    signal.throwIfAborted()
    progress(.98,'正在启用')
    const existing=await ownership(root,id)
    const old=join(scratch,'old')
    if(existing)await rename(dest,old)
    try {await rename(stage,dest)}
    catch(e){if(existing) await rename(old,dest);throw e}
    if(!local)for(const file of paths)await rm(file,{force:true}).catch(()=>{})
    progress(1,'安装完成')
  } finally {
    // If rollback failed, retain the previous component for recovery.
    if(!await lstat(join(scratch,'old')).catch(()=>null)||await lstat(dest).catch(()=>null)){
      await rm(scratch,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
    }
  }
}
