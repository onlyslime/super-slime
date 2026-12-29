import type {MobileContext,MobileResult} from '../../plugin.js'

// Source-only consumers (catalog discovery and small standalone plugins) use
// the same pure functions directly. The APK and web entry include this worker.
declare const __SLIME_TEXT_WORKER__:string
export function longTask(id:string,ctx:MobileContext):Promise<MobileResult>|undefined{
  if(!['dev.lines','document.count','document.diff'].includes(id))return
  const {options,text}=ctx
  if(text.length+(id==='document.diff'?String(options.other??'').length:0)<16384)return
  if(typeof __SLIME_TEXT_WORKER__!=='string')return
  return runWorker(__SLIME_TEXT_WORKER__,id,ctx)
}

async function runWorker(source:string,id:string,{text,options,signal,progress}:MobileContext):Promise<MobileResult>{
  const unsupported=()=>new Error('当前 WebView 无法启动文本处理线程，请分段处理或更新系统 WebView')
  signal.throwIfAborted()
  if(typeof Worker!=='function'||typeof URL.createObjectURL!=='function')throw unsupported()
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
  let timer:ReturnType<typeof setTimeout>|undefined
  let abort:(()=>void)|undefined
  let worker:Worker|undefined
  try{
    try{worker=new Worker(url)}catch{throw unsupported()}
    const entry=worker
    return await new Promise<MobileResult>((resolve,reject)=>{
      abort=()=>reject(signal.reason??new DOMException('已取消','AbortError'))
      signal.addEventListener('abort',abort,{once:true})
      timer=setTimeout(()=>reject(Error('处理用时过长，请分段重试')),30000)
      entry.onerror=e=>{e.preventDefault();reject(unsupported())}
      entry.onmessageerror=()=>reject(Error('无法读取处理结果，请分段重试'))
      entry.onmessage=({data})=>data?.result?resolve(data.result):reject(Error(data?.error||'文本处理失败'))
      progress(.48,'正在处理长文本')
      if(!signal.aborted)entry.postMessage({id,text,options})
    })
  }finally{
    clearTimeout(timer)
    if(abort)signal.removeEventListener('abort',abort)
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}
