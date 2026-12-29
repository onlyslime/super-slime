import type {Plugin} from '../src/shared/plugin.js'

// Copy to src/plugins/normalize/index.ts and change the type import to
// ../../shared/plugin.js. The tool is excluded from both release catalogs.
const normalize:Plugin={
  id:'other.normalize',category:'other',name:'规范化换行',icon:'Pilcrow',
  description:'统一 CRLF、CR 和 LF 换行符',keywords:['换行','crlf','lf'],
  version:'1.0.0',input:'text',output:'text',
  sample:'第一行\r\n第二行\r第三行',
  fields:[{key:'ending',type:'select',label:'目标换行符',default:'lf',
    choices:[{value:'lf',label:'LF'},{value:'crlf',label:'CRLF'}]}],
  run({signal,text,options,progress}){
    signal.throwIfAborted()
    if(!text)throw Error('请输入文本')
    const converted=text.replace(/\r\n?|\n/g,options.ending==='crlf'?'\r\n':'\n')
    progress(1,'已统一换行符')
    return {text:converted,summary:'处理完成'}
  }
}
export default [normalize]
