import {TextInput} from '../shared/paged-text.js'
import { type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, FilePlus2, FolderPlus, FolderOpen, X } from 'lucide-react'
import type { Field, Options, Tool } from '../shared/plugin.js'
import { visible } from '../shared/fields.js'
import {useFileOrder} from '../shared/file-order.js'
import { bytes, choose, type FileInfo } from './bridge.js'

export function Switch({on,change,label,disabled}:{on:boolean;change:(on:boolean)=>void;label:string;disabled?:boolean}) {
  return <button type="button" className="switch" role="switch" aria-checked={!!on} onClick={()=>change(!on)} aria-label={label} disabled={disabled}><i/></button>
}
export function Select({value,options,change,label}:{value:string;options:{value:string;label:string}[];change:(v:string)=>void;label:string}) {
  return <div className="select-wrap"><select aria-label={label} value={value} onChange={e=>change(e.currentTarget.value)}>{options.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select><ChevronDown size={15}/></div>
}
export function Fields({fields,values,update}:{fields:Field[];values:Options;update:(opts:Options)=>void}) {
  return <div className="fields">{fields.filter(f=>visible(f,values)).map(f=>{
    const value=values[f.key]??f.default??''
    const set=(v:string|number|boolean)=>update({...values,[f.key]:v})
    const id='option-'+f.key
    const placeholder=f.placeholder??(f.required?'必填':'选填')
    const wide=['textarea','file','folder'].includes(f.type)||f.type==='text'&&((f.placeholder?.length??0)>20||String(value).length>40)
    let control:ReactNode
    if(f.type==='checkbox') control=<Switch on={!!value} change={set} label={f.label}/>
    else if(f.type==='select')control=<Select value={String(value)} label={f.label} options={f.choices??[]} change={set}/>
    else if(f.type==='textarea')control=<TextInput className="field-area" id={id} aria-label={f.label} spellCheck={false} value={String(value)} placeholder={placeholder} update={set}/>
    else if(f.type==='file'||f.type==='folder')control=<div className="file-field"><input aria-label={f.label} value={String(value)} placeholder={placeholder} readOnly/>{value!==''&&<button className="icon-btn" title="移除选择" onClick={()=>set('')}><X size={14}/></button>}<button className="btn" onClick={async()=>{const [path]=await choose(f.extensions,false,f.type==='folder');if(path)set(path)}}><FolderOpen size={15}/>浏览</button></div>
    else if(f.type==='color')control=<div className="color-field"><input type="color" id={id} aria-label={f.label} value={String(value)} onChange={e=>set(e.currentTarget.value)}/><span>{String(value).toUpperCase()}</span></div>
    else control=<input type={f.type} id={id} aria-label={f.label} step={f.step??'any'} min={f.min} max={f.max} value={String(value)} placeholder={placeholder} onChange={e=>set(f.type==='number'&&e.target.value!==''?Number(e.target.value):e.target.value)}/>
    return <div key={f.key} className={'field '+f.type+(wide?' wide':'')}><div className="field-line"><label htmlFor={id}>{f.label}{f.required&&f.default===undefined&&<em> *</em>}</label>{control}</div>{f.hint&&<small>{f.hint}</small>}</div>
  })}</div>
}
export function move<T>(list:T[],from:number,to:number) {
  const next=list.slice()
  if(from<0||to<0||from>=list.length||to>=list.length)return next
  next.splice(to,0,...next.splice(from,1))
  return next
}
type Selection={files:FileInfo[];update:(items:FileInfo[])=>void}
export function FileList({files,update:apply,single=false,expanded=true,locate}:Selection&{single?:boolean;expanded?:boolean;locate?:(index:number)=>void}){
  const {list,controls,change:update}=useFileOrder(files,apply)
  if(!expanded)return null
  return <>{controls}{files.length>0&&<div className="inputs" ref={list}>{files.map((f,i)=>{
    const label='第 '+(i+1)+' 项 '+f.name
    return <div className={'file-item'+(f.missing?' missing-file':'')} key={f.path}>
      <span className="seq">{i+1}</span><span className="file-name" title={f.path}>{f.name||f.path}</span>
      {f.missing&&locate?<button className="small-link" aria-label={'补选'+label} onClick={()=>locate(i)}>补选</button>:
        <small>{f.folder?'文件夹':bytes(f.size)}</small>}
      {!single&&files.length>1&&<>
        <button title="上移" aria-label={'上移'+label} className="icon-btn" disabled={i===0} onClick={()=>update(move(files,i,i-1))}><ArrowUp size={14}/></button>
        <button title="下移" aria-label={'下移'+label} className="icon-btn" disabled={i===files.length-1} onClick={()=>update(move(files,i,i+1))}><ArrowDown size={14}/></button>
      </>}
      <button title="移除" aria-label={'移除'+label} className="icon-btn" onClick={()=>update(files.filter((_,k)=>k!==i))}><X size={15}/></button>
    </div>
  })}</div>}</>
}
export function FilePicker({tool,files,update,add,match,locate}:Selection&{tool:Tool;add:(folder:boolean)=>void;match:()=>void;locate:(index:number)=>void}) {
  const folder=tool.input==='folder'
  const mixed=tool.input==='paths'
  const single=tool.maxFiles===1||folder
  const exts=tool.extensions?.map(x=>x.toUpperCase()).join('、')
  return <section className="input-section">
    <div className="panel-title"><b>{folder?'文件夹':'文件'}{files.length>0?' · '+files.length:''}</b><div className="grow"/>{files.length>0&&<>
      <button className="small-link" disabled={files.some(f=>f.missing)} onClick={match}>换工具</button>
      <button className="small-link" onClick={()=>update([])}>清空</button>
      <button className="small-link" onClick={()=>add(folder)}>{single?'重新选择':'添加文件'}</button>{mixed&&<button className="small-link" onClick={()=>add(true)}>添加文件夹</button>}
    </>}</div>
    {!files.length&&<div className="input-zone">
      <button className="zone-link" onClick={()=>add(folder)}>
        {folder?<FolderPlus size={26}/>:<FilePlus2 size={26}/>}
        <strong>选择或拖入{folder?'文件夹':'文件'}</strong>
        <small title={exts}>{exts||(folder?'读取目录内容':single?'单个文件':'可多选')}</small>
      </button>
      {mixed&&<button className="small-link" onClick={()=>add(true)}>选择文件夹</button>}
    </div>}
    <FileList files={files} update={update} single={single} locate={locate}/>
  </section>
}
export function OutputFolder({path,change,initial}:{path:string;change:(v:string)=>void;initial:string}) {
  return <div className="output-folder">
    <div className="panel-title"><b>输出位置</b><span className="grow"/>{path!==initial&&<button className="small-link" onClick={()=>change(initial)}>恢复默认</button>}</div>
    <button className="path-button" title={path} onClick={async()=>{const [folder]=await choose([],false,true);if(folder)change(folder)}}><FolderOpen size={16}/><span dir="rtl">{path}</span><strong>更改</strong></button>
    <small>另存副本，保留原件</small>
  </div>
}
