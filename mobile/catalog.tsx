import {useState,type ReactNode} from 'react'
import {ArrowLeft,ArrowDown,ArrowUp,ChevronDown,LayoutGrid,Star,LoaderCircle,PackageOpen,X} from 'lucide-react'
import type {Category} from '../src/shared/plugin.js'
import {missingFiles} from '../src/shared/catalog.js'
import {useFileOrder} from '../src/shared/file-order.js'
import {size} from './io.js'
import {icons} from 'super-slime:mobile-tools'
import type {MobileTool} from './plugin.js'
import type {Job} from './model.js'

export const categories:Record<Category,string>={pdf:'PDF',image:'图片',video:'视频',audio:'音频',document:'文档',file:'文件',dev:'开发',science:'科研与数据',system:'系统',other:'其他'}
export function Glyph({tool:t}:{tool:MobileTool}){
  const Icon=icons[t.icon]??LayoutGrid
  return <span className="glyph"><Icon size={20} strokeWidth={1.8}/></span>
}
export function Back({back}:{back:()=>void}){
  return <button className="icon" aria-label="返回" onClick={back}><ArrowLeft size={21}/></button>
}
export function StarButton({active,change,name}:{active:boolean;change:()=>void;name?:string}){
  return <button className="icon" aria-label={(active?'取消收藏':'收藏')+(name?' '+name:'')} onClick={change} aria-pressed={active}><Star size={19} fill={active?'currentColor':'none'}/></button>
}
export function Rows({list,open,starred,toggle,count=0}:{list:MobileTool[];open:(t:MobileTool)=>void;starred:string[];toggle:(t:MobileTool)=>void;count?:number}){
  return <section className="rows">{list.map(t=><article className="entry" key={t.id} data-tool={t.id}>
    <button className="entry-body" title={t.description} onClick={()=>open(t)}><Glyph tool={t}/><span><b>{t.name}</b>
      {count>0&&missingFiles(t,count)>0&&<small>还需 {missingFiles(t,count)} 个文件</small>}
    </span></button>
    <StarButton name={t.name} active={starred.includes(t.id)} change={()=>toggle(t)}/>
  </article>)}</section>
}
type Selection={files:File[];update:(next:File[])=>void}
export function PickedFiles({files,update:apply,expanded=true}:Selection&{expanded?:boolean}){
  const {list,controls,change:update}=useFileOrder(files,apply)
  if(!expanded)return null
  const shift=(at:number,direction:number)=>{
    const copy=[...files]
    const [file]=copy.splice(at,1)
    copy.splice(at+direction,0,file)
    update(copy)
  }
  return <>{controls}{files.length>0&&<div className="picked" ref={list}>{files.map((f,i)=><div className="file-item" key={i}>
    <span><b title={f.name}>{f.name}</b><small>{files.length>1?'第 '+(i+1)+' 项 · ':''}{size(f.size)}</small></span>
    {files.length>1&&<><button className="icon" disabled={i===0} aria-label={'上移第 '+(i+1)+' 项 '+f.name} onClick={()=>shift(i,-1)}><ArrowUp size={15}/></button>
    <button className="icon" disabled={i===files.length-1} aria-label={'下移第 '+(i+1)+' 项 '+f.name} onClick={()=>shift(i,1)}><ArrowDown size={15}/></button></>}
    <button className="icon" aria-label={'移除第 '+(i+1)+' 项 '+f.name} onClick={()=>update(files.filter((_,j)=>i!==j))}><X size={16}/></button>
  </div>)}</div>}</>
}
export function FileSummary({files,update}:Selection){
  const [expanded,setExpanded]=useState(false)
  return <section className="file-summary">
    <button className="line" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>
      <b>{files[0]?.name}</b>
      <small>{files.length>1?files.length+' 项 · ':''}{size(files.reduce((sum,f)=>sum+f.size,0))}</small>
      <ChevronDown size={16}/>
    </button>
    <PickedFiles files={files} update={update} expanded={expanded}/>
  </section>
}
export function Empty({children,detail}:{children:ReactNode;detail?:string}){
  return <div className="empty"><PackageOpen size={31} strokeWidth={1.65}/><b>{children}</b>{detail&&<small>{detail}</small>}</div>
}
export function JobProgress({job,cancel}:{job:Job;cancel:()=>void}){
  return <div className="job-progress">
    <div className="line"><LoaderCircle className="spin" size={17}/><b>{job.message}</b><span className="space"/>
      <span>{Math.round(job.progress*100)}%</span><button className="link" onClick={cancel}>取消</button></div>
    <progress value={job.progress} max={1}/>
  </div>
}
export const active=(job?:Job)=>job?.status==='queued'||job?.status==='running'
