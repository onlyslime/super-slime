import {cleanDoi,record,referenceResult} from '../../src/shared/doi.js'
import type {MobileTool,MobileResult} from '../plugin.js'

interface DoiHost {
  requestDoi:(id:string,doi:string)=>boolean
  cancelDoi:(id:string)=>boolean
}
function access(){
  const host=(globalThis as {SuperSlimeAndroid?:Partial<DoiHost>}).SuperSlimeAndroid
  if(typeof host?.requestDoi==='function'&&typeof host.cancelDoi==='function')return host as DoiHost
}
export const hasDoiBridge=()=>!!access()
const errors:Record<string,string>={
  'not-found':'Crossref 未收录该 DOI，请核对编号或注册机构',
  timeout:'查询超时，请检查网络后重新确认',
  limited:'Crossref 当前请求较多，请稍后重试',
  invalid:'返回信息无法核对，请检查编号',
  unavailable:'请在 Android 应用中确认查询',
  error:'无法连接 Crossref，请检查网络后重新确认'
}
const event='super-slime-doi'
// Only the native shell can request one lookup after a foreground confirmation.
// This feature has no fetch(), download origin, persisted permission or retry.
export function requestReference(doi:string,signal:AbortSignal):Promise<MobileResult>{
  const value=cleanDoi(doi)
  signal.throwIfAborted()
  const host=access()
  if(!host)throw Error(errors.unavailable)
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID()
    let active=true,timer=0
    const finish=(cancel=false)=>{
      if(!active)return
      active=false
      window.removeEventListener(event,receive)
      signal.removeEventListener('abort',abort)
      window.clearTimeout(timer)
      if(cancel)try{host.cancelDoi(id)}catch{/* The native task also has a deadline. */}
    }
    const abort=()=>{finish(true);reject(new DOMException('已停止查询','AbortError'))}
    function receive(e:Event){
      const detail=record((e as CustomEvent).detail)
      if(!active||detail.id!==id||typeof detail.state!=='string')return
      finish()
      const state=detail.state
      if(state==='cancelled'){reject(new DOMException('已取消','AbortError'));return}
      if(state!=='ok'){
        reject(Error(Object.hasOwn(errors,state)?errors[state]:errors.error))
        return
      }
      let data
      try{
        if(typeof detail.json!=='string'||detail.json.length>2*1024*1024)throw Error()
        const root=record(JSON.parse(detail.json))
        if(root.status!=='ok')throw Error()
        data=record(root.message)
      }catch{reject(Error(errors.invalid));return}
      try{resolve(referenceResult(data,value,data.authorCount))}catch(error){reject(error)}
    }
    signal.addEventListener('abort',abort,{once:true})
    window.addEventListener(event,receive)
    timer=window.setTimeout(()=>{finish(true);reject(Error(errors.timeout))},145000)
    try{
      if(!host.requestDoi(id,value)){finish();reject(Error(errors.unavailable))}
    }catch{finish();reject(Error(errors.unavailable))}
  })
}
const doi:MobileTool={
  id:'science.doi',category:'science',name:'DOI 文献工具',icon:'BookSearch',version:'1.0.0',
  input:'text',output:'text',sample:'10.1038/nphys1170',
  description:'检查 DOI 格式并生成文献链接',
  keywords:['文献查询','论文','期刊','编号','元数据','DOI','Crossref','引用'],
  placeholder:'只输入一个 DOI，例如 10.1038/nphys1170',
  async run({text,options,progress,signal}){
    const value=cleanDoi(text)
    signal.throwIfAborted()
    if(options.lookup===true){
      progress(.1,'等待确认或查询文献')
      return requestReference(value,signal)
    }
    return {summary:'格式符合要求 · 未联网核实收录',text:'https://doi.org/'+value}
  }
}
export default [doi]
