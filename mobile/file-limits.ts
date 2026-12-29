import {extension} from './io.js'
import type {MobileTool} from './plugin.js'

// Discard impossible recommendations using metadata only. The same checks
// produce feedback inside a tool when files are added there directly.
export function selectionProblem(tool:MobileTool,files:File[]){
  if(files.length>(tool.maxFiles??100))return '一次最多选择 '+(tool.maxFiles??100)+' 个文件'
  let total=0
  for(const file of files){
    if(tool.extensions?.length&&!tool.extensions.includes(extension(file.name)))return '不支持的文件格式 · '+file.name
    if(tool.maxFileBytes&&file.size>tool.maxFileBytes)return '每个文件最多 '+tool.maxFileBytes/1024**2+' MB · '+file.name
    if(tool.maxBatchBytes&&(total+=file.size)>tool.maxBatchBytes)return '所选文件合计超过 '+tool.maxBatchBytes/1024**2+' MB，请分批处理'
  }
  return ''
}
