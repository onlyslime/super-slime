import type {MobileOutput} from './plugin.js'
import type {Result} from '../src/shared/plugin.js'
const mime:Record<string,string>={docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',mp4:'video/mp4',webm:'video/webm',wav:'audio/wav',srt:'application/x-subrip',vtt:'text/vtt',gif:'image/gif',html:'text/html',xml:'application/xml',pdf:'application/pdf',txt:'text/plain',md:'text/markdown',bib:'text/plain',csv:'text/csv',tsv:'text/tab-separated-values',json:'application/json',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',zip:'application/zip',svg:'image/svg+xml'}
export const message=(e:unknown)=>e instanceof Error?e.message:String(e)
export const size=(n:number)=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB'
export const extension=(name:string)=>name.split('.').pop()?.toLowerCase()||''
function asBase64(blob:Blob) {
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve((reader.result as string).split(',')[1]||'')
    reader.onerror=()=>reject(Error('读取结果失败'))
    reader.readAsDataURL(blob)
  })
}
function nativeRequest<T>(event:string,submit:()=>boolean){
  return new Promise<T>((resolve,reject)=>{
    const finish=()=>{
      clearTimeout(timer)
      window.removeEventListener(event,listener)
    }
    const listener=(e:Event)=>{
      finish()
      const detail=(e as CustomEvent).detail
      if(detail?.ok)resolve(detail)
      else reject(new Error(detail?.error||'操作已取消'))
    }
    const timer=setTimeout(()=>{finish();reject(new Error('操作已超时，请重试'))},300000)
    window.addEventListener(event,listener)
    try{if(submit()===false){finish();reject(Error('请确认上一次操作已经结束'))}}
    catch(e){finish();reject(e)}
  })
}
let writing=false
async function saveNative(native:NonNullable<Window['SuperSlimeAndroid']>,name:string,type:string,blob:Blob){
  if(writing)throw Error('请先完成正在进行的另存操作')
  writing=true
  try{
    if(blob.size>512*1024&&native.beginSave&&native.appendSave&&native.finishSave&&native.abortSave){
      const id=native.beginSave(name,type,blob.size)
      if(!id)throw Error('暂时无法保存，请检查存储空间并稍后重试')
      let committed=false
      try{
        const chunk=192*1024
        for(let offset=0;offset<blob.size;offset+=chunk){
          const part=await asBase64(blob.slice(offset,offset+chunk))
          if(!native.appendSave(id,part))throw Error('写入未完成，请检查存储空间后重试')
        }
        await nativeRequest('super-slime-save',()=>native.finishSave!(id))
        committed=true
      }finally{
        if(!committed)try{native.abortSave(id)}catch{/* The native owner may have discarded it already. */}
      }
    }else{
      const base64=await asBase64(blob)
      await nativeRequest('super-slime-save',()=>native.saveBase64(name,type,base64))
    }
  }finally{writing=false}
}
export async function save({name,blob}:MobileOutput){
  const safe=name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim()||'super-slime.txt'
  if(blob.size>32*1024**2)throw Error('单份结果超过 32 MB，请拆分后导出')
  const native=window.SuperSlimeAndroid
  if(native){
    const type=mime[extension(safe)]||'application/octet-stream'
    await saveNative(native,safe,type,blob)
    return '已保存副本'
  }
  const url=URL.createObjectURL(blob)
  const link=document.createElement('a')
  link.href=url;link.download=safe;document.body.append(link);link.click();link.remove()
  window.setTimeout(()=>URL.revokeObjectURL(url),60000)
  return '已发送至浏览器下载'
}
export async function copyText(text:string) {
  const native=window.SuperSlimeAndroid
  if(native){
    if(!native.copyText(text))throw Error('无法访问系统剪贴板，长按文本可以手动复制')
  }else{
    try{await navigator.clipboard.writeText(text)}
    catch{throw Error('请长按文本后选择复制')}
  }
}
export async function pasteText() {
  const n=window.SuperSlimeAndroid
  if(n)return (await nativeRequest<{text:string}>('super-slime-paste',()=>n.requestPaste())).text
  try{return await navigator.clipboard.readText()}catch{throw Error('请长按输入框选择粘贴')}
}
export function tabulate(t:NonNullable<Result['table']>,csv=false) {
  return [t.columns,...t.rows].map(row=>row.map(value=>{
    const v=String(value??'')
    return csv?'"'+(typeof value==='string'&&/^(?:[\s\u200b\ufeff]*[=+\-@＝＋－＠]|[\t\r\n])/u.test(v)?"'":'')+v.replaceAll('"','""')+'"':v
  }).join(csv?',':'\t')).join('\r\n')
}
