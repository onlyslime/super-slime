import type {Tool,Options} from './plugin.js'
import {checkOptions} from './options.js'
import {visible} from './fields.js'
import {compatible,type Workflow,type Step} from './types.js'

export type Platform='windows'|'android'
export type WorkflowDraft=Workflow&{incoming?:{from:Platform;notes:string[]}}
export const maxWorkflowBytes=128*1024
const kind='super-slime/workflow'
type Obj=Record<string,unknown>
function record(input:unknown,fields?:string[]):Obj{
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('工作流结构不完整')
  const keys=Object.keys(input)
  if(keys.some(k=>['constructor','__proto__','prototype'].includes(k)||fields&&!fields.includes(k)))throw Error('存在无法识别的字段')
  return input as Obj
}
function title(name:unknown){
  if(typeof name!=='string'||!name.trim()||name.length>50||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name))
    throw Error('工作流名称应为 1 至 50 个可见字符')
  return name.trim()
}
function withinLimit(text:string){
  if(!text.length||text.length>maxWorkflowBytes||new TextEncoder().encode(text).byteLength>maxWorkflowBytes)
    throw Error('请选择非空、128 KiB 以内的工作流 JSON')
}
const version=(tool:Tool)=>tool.version||'1.0.0'
function normalize(raw:unknown,tools:Tool[],options:{from:Platform;to:Platform;writing:boolean;notes:string[]}):Step[]{
  const {from,to,writing,notes}=options
  const limit=to==='android'?8:16
  if(!Array.isArray(raw)||raw.length<2||raw.length>limit)throw Error('当前设备支持 2 至 '+limit+' 个步骤')
  let previous:{tool:Tool;options:Options}|undefined
  return raw.map((item,i)=>{
    try{
      const step=record(item,writing?undefined:['id','version','options'])
      if(typeof step.id!=='string')throw Error('缺少工具编号')
      const tool=tools.find(t=>t.id===step.id)
      if(!tool||tool.category==='system'||tool.id==='science.doi'||tool.view||tool.id.startsWith('flow.'))
        throw Error('工具在本机缺失、已停用或需要单独确认')
      if(!writing){
        if(typeof step.version!=='string'||!/^\d+\.\d+\.\d+$/.test(step.version)||
          step.version.split('.')[0]!==version(tool).split('.')[0])throw Error(tool.name+' 的工具版本不兼容')
      }
      if(previous&&!compatible(previous.tool,tool,previous.options))throw Error('上一项结果无法传给「'+tool.name+'」')
      const params={...record(step.options)}
      // The desktop OCR offers a choice of text or searchable PDF. A phone
      // always emits text and additionally supports compact lines.
      if(from!==to&&step.id==='pdf.ocr'){
        if(to==='android'&&params.format==='txt'){
          delete params.format
          params.compact=false
          notes.push('第 '+(i+1)+' 步按手机格式导出文字')
        }
        if(to==='windows'&&typeof params.compact==='boolean'){
          if(params.compact)notes.push('第 '+(i+1)+' 步会保留识别文字的换行')
          delete params.compact
          params.format='txt'
        }
      }
      if(from==='windows'&&to==='android'&&step.id==='audio.transcribe'&&
          typeof params.threads==='number'&&Number.isInteger(params.threads)&&params.threads>0){
        delete params.threads
        notes.push('第 '+(i+1)+' 步由手机管理识别线程')
      }
      if(from!==to&&step.id==='video.audio'){
        if(to==='windows'&&params.start===0&&params.length===0){
          delete params.start;delete params.length
          params.format='wav'
        }else if(to==='android'&&params.format==='wav'){
          delete params.format;delete params.bitrate
          params.start=0;params.length=0
        }
      }
      const fields=tool.fields??[]
      for(const [key,val] of Object.entries(params)){
        const f=fields.find(field=>field.key===key)
        if(!f)throw Error('「'+tool.name+'」有本机不支持的参数')
        if(!['string','number','boolean'].includes(typeof val)||typeof val==='number'&&!Number.isFinite(val))
          throw Error('「'+f.label+'」不是简单参数')
        if((f.type==='folder'||f.type==='file')&&val!=='')throw Error('不能交换本机文件或目录路径')
        if(typeof val==='string'&&(val.length>16384||val.includes('\0')))throw Error('「'+f.label+'」文字过长或含无效字符')
        if(!writing&&f.type==='number'&&typeof val!=='number'&&val!=='')throw Error('「'+f.label+'」需要数字')
      }
      const values=checkOptions(tool,params as Options)
      for(const f of fields){
        const v=values[f.key]
        if(f.type==='number'&&f.step===1&&typeof v==='number'&&!Number.isSafeInteger(v))
          throw Error('「'+f.label+'」需要整数')
        if(!writing&&Object.hasOwn(params,f.key)&&!visible(f,values))
          throw Error('「'+f.label+'」与当前模式不兼容')
        if(f.type==='folder'||f.type==='file')delete values[f.key]
      }
      previous={tool,options:values}
      return {id:tool.id,options:values}
    }catch(e){throw Error('第 '+(i+1)+' 步 · '+(e instanceof Error?e.message:'无法读取'))}
  })
}

// Export only registered, visible fields. The task input, local ID, output path,
// engine path, preferences and transient execution state never enter this file.
export function encodeWorkflow(flow:Workflow,tools:Tool[],from:Platform){
  const steps=normalize(flow.steps,tools,{from,to:from,writing:true,notes:[]})
  const text=JSON.stringify({kind,version:1,from,name:title(flow.name),
    steps:steps.map(step=>({...step,version:version(tools.find(t=>t.id===step.id)!)}))},null,2)+'\n'
  withinLimit(text)
  return text
}
export function decodeWorkflow(text:string,tools:Tool[],to:Platform,existing:Workflow[]=[]):WorkflowDraft{
  withinLimit(text)
  let raw:unknown
  try{raw=JSON.parse(text.replace(/^\ufeff/,''))}catch{throw Error('请选择 super-slime 导出的工作流 JSON')}
  const file=record(raw,['kind','version','from','name','steps'])
  if(file.kind!==kind||file.version!==1||typeof file.from!=='string'||!['windows','android'].includes(file.from))
    throw Error('工作流文件格式或版本不受支持')
  const from=file.from as Platform
  const notes:string[]=[]
  const steps=normalize(file.steps,tools,{from,to,writing:false,notes})
  const base=title(file.name)
  let name=base,n=1
  while(existing.some(w=>w.name===name)){
    const suffix='（副本'+(n>1?' '+n:'')+'）'
    name=base.slice(0,50-suffix.length).replace(/[\ud800-\udbff]$/,'')+suffix
    n++
  }
  return {id:crypto.randomUUID(),name,steps,incoming:{from,notes}}
}
export async function readWorkflow(file:File,tools:Tool[],to:Platform,existing:Workflow[]){
  if(!/\.json$/i.test(file.name)||file.size>maxWorkflowBytes||!file.size)throw Error('请选择 128 KiB 以内的工作流 JSON 文件')
  let text:string
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())}
  catch{throw Error('无法读取工作流，请使用 UTF-8 编码的 JSON 文件')}
  return decodeWorkflow(text,tools,to,existing)
}
export function reviewNote(flow:WorkflowDraft){
  const info=flow.incoming
  return info?['来自 '+(info.from==='windows'?'Windows':'Android')+'。请核对步骤和参数，保存后会添加为独立副本。',...info.notes].join(' '):''
}
