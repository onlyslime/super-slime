import type {Options} from '../src/shared/plugin.js'
import type {Step} from '../src/shared/types.js'
import {assets,builtinReader} from 'super-slime:mobile-index'
import {nextInputs} from './flow-inputs.js'

export interface Asset {
  id:string;url:string;size:number;version:string;uses:string[];hash:string;global:string;format?:'module'|'esm'|'ocr'|'font'|'noise'|'matte'|'speech';package?:string;reference?:string
  font?:{family:string;weight:string;style:string}
}
export const units=Object.values(assets)
const matching=(id:string,u:Asset)=>u.uses.some(s=>s.endsWith('*')?id.startsWith(s.slice(0,-1)):id===s)
function forTool(id:string,options:Options={},input:'none'|'pdf'|'other'='none') {
  if(['audio.denoise','image.cutout','audio.transcribe','video.transcribe'].includes(id)&&input==='none')return []
  if(id==='pdf.ocr'){
    if(input==='none')return []
    const language=String(options.language??'chi_sim')
    return units.filter(unit=>{
      if(unit.id==='ocr-chi')return language.includes('chi_sim')
      if(unit.id==='ocr-eng')return language.includes('eng')
      return unit.format==='ocr'||(input==='pdf'&&unit.id.startsWith('pdfjs-'))
    })
  }
  return units.filter(unit=>matching(id,unit)||
    (id==='document.convert'&&options.target==='pdf'&&unit.id==='pdf-lib'))
}
export function requiredAssets(steps:Step[],files:File[]) {
  let names:readonly Pick<File,'name'>[]|null=files
  const set=new Set<Asset>()
  for(const step of steps){
    if(!names)break
    const input=!names.length?'none':names.some(f=>/\.pdf$/i.test(f.name))?'pdf':'other'
    for(const unit of forTool(step.id,step.options,input))set.add(unit)
    names=nextInputs(step,names)
  }
  return [...set]
}
const labels:Record<string,string>={
  'pdf-lib':'PDF 编辑','pdfjs-main':'PDF 阅读','pdfjs-worker':'PDF 页面解析',
  'whisper-js':'语音接口','whisper-wasm':'语音引擎','whisper-model':'多语言语音模型',
  'ort-js':'抠图接口','ort-wasm':'本机推理引擎',u2netp:'抠图模型',
  mediabunny:'短视频编辑',rnnoise:'人声降噪',jsqr:'二维码识别',exifr:'图片信息',katex:'数学公式','sql-formatter':'SQL 排版',echarts:'图表与绘图',
  'ocr-core':'文字识别接口','ocr-wasm':'文字识别引擎','ocr-chi':'简体中文识别库','ocr-eng':'英文识别库'
}
export const assetName=(item:Asset)=>item.format==='font'?'公式字体':labels[item.id]??item.id
export function cacheGroups(parts:Asset[]) {
  const groups=new Map<string,{primary:Asset;items:Asset[];size:number}>()
  for(const item of parts){
    const k=item.format==='font'?'formula-fonts':item.id
    const g=groups.get(k)??{primary:item,items:[],size:0}
    g.items.push(item);g.size+=item.size;groups.set(k,g)
  }
  return [...groups.values()]
}
export const assetSource=(item:Asset)=>item.url||item.reference||''
export const assetFile=(item:Asset)=>assetSource(item).split('/').pop()||item.id
interface Transfer {
  controller:AbortController
  listeners:Set<(bytes:number)=>void>
  bytes:number
  result:Promise<void>
}
const inFlight=new Map<string,Transfer>()
const users=new Map<string,number>()
const loaded=new Set<string>()
const modules=new Map<string,unknown>()
const ocrParts=new Map<string,Blob>()
const readerParts=new Map<string,Blob>()
let db:Promise<IDBDatabase>|undefined
const unavailable=()=>new Error('应用存储暂不可用，请检查 WebView 存储设置后重试')
function open(){
  if(db)return db
  const pending=new Promise<IDBDatabase>((resolve,reject)=>{
    let request:IDBOpenDBRequest
    try{request=indexedDB.open('super-slime',1)}
    catch{reject(unavailable());return}
    request.onupgradeneeded=()=>request.result.createObjectStore('library')
    request.onsuccess=()=>{
      const connection=request.result
      connection.onclose=reset
      connection.onversionchange=()=>{reset();connection.close()}
      resolve(connection)
    }
    request.onerror=()=>reject(unavailable())
  })
  function reset(){if(db===pending)db=undefined}
  db=pending
  void pending.catch(reset)
  return pending
}
async function transaction<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>,retry=true):Promise<T>{
  const pending=open(),connection=await pending
  let tx:IDBTransaction
  try{tx=connection.transaction('library',mode)}
  catch(e){
    // A normal IDBDatabase.close() does not fire a close event. Only retry
    // before creating a transaction, never replay a partially executed write.
    if(e instanceof DOMException&&e.name==='InvalidStateError'){
      if(db===pending)db=undefined
      if(retry)return transaction(mode,operation,false)
    }
    throw unavailable()
  }
  return new Promise<T>((resolve,reject)=>{
    const r=operation(tx.objectStore('library'))
    tx.oncomplete=()=>resolve(r.result)
    tx.onabort=()=>reject(tx.error?.name==='QuotaExceededError'
      ?new Error('浏览器存储空间不足，请释放一些空间后重试'):unavailable())
  })
}
const currentHashes=new Set(units.map(item=>item.hash))
const pastKey=(key:IDBValidKey):key is string=>typeof key==='string'&&/^[0-9a-f]{64}$/.test(key)&&!currentHashes.has(key)
// Only component bytes live in this store. The normal settings page reads keys,
// never the large model payloads. Older data is inspected on explicit request.
export async function inventory(){
  const hashes=await transaction('readonly',s=>s.getAllKeys())
  return {parts:units.filter(s=>hashes.includes(s.hash)),past:hashes.filter(pastKey)}
}
export async function cached():Promise<Asset[]>{
  return units.length?(await inventory()).parts:[]
}
export async function inspectPast(keys:string[]){
  const files:{hash:string;size:number}[]=[]
  for(const hash of new Set(keys)){
    if(!pastKey(hash))continue
    const bytes:unknown=await transaction('readonly',s=>s.get(hash))
    if(bytes instanceof ArrayBuffer&&bytes.byteLength>0){
      // Old components are immutable and addressed by their exact digest.
      if(await verify(bytes,{size:bytes.byteLength,hash}))files.push({hash,size:bytes.byteLength})
    }
  }
  return files
}
export async function clearPast(files:{hash:string;size:number}[]){
  if(!files.length||files.some(f=>!pastKey(f.hash)))throw Error('缓存信息已变化，请重新检查')
  // Only remove the older component keys included in this review. Preserve
  // later imports, active components, user preferences and unrelated records.
  await transaction('readwrite',store=>{
    for(const file of files)store.delete(file.hash)
    return store.count()
  })
}
function deactivate(asset:Asset){
  loaded.delete(asset.hash)
  readerParts.delete(asset.id)
  ocrParts.delete(asset.id)
  if(asset.format==='font'&&modules.has(asset.id))document.fonts.delete(modules.get(asset.id) as FontFace)
  modules.delete(asset.id)
}
// Workspaces and queued/running jobs own independent references. Drop raw
// model, WASM and worker Blobs on last release, keeping verified bytes in IDB.
export function retainAssets(list:Asset[]){
  for(const a of list)users.set(a.hash,(users.get(a.hash)??0)+1)
  let released=false
  return ()=>{
    if(released)return
    released=true
    for(const asset of list){
      const count=users.get(asset.hash)!
      if(count>1){users.set(asset.hash,count-1);continue}
      users.delete(asset.hash)
      if(!asset.format||asset.format==='font'||asset.format==='esm')continue
      const drop=()=>{if(!users.has(asset.hash)&&!inFlight.has(asset.hash))deactivate(asset)}
      const active=inFlight.get(asset.hash)
      if(active)void active.result.then(drop,drop)
      else queueMicrotask(drop)
    }
  }
}
export async function purge(asset:Asset){
  if(users.has(asset.hash))throw Error('组件正在使用，请等任务结束或退出工具后再清理')
  if(inFlight.has(asset.hash))throw Error('工具仍在加载，请稍后再试')
  await transaction('readwrite',s=>s.delete(asset.hash))
  if(!users.has(asset.hash)&&!inFlight.has(asset.hash))deactivate(asset)
}
async function verify(bytes:ArrayBuffer,asset:Pick<Asset,'size'|'hash'>) {
  if(bytes.byteLength!==asset.size)return false
  if(!crypto.subtle)throw Error('此浏览器缺少完整性校验功能，请更新系统 WebView')
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')===asset.hash
}
export async function importAsset(file:File,allowed=units) {
  const matches=allowed.filter(asset=>asset.size===file.size)
  if(!matches.length) throw Error('文件大小不符，请选择与当前版本一致的组件文件。')
  const bytes=await file.arrayBuffer()
  for(const asset of matches) {
    if(!await verify(bytes,asset))continue
    if(inFlight.has(asset.hash))throw Error('组件正在准备，请稍后重试')
    await transaction('readwrite',s=>s.put(bytes,asset.hash))
    return asset
  }
  throw Error('校验失败，未启用此文件。请检查组件版本和来源。')
}
// Keep a slow but active connection alive. The user can interrupt any phase.
async function download(asset:Asset,owner:AbortSignal,tick:(bytes:number)=>void):Promise<ArrayBuffer>{
  owner.throwIfAborted()
  const deadline=new AbortController()
  const cancel=()=>deadline.abort(owner.reason)
  owner.addEventListener('abort',cancel,{once:true})
  let timer=0
  const reset=()=>{
    window.clearTimeout(timer)
    timer=window.setTimeout(()=>deadline.abort(new Error('长时间未收到数据，请检查网络后重试')),95000)
  }
  reset()
  try{
    return await receive(asset,deadline.signal,n=>{reset();tick(n)})
  }catch(error){
    if(deadline.signal.aborted)throw deadline.signal.reason
    throw error
  }finally{
    clearTimeout(timer)
    owner.removeEventListener('abort',cancel)
  }
}
async function receive(asset:Asset,signal:AbortSignal,tick:(bytes:number)=>void,retry=true):Promise<ArrayBuffer>{
  if(!asset.url)throw Error('请导入当前工具需要的组件，完成后可离线重复使用。')
  let reply:Response
  try{
    reply=await fetch(asset.url,{signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})
  }catch{
    signal.throwIfAborted()
    if(retry&&navigator.onLine){
      await new Promise(r=>setTimeout(r,400))
      signal.throwIfAborted()
      return receive(asset,signal,tick,false)
    }
    throw Error('暂时无法准备此工具，请检查网络后重试。已缓存的工具仍可离线使用。')
  }
  if(!reply.ok||!reply.body)throw Error('当前无法获取工具，请稍后重试')
  const rd=reply.body.getReader()
  let position=0
  const bytes=new Uint8Array(asset.size)
  try{
    for(;;){
      const {done,value}=await rd.read()
      if(done)break
      if(position+value.length>asset.size)throw Error('文件长度异常，已停止加载')
      bytes.set(value,position);position+=value.length;tick(position)
    }
  }finally{await rd.cancel().catch(()=>{})}
  if(position!==asset.size||!await verify(bytes.buffer,asset))throw Error('完整性校验未通过，未启用本次下载。')
  return bytes.buffer
}
// Only pinned upstream files may execute. User files never enter this code path.
async function activate(asset:Asset,bytes:ArrayBuffer){
  if(asset.format==='font'){
    if(!asset.font)throw Error('缺少公式字体定义')
    const {family,weight,style}=asset.font
    const face=new FontFace(family,bytes,{weight,style,display:'block'})
    await face.loaded
    document.fonts.add(face)
    modules.set(asset.id,face)
    loaded.add(asset.hash)
    return
  }
  if(asset.format==='speech'){
    const type=asset.id==='whisper-js'?'text/javascript':asset.id==='whisper-wasm'?'application/wasm':'application/octet-stream'
    modules.set(asset.id,new Blob([bytes],{type}))
    loaded.add(asset.hash)
    return
  }
  if(asset.format==='matte'){
    const type=asset.id==='ort-js'?'text/javascript':asset.id==='ort-wasm'?'application/wasm':'application/octet-stream'
    modules.set(asset.id,new Blob([bytes],{type}))
    loaded.add(asset.hash)
    return
  }
  if(asset.format==='noise'){
    modules.set(asset.id,new Blob([bytes],{type:'text/javascript'}))
    loaded.add(asset.hash)
    return
  }
  if(asset.format==='ocr'){
    const type=asset.id==='ocr-core'?'text/javascript':asset.id==='ocr-wasm'?'application/wasm':'application/gzip'
    ocrParts.set(asset.id,new Blob([bytes],{type}))
    loaded.add(asset.hash)
    return
  }
  const blob=new Blob([bytes],{type:'text/javascript'})
  if(asset.format==='esm'){
    const url=URL.createObjectURL(blob)
    try{
      const api=await import(url)
      if(asset.id!=='mediabunny'||!api.Conversion||!api.Input)throw Error('视频模块不兼容，请更新系统 WebView')
      modules.set(asset.id,api)
      loaded.add(asset.hash)
    }finally{URL.revokeObjectURL(url)}
    return
  }
  if(asset.format==='module'){
    readerParts.set(asset.id,blob)
    loaded.add(asset.hash)
    return
  }
  const url=URL.createObjectURL(blob)
  const node=document.createElement('script')
  try{
    await new Promise<void>((resolve,reject)=>{
      node.src=url
      node.onload=()=>resolve()
      node.onerror=()=>reject(new Error('当前 WebView 无法运行组件，请更新后再试'))
      document.head.append(node)
    })
    if(!(globalThis as any)[asset.global])throw Error('组件未正确加载，请更新系统 WebView')
    loaded.add(asset.hash)
  }finally{node.remove();URL.revokeObjectURL(url)}
}
async function prepare(asset:Asset,signal:AbortSignal,tick:(bytes:number)=>void){
  signal.throwIfAborted()
  let bytes=await transaction<ArrayBuffer|undefined>('readonly',s=>s.get(asset.hash))
  if(bytes&&!await verify(bytes,asset)){
    await transaction('readwrite',s=>s.delete(asset.hash))
    bytes=undefined
  }
  if(!bytes){
    bytes=await download(asset,signal,tick)
    signal.throwIfAborted()
    await transaction('readwrite',s=>s.put(bytes,asset.hash))
  }
  signal.throwIfAborted()
  await activate(asset,bytes)
}
function transfer(asset:Asset):Transfer{
  const existing=inFlight.get(asset.hash)
  if(existing&&!existing.controller.signal.aborted)return existing
  const controller=new AbortController()
  const entry:Transfer={
    controller,listeners:new Set(),bytes:0,
    result:prepare(asset,controller.signal,n=>{
      entry.bytes=n
      for(const listener of entry.listeners)listener(n)
    }).finally(()=>{
      if(inFlight.get(asset.hash)===entry)inFlight.delete(asset.hash)
    })
  }
  inFlight.set(asset.hash,entry)
  return entry
}
async function subscribe(asset:Asset,signal:AbortSignal,tick:(bytes:number)=>void){
  signal.throwIfAborted()
  if(loaded.has(asset.hash))return
  const entry=transfer(asset)
  let abort!:()=>void
  let listener!:(n:number)=>void
  try{
    await new Promise<void>((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      listener=n=>{try{tick(n)}catch(error){reject(error)}}
      signal.addEventListener('abort',abort,{once:true})
      entry.listeners.add(listener)
      entry.result.then(resolve,reject)
      if(entry.bytes)listener(entry.bytes)
    })
  }finally{
    signal.removeEventListener('abort',abort)
    entry.listeners.delete(listener)
    if(!entry.listeners.size&&inFlight.get(asset.hash)===entry){
      const stop=()=>{
        if(!entry.listeners.size&&inFlight.get(asset.hash)===entry)entry.controller.abort()
      }
      // A language/option change replaces the effect in this turn. Let its
      // validated successor join any common downloads before abandoning them.
      if(signal.reason==='pause')stop()
      else window.setTimeout(stop,0)
    }
  }
}
export async function prepareAssets(list:Asset[],signal:AbortSignal,progress?:(fraction:number)=>void) {
  signal.throwIfAborted()
  const required=[...new Map(list.filter(a=>!loaded.has(a.hash)).map(a=>[a.hash,a])).values()]
  if(!required.length)return
  const total=required.reduce((sum,item)=>sum+item.size,0)
  const received=new Map<string,number>()
  let last=-1
  // Wait for every active request before reporting a partial failure. The cache dialog
  // can then identify exactly which local files are missing.
  const part=async(asset:Asset)=>{
    const tick=(bytes:number)=>{
      if(!progress||signal.aborted)return
      received.set(asset.hash,bytes)
      const percent=Math.floor(100*[...received.values()].reduce((s,n)=>n+s,0)/total)
      if(percent>last){last=percent;progress(percent/100)}
    }
    await subscribe(asset,signal,tick)
    tick(asset.size)
  }
  for(let i=0;i<required.length;i+=6){
    signal.throwIfAborted()
    const settled=await Promise.allSettled(required.slice(i,i+6).map(part))
    signal.throwIfAborted()
    for(const r of settled)if(r.status==='rejected')throw r.reason
  }
}
window.__slimeVendor=(name:string)=>{
  const asset=assets[name]
  if(!asset||!loaded.has(asset.hash))throw Error('工具组件尚未就绪')
  if(asset.format==='ocr')return ocrParts.get(name)
  if(asset.format==='esm'||asset.format==='font'||asset.format==='noise'||asset.format==='matte'||asset.format==='speech')return modules.get(name)
  return asset.format==='module'?readerParts.get(name):(globalThis as any)[asset.global]
}
function getReaderPart(key:'main'|'worker'){
  if(builtinReader)return new Blob([builtinReader[key]],{type:'text/javascript'})
  const part=readerParts.get('pdfjs-'+key)
  if(!part)throw Error('PDF 阅读组件尚未就绪，请重新打开此工具')
  return part
}
Object.defineProperty(globalThis,'__slimePdfJs',{value:async()=>({main:getReaderPart('main'),worker:getReaderPart('worker')})})

Object.defineProperty(globalThis,'__slimeOcrAssets',{value:async()=>{
  const core=ocrParts.get('ocr-core'),wasm=ocrParts.get('ocr-wasm')
  if(!core||!wasm)throw Error('文字识别组件尚未就绪，请重新打开此工具')
  return {core,wasm,chi_sim:ocrParts.get('ocr-chi'),eng:ocrParts.get('ocr-eng')}
}})

Object.defineProperty(globalThis,'__slimeSpeechAsset',{value:(id:'whisper-js'|'whisper-wasm'|'whisper-model')=>{
  const blob=modules.get(id)
  if(assets[id]?.format!=='speech'||!(blob instanceof Blob))throw Error('语音组件尚未就绪，请重新选择文件')
  return blob
}})

Object.defineProperty(globalThis,'__slimeMatteAsset',{value:(id:'ort-js'|'ort-wasm'|'u2netp')=>{
  const blob=modules.get(id)
  if(assets[id]?.format!=='matte'||!(blob instanceof Blob))throw Error('抠图组件尚未就绪，请重新选择图片')
  return blob
}})

Object.defineProperty(globalThis,'__slimeNoiseAsset',{value:async()=>{
  const blob=modules.get('rnnoise')
  if(!(blob instanceof Blob))throw Error('人声降噪组件尚未就绪，请重新打开此工具')
  return blob
}})
