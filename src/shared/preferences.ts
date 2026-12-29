import type {Options,Tool} from './plugin.js'
import {initial,type Settings,type Workflow} from './types.js'
import {defaults,visible} from './fields.js'
import {checkOptions} from './options.js'

const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)
const text=(value:unknown):value is string=>typeof value==='string'
const safe=(key:string)=>!['constructor','__proto__','prototype'].includes(key)
const values=(input:unknown):input is Options=>object(input)&&Object.entries(input).every(([key,val])=>
  safe(key)&&['string','boolean','number'].includes(typeof val))
const workflow=(w:unknown):w is Workflow=>object(w)&&text(w.id)&&text(w.name)&&
  Array.isArray(w.steps)&&w.steps.length>=2&&w.steps.length<=16&&
  w.steps.every(s=>object(s)&&text(s.id)&&safe(s.id)&&values(s.options))

/** Repair individual fields from older profiles without dropping unrelated user settings. */
export function preferences(raw:unknown):Settings{
  const source=object(raw)?raw:{}
  const out=structuredClone(initial)
  for(const key of ['recent','favorites','disabled'] as const){
    const list=source[key]
    if(Array.isArray(list))out[key]=[...new Set(list.filter(text).filter(safe))].slice(0,key==='recent'?24:1000)
  }
  if(['light','dark','system'].includes(source.theme as string))out.theme=source.theme as Settings['theme']
  if(source.scene==='ink')out.scene='ink'
  if(source.layout==='list')out.layout='list'
  for(const flag of ['hotkey','tray'] as const)out[flag]=source[flag]===true
  if(typeof source.zoom==='number'&&source.zoom>=.75&&source.zoom<=1.5)out.zoom=source.zoom
  for(const field of ['engineFolder','repository','output'] as const){
    if(text(source[field]))out[field]=source[field]
  }
  if(object(source.paths)){
    for(const [key,path] of Object.entries(source.paths))if(safe(key)&&text(path))out.paths[key]=path
  }
  if(object(source.config)){
    for(const [id,opts] of Object.entries(source.config)){
      if(safe(id)&&!['system.windows','science.doi'].includes(id)&&values(opts))out.config[id]=opts
    }
  }
  if(Array.isArray(source.workflows))out.workflows=source.workflows.filter(workflow).slice(0,200)
  return out
}

// Validate the visible fields that can actually be stored. Never require or
// persist file paths, long input fields or one-off consent when saving defaults.
export function optionDefaults(tool:Tool,source:Options={},strict=false):Options{
  const base=defaults(tool)
  const saved:Options={}
  if(!['system.windows','science.doi'].includes(tool.id))for(const f of tool.fields??[]){
    if(['file','folder','textarea'].includes(f.type)||!visible(f,{...base,...saved})||!Object.hasOwn(source,f.key))continue
    try{
      const result=checkOptions({...tool,fields:[{...f,showIf:undefined}]},source)
      const v=result[f.key]
      if(f.type==='number'&&typeof v==='number'&&f.step===1&&!Number.isSafeInteger(v))throw Error('「'+f.label+'」需要整数')
      if(v!==undefined)saved[f.key]=v
    }catch(e){if(strict)throw e}
  }
  return strict?saved:{...base,...saved}
}
