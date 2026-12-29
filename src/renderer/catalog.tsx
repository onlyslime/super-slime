import {useMemo,type ReactNode} from 'react'
import {
  FileText, Images, Film, AudioLines, Files, FolderOpen, CodeXml, Monitor, FlaskConical, Blocks,
  LayoutGrid, House, Star, History, Workflow, ListChecks, Settings, List, SearchX, X, FileUp, type LucideIcon
} from 'lucide-react'
import catalogIcons,{spellings} from 'super-slime:icons'
import {makeToolSearch} from '../shared/search.js'
import type { Category, Tool } from '../shared/plugin.js'
import type {Settings as Preferences} from '../shared/types.js'
import {acceptsFiles,byIds,catalogGroups,groupIds,groupTools,rankFiles,type Group} from '../shared/catalog.js'
import {editorTools} from '../shared/text-drop.js'
import {type FileInfo,bytes} from './bridge.js'

export const categories:Record<Category,[string,LucideIcon]>={
  pdf:['PDF',FileText],image:['图片',Images],video:['视频',Film],audio:['音频',AudioLines],
  document:['文档',Files],file:['文件',FolderOpen],dev:['开发',CodeXml],system:['系统',Monitor],
  science:['数据与计算',FlaskConical],other:['日常',Blocks]
}
export const nav={home:['首页',House],all:['工具',LayoutGrid],workflows:['工作流',Workflow],tasks:['任务',ListChecks],settings:['设置',Settings]} as const
export type Nav=keyof typeof nav
export type Page=Nav|'favorites'|'recent'|'engines'|Group
export function Emblem({tool,size=20}:{tool:Tool;size?:number}) {
  const Icon=catalogIcons[tool.icon]??categories[tool.category][1]
  return <span className="glyph"><Icon size={size} strokeWidth={1.8}/></span>
}
export function State({icon:Icon,children,detail,action}:{icon:LucideIcon;children:ReactNode;detail?:string;action?:ReactNode}){
  return <section className="empty"><Icon size={32} strokeWidth={1.6}/><h3>{children}</h3>{detail&&<p>{detail}</p>}{action}</section>
}
export function Section({title,count,children}:{title:string;count?:number;children?:ReactNode}){
  return <div className="section-head"><h2>{title}</h2>{count!==undefined&&<span className="count">{count}</span>}<div className="grow"/>{children}</div>
}
export function PageHead({title,detail,children}:{title:string;detail?:string;children?:ReactNode}){
  return <header className="page-head"><div><h1>{title}</h1>{detail&&<p>{detail}</p>}</div><div className="grow"/>{children}</header>
}
export function StarButton({active,toggle}:{active:boolean;toggle:()=>void}) {
  return <button className={'star icon-btn'+(active?' marked':'')} title={active?'取消收藏':'收藏工具'} aria-pressed={active} onClick={toggle}><Star size={16} fill={active?'currentColor':'none'}/></button>
}
export function useSearch(tools:Tool[],query:string) {
  const search=useMemo(()=>makeToolSearch(tools,spellings),[tools])
  return useMemo(()=>search(query),[query,search])
}
const picks=['pdf.merge','image.compress','video.convert','dev.json','image.qrcode','file.rename','document.diff','video.audio']
export function frequent(all:Tool[],prefs:Preferences) {
  return byIds([...prefs.favorites,...prefs.recent,...picks],all).slice(0,8)
}
export function orderedTools(page:Page,all:Tool[],prefs:Preferences,query:string,matches:Tool[],files:FileInfo[]) {
  if(files.length){
    const editors=editorTools(files)
    const compatible=matches.filter(t=>t.input==='text'?editors.includes(t.id):acceptsFiles(t,files))
    return query.trim()?compatible:rankFiles(compatible,files.length,files[0].extension,prefs.favorites,editors)
  }
  if(query.trim())return matches
  if(page==='favorites'||page==='recent')return byIds(prefs[page],all)
  if(page==='all')return all
  return groupIds.includes(page as Group)?groupTools(all,page as Group):[]
}
interface HomeProps {
  page:Page;tools:Tool[];active:Tool[];query:string;selected:number;files:FileInfo[];prefs:Preferences
  settings:(p:Partial<Preferences>)=>void;navigate:(p:Page)=>void
  open:(tool:Tool)=>void;favorite:(tool:Tool)=>void;choose:()=>void;reset:()=>void
}

export function Home({page,tools,active,query,selected,files,prefs,settings,navigate,open,favorite,choose,reset}:HomeProps) {
  const finding=!!files.length||!!query.trim()
  const launcher=page==='home'&&!files.length
  const logo=launcher&&<div className="landing enter">
    <button type="button" className="hero" onClick={choose} title="选择文件" aria-label="选择文件" aria-keyshortcuts="Control+O">
      <img alt="super-slime" src="./logo.svg" draggable={false}/>
    </button>
  </div>
  if(launcher&&!finding)return <>{logo}</>
  const sections=catalogGroups(tools)
  const grouped=page!=='recent'&&page!=='favorites'
  const filter=(id:Page,label:string)=>{
    const current=page===id||id==='all'&&grouped
    return <button key={id} className={current?'chosen':''} aria-pressed={current} onClick={()=>navigate(page===id&&grouped?'all':id)}>{label}</button>
  }
  const layout=launcher?'list':prefs.layout
  const cards=(list:Tool[])=><div className={'tools '+layout}>{list.map((tool,index)=>
    <article key={tool.id} id={'result-'+tool.id} className={'tool-card'+(finding&&index===selected?' selected':'')} data-tool={tool.id}>
      <button className="tool-link" onClick={()=>open(tool)} title={tool.description}>
        <Emblem tool={tool} size={19}/><span className="tool-name">{tool.name}</span>
      </button>
      <StarButton active={prefs.favorites.includes(tool.id)} toggle={()=>favorite(tool)}/>
    </article>
  )}</div>
  const layoutButtons=<div className="segment view-switch">{([['grid',LayoutGrid,'网格视图'],['list',List,'列表视图']] as const).map(([value,Icon,label])=>
    <button key={value} title={label} aria-pressed={layout===value} onClick={()=>settings({layout:value})}><Icon size={16}/></button>)}</div>
  return <>{logo}<div className={launcher?'catalog matches enter':'page catalog enter'}>
    {!finding?<header className="browse">
      <div className="browse-tabs">
        <div className="filter-tabs" role="group" aria-label="工具列表">
          {filter('all','全部')}{filter('favorites','收藏')}{filter('recent','最近')}
        </div>
        <span className="grow"/>{layoutButtons}
      </div>
      {grouped&&<div className="tool-groups" role="group" aria-label="按类别筛选">
        {sections.map(({id,name})=>filter(id,name))}
      </div>}
    </header>:files.length>0?<div className="file-bar">
      <FileUp size={19}/><strong title={files.map(f=>f.name).join('\n')}>{files[0].name}{files.length>1?' 等 '+files.length+' 项':''}</strong>
      <small>{bytes(files.reduce((a,b)=>a+b.size,0))}</small>
      <div className="grow"/><button className="small-link" onClick={choose}>重选</button>
      <button className="icon-btn" title="清除文件" onClick={reset}><X size={17}/></button>
    </div>:null}
    {!active.length?<State icon={finding?SearchX:page==='favorites'?Star:History}
      action={files.length&&query.trim()?<button className="small-link" onClick={reset}>搜索全部工具</button>:undefined}>
      {finding?'没有匹配的工具':page==='favorites'?'暂无收藏':page==='recent'?'暂无记录':'暂无工具'}
    </State>:page==='all'&&!finding?
      sections.map(({id,name,tools:list})=><section key={id}><h2>{name}</h2>{cards(list)}</section>):cards(active)}
  </div></>
}
