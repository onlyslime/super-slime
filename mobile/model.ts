import {defaults,visible} from '../src/shared/fields.js'
import type {Workflow} from '../src/shared/types.js'
import type {Field,Options,Value} from '../src/shared/plugin.js'
import type {MobileTool,MobileResult} from './plugin.js'
import {selectionProblem} from './file-limits.js'
import {extension} from './io.js'
import {prepareAssets,requiredAssets,retainAssets,type Asset} from './cache.js'

export type Theme='system'|'light'|'dark'
export type Palette='classic'|'ink'
export interface Profile {theme:Theme;palette:Palette;recent:string[];favorites:string[];hidden:string[];defaults:Record<string,Options>;flows:Workflow[]}
export interface Job {
  id:string;tool:MobileTool;files:File[];text:string;options:Options;time:number
  abort:AbortController
  status:'queued'|'running'|'done'|'error'|'cancelled'
  progress:number;message:string;result?:MobileResult;error?:string
}
export interface Input {tool:MobileTool;files:File[];text:string;options:Options}
export const profileKey='super-slime.profile.v1'
export type ProfileStatus='new'|'ready'|'damaged'|'blocked'|'failed'
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const toolId=(v:unknown):v is string=>typeof v==='string'&&/^[\w-]+\.[\w.-]+$/.test(v)
function options(v:unknown):v is Options{
  return record(v)&&Object.entries(v).every(([key,value])=>
    !['__proto__','constructor','prototype'].includes(key)&&
    (typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)))
}
function savedFlow(v:unknown):Workflow|undefined{
  if(!record(v)||typeof v.id!=='string'||!v.id.trim()||typeof v.name!=='string'||!v.name.trim()||
    !Array.isArray(v.steps)||v.steps.length<2||v.steps.length>8)return
  // Keep flows referring to disabled tools and their explicit text parameters.
  const steps:Workflow['steps']=[]
  for(const step of v.steps){
    if(!record(step)||!toolId(step.id)||!options(step.options))return
    steps.push({id:step.id,options:step.options})
  }
  return {id:v.id,name:v.name,steps}
}
export function loadProfile(tools?:readonly MobileTool[]):{value:Profile;status:ProfileStatus}{
  const value:Profile={theme:'system',palette:'classic',recent:[],favorites:[],hidden:[],defaults:{},flows:[]}
  let raw:string|null,data:unknown
  try{raw=localStorage.getItem(profileKey)}catch{return {value,status:'blocked'}}
  if(raw===null)return {value,status:'new'}
  try{data=JSON.parse(raw)}catch{return {value,status:'damaged'}}
  if(!record(data))return {value,status:'damaged'}
  const catalog=tools&&new Map(tools.map(t=>[t.id,t]))
  let damaged=Object.keys(data).some(k=>!Object.hasOwn(value,k))
  if(data.theme==='system'||data.theme==='light'||data.theme==='dark')value.theme=data.theme
  else if(data.theme!==undefined)damaged=true
  if(data.palette==='classic'||data.palette==='ink')value.palette=data.palette
  else if(data.palette!==undefined)damaged=true
  for(const key of ['favorites','recent','hidden'] as const){
    const items=data[key]
    if(items===undefined)continue
    if(!Array.isArray(items)){damaged=true;continue}
    const ids=new Set<string>()
    for(const id of items){
      if(!toolId(id)||catalog&&!catalog.has(id)||ids.has(id)){damaged=true;continue}
      if(key==='recent'&&ids.size>=18){damaged=true;break}
      ids.add(id)
    }
    value[key]=Array.from(ids)
  }
  if(record(data.defaults)){
    for(const [id,fields] of Object.entries(data.defaults)){
      const tool=catalog?.get(id)
      if(!toolId(id)||!record(fields)||catalog&&!tool){damaged=true;continue}
      const clean=tool?preferenceOptions(tool,fields as Options,false):options(fields)?fields:{}
      if(Object.keys(clean).length!==Object.keys(fields).length)damaged=true
      value.defaults[id]=clean
    }
  }else if(data.defaults!==undefined)damaged=true
  if(Array.isArray(data.flows)){
    const ids=new Set<string>()
    for(const item of data.flows){
      if(ids.size>=50){damaged=true;break}
      const flow=savedFlow(item)
      if(!flow||ids.has(flow.id)){damaged=true;continue}
      ids.add(flow.id)
      value.flows.push(flow)
    }
  }else if(data.flows!==undefined)damaged=true
  return {value,status:damaged?'damaged':'ready'}
}
export function profile():Profile{return loadProfile().value}
function checkedNumber(f:Field,value:Value){
  const n=Number(value)
  if((typeof value!=='number'&&typeof value!=='string')||!String(value).trim()||!Number.isFinite(n)||n<(f.min??-Infinity)||
    n>(f.max??Infinity)||(f.step===1&&!Number.isInteger(n)))throw Error('请检查「'+f.label+'」的范围')
  return n
}

// Save only non-text preferences. A single stale or malformed value from a
// previous version must not discard valid settings or break the next visit.
export function preferenceOptions(tool:MobileTool,values:Options,strict=true){
  const clean:Options={}
  for(const f of tool.fields??[]){
    const v=values[f.key]
    if(v===undefined)continue
    try{
      if(f.type==='number')clean[f.key]=checkedNumber(f,v)
      else if((f.type==='select'&&f.choices?.some(c=>c.value===v))||
        (f.type==='checkbox'&&typeof v==='boolean')||
        (f.type==='color'&&typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)))clean[f.key]=v
      else if(['select','checkbox','color'].includes(f.type))throw Error('请检查「'+f.label+'」的选项')
    }catch(error){if(strict&&visible(f,values))throw error}
  }
  return clean
}
export const initialOptions=(p:Profile,t:MobileTool)=>({...defaults(t),...preferenceOptions(t,p.defaults?.[t.id]??{},false)})
export const needsFlowText=(tool:MobileTool,text:string)=>tool.flow?.steps[0]?.id==='image.qrcode'&&!text.trim()
export function validate({tool,files,text,options}:Input){
  if(tool.input==='files'){
    const minimum=tool.flow?Math.max(1,tool.minFiles??1):tool.minFiles??1
    if(files.length<minimum)throw Error('请至少选择 '+minimum+' 个文件')
    if(files.length>(tool.maxFiles??100))throw Error('每次最多支持 '+(tool.maxFiles??100)+' 个文件')
    for(const file of files)if(tool.extensions?.length&&!tool.extensions.includes(extension(file.name)))throw Error('暂不支持此格式 · '+file.name)
  }
  if(text.length>2_000_000)throw Error('单次最多处理 200 万字符')
  if(needsFlowText(tool,text))throw Error('请输入二维码内容')
  return checkedOptions(tool,options)
}
export function checkedOptions(tool:MobileTool,options:Options){
  const result:Options={}
  for(const f of tool.fields??[]){
    if(!visible(f,options))continue
    const val=options[f.key]??f.default
    if(val===undefined||val===''){
      if(f.required)throw Error('请填写「'+f.label+'」')
      if(val==='')result[f.key]=''
      continue
    }
    if(f.type==='number')result[f.key]=checkedNumber(f,val)
    else if(f.type==='select'&&!f.choices?.some(c=>c.value===val))throw Error('请检查「'+f.label+'」的选项')
    else result[f.key]=val
  }
  return result
}
export function matches(t:MobileTool,files:File[]){
  return t.input==='files'&&!selectionProblem(t,files)
}
const waiting:{job:Job;assets:Asset[];release:()=>void}[]=[]
let running=false
const yieldToUi=()=>new Promise<void>(resolve=>setTimeout(resolve,25))
export function enqueue(job:Job,notify:(job:Job)=>void){
  const steps=job.tool.flow?.steps??[{id:job.tool.id,options:job.options}]
  const assets=requiredAssets(steps,job.files)
  const release=retainAssets(assets)
  // Protect later workflow steps as soon as the user queues a job. A queued
  // cancellation can release immediately. Active jobs release after cleanup.
  job.abort.signal.addEventListener('abort',release,{once:true})
  waiting.push({job,assets,release})
  notify({...job})
  if(!running)void pump(notify)
}
async function pump(notify:(job:Job)=>void){
  running=true
  while(waiting.length){
    const {job:j,assets,release}=waiting.shift()!
    const signal=j.abort.signal
    signal.removeEventListener('abort',release)
    if(signal.aborted){release();continue}
    j.status='running'
    j.message='处理中'
    notify({...j})
    try{
      await prepareAssets(assets,signal)
      await yieldToUi()
      signal.throwIfAborted()
      let tick=0
      const result=await j.tool.run({files:j.files,text:j.text,options:j.options,signal,progress(fraction,label){
        if(Date.now()-tick<85&&fraction<1)return
        tick=Date.now()
        j.progress=Math.max(0,Math.min(fraction,.99))
        if(label)j.message=label
        notify({...j})
      }})
      signal.throwIfAborted()
      j.result=result
      j.progress=1
      j.status='done'
      j.message='处理完成'
    }catch(e){
      if(signal.aborted||e instanceof Error&&e.name==='AbortError'){j.status='cancelled';j.message='已取消'}
      else{j.status='error';j.message='处理失败';j.error=e instanceof Error?e.message:String(e)}
    }finally{release()}
    notify({...j})
  }
  running=false
}
