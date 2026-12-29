import {tidyLines} from '../../../src/plugins/desk/text-core.js'
import {count,diff} from '../../../src/plugins/desk/text-documents.js'
import type {TextJob} from '../../../src/plugins/desk/portable.js'

// This entry is compiled from local sources at build time. Inputs are data only.
type Request=Pick<TextJob,'text'|'options'> & {id:string}
self.onmessage=async({data:{id,text,options}}:MessageEvent<Request>)=>{
  try{
    const context={text,options,signal:new AbortController().signal}
    const run=id==='dev.lines'?tidyLines:id===count.id?count.run:id===diff.id?diff.run:null
    if(!run)throw Error('不支持此文本任务')
    self.postMessage({result:await run(context)})
  }catch(e){self.postMessage({error:e instanceof Error?e.message:'文本处理失败'})}
}
