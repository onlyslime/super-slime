import {type ReactNode} from 'react'
import {ArrowLeft,LayoutGrid,Star,LoaderCircle,PackageOpen} from 'lucide-react'
import type {Category} from '../src/shared/plugin.js'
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
export function Rows({list,open,starred,toggle}:{list:MobileTool[];open:(t:MobileTool)=>void;starred:string[];toggle:(t:MobileTool)=>void}){
  return <section className="rows">{list.map(t=><article className="entry" key={t.id} data-tool={t.id}>
    <button className="entry-body" title={t.description} onClick={()=>open(t)}><Glyph tool={t}/><span><b>{t.name}</b></span></button>
    <StarButton name={t.name} active={starred.includes(t.id)} change={()=>toggle(t)}/>
  </article>)}</section>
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
