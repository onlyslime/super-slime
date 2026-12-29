import type {Job} from '../shared/types.js'
import type {Result} from '../shared/plugin.js'
import {quickTools} from './quick-tools.js'
import {checkOptions} from '../shared/options.js'

self.onmessage=async (event:MessageEvent<Pick<Job,'text'|'steps'>>)=>{
  const {steps}=event.data
  let text=event.data.text
  const signal=new AbortController().signal
  try{
    let result:Result={}
    for(const [index,step] of steps.entries()){
      const tool=quickTools.get(step.id)
      if(!tool)throw Error('请重新打开此工具')
      self.postMessage({type:'progress',index,label:tool.name})
      if(text.length>8*1024*1024)throw Error('输入文本过大，请分段处理')
      if(step.id==='dev.json'&&!('rawJSON' in JSON))throw Error('请更新 WebView2 以保留 JSON 中的大整数')
      const options=checkOptions(tool,step.options)
      result=await tool.run({text:tool.input==='text'?text:'',options,signal})
      text=result.text??result.markdown??''
      if(index+1<steps.length&&!text)throw Error(tool.name+' 没有可传递给下一步的结果')
    }
    self.postMessage({type:'done',result})
  }catch(error){
    self.postMessage({type:'error',message:error instanceof Error?error.message:'处理失败，请检查输入'})
  }
}
