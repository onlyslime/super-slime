import {createHash,randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {lstat,readFile,readdir,unlink} from 'node:fs/promises'
import {writeFileSync} from 'node:fs'
import type {Library,Part,PreviousModules} from '../shared/modules.js'

const hash=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex')
const pattern=/^(?:(?:plugins|chunks)\/[A-Za-z0-9_-][\w.-]*\.mjs|vendor\/(?:[a-z0-9-]+\.cjs|KaTeX_[A-Za-z0-9-]+\.woff2))$/
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const indexName='revision.json'
const revision=(manifest:Pick<Library,'parts'|'initial'>)=>hash(JSON.stringify({parts:manifest.parts,initial:manifest.initial})).slice(0,20)

// A revision is named by a digest of the exact graph. Save only that graph,
// never repository settings, input paths, account information or task history.
// An unrecognized file at this location is never overwritten.
export function writeRevision(root:string,lib:Library){
  if(revision(lib)!==lib.revision)return
  try{
    writeFileSync(join(root,indexName),JSON.stringify({owner:'super-slime',schema:1,
      parts:lib.parts,initial:lib.initial}),{flag:'wx'})
  }catch{/* A receipt is optional. Older installs can match identical parts from the current manifest. */}
}

type Candidate={version:string;part:Part;stamp:string}
type Preview={token:string;items:Candidate[]}
const folder=async(path:string)=>{
  const stat=await lstat(path)
  return stat.isDirectory()&&!stat.isSymbolicLink()
}
async function index(path:string){
  const stat=await lstat(path)
  if(!stat.isFile()||stat.nlink!==1||stat.size>2*1024*1024)return
  const value:unknown=JSON.parse(await readFile(path,'utf8'))
  if(record(value))return value
}
async function oldParts(dir:string,name:string,current:Library){
  try{
    const raw=await index(join(dir,indexName))
    if(!raw||raw.owner!=='super-slime'||raw.schema!==1||!record(raw.parts)||!record(raw.initial))return
    const lib=raw as Pick<Library,'parts'|'initial'>
    if(revision(lib)===name)return lib.parts
  }catch(e){
    if((e as NodeJS.ErrnoException).code==='ENOENT')return current.parts
  }
}
async function fingerprint(root:string,version:string,part:Part){
  const dir=join(root,version)
  const file=join(dir,part.path)
  if(!await folder(root)||!await folder(dir)||!await folder(dirname(file)))return
  const before=await lstat(file,{bigint:true})
  if(!before.isFile()||before.nlink!==1n||Number(before.size)!==part.bytes)return
  if(hash(await readFile(file))!==part.hash)return
  const after=await lstat(file,{bigint:true})
  if(before.ino!==after.ino||before.ctimeNs!==after.ctimeNs||before.size!==after.size||after.nlink!==1n)return
  return [after.dev,after.ino,after.ctimeNs,after.size].join('/')
}

// Only files that were tracked by an older state.json can be proposed.
// No directory removal, no caller-supplied paths, no implicit cleanup on upgrade.
export class EarlierModules {
  private preview?:Preview
  private busy=false
  constructor(private readonly path:string,private readonly current:Library){}
  private async inspect(){
    const root=dirname(this.path)
    const items:Candidate[]=[]
    let unknown=0
    if(!await folder(root))throw Error('组件缓存目录已变更，请重启后再试')
    const versions=(await readdir(root,{withFileTypes:true})).filter(d=>d.isDirectory()&&!d.isSymbolicLink()&&
      /^[a-f0-9]{20}$/.test(d.name)&&d.name!==this.current.revision)
    for(const entry of versions){
      const version=entry.name
      const dir=join(root,version)
      try{
        if(!await folder(dir))continue
        const state=await index(join(dir,'state.json'))
        if(!state)continue
        const parts=await oldParts(dir,version,this.current)
        const names=new Set<string>()
        for(const list of Object.values(state)){
          if(Array.isArray(list))for(const n of list)if(typeof n==='string'&&n.length<180&&pattern.test(n))names.add(n)
        }
        for(const name of names){
          const p=parts&&Object.hasOwn(parts,name)?parts[name]:undefined
          if(!p||p.path!==name||typeof p.hash!=='string'||!/^[a-f0-9]{64}$/.test(p.hash)||
            !Number.isSafeInteger(p.bytes)||p.bytes<=0||p.bytes>20*1024*1024){unknown++;continue}
          try{
            const stamp=await fingerprint(root,version,p)
            if(stamp)items.push({version,part:p,stamp})
            else unknown++
          }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')unknown++}
        }
      }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')unknown++}
    }
    return {items,unknown}
  }
  async review():Promise<PreviousModules>{
    if(this.busy)throw Error('正在检查其他版本的缓存')
    this.busy=true
    this.preview=undefined
    try{
      const {items,unknown}=await this.inspect()
      const token=randomUUID()
      if(items.length)this.preview={token,items}
      return {count:items.length,versions:new Set(items.map(i=>i.version)).size,
        bytes:items.reduce((sum,n)=>sum+n.part.bytes,0),token,unknown}
    }finally{this.busy=false}
  }
  async clear(token:string){
    if(this.busy||!this.preview||this.preview.token!==token)throw Error('请先重新查看旧版缓存')
    const {items}=this.preview
    this.preview=undefined
    this.busy=true
    let count=0,bytes=0
    try{
      for(const {version,part,stamp} of items){
        try{
          if(version===this.current.revision||await fingerprint(dirname(this.path),version,part)!==stamp)continue
          await unlink(join(dirname(this.path),version,part.path))
          bytes+=part.bytes
          count++
        }catch{/* Busy, changed and missing files are left alone. */}
      }
      return {count,bytes,skipped:items.length-count}
    }finally{this.busy=false}
  }
}
