import {useEffect,useMemo,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {ChevronRight,ChevronDown,Grid2X2,House,ListChecks,Moon,Search,Settings,Sun,Trash2,Workflow as FlowIcon,X} from 'lucide-react'
import {readWorkflow,type WorkflowDraft} from '../src/shared/workflow-file.js'
import {Flows,EditFlow,newFlow} from './flows.js'
import {limit as maxEditorBytes} from './plugins/text/native.js'
import {editorTools,readDraft} from '../src/shared/text-drop.js'
import {makeToolSearch} from '../src/shared/search.js'
import {byIds,catalogGroups,rankFiles,groupTools,type Group} from '../src/shared/catalog.js'
import tools,{tokens} from 'super-slime:mobile-tools'
import {version} from 'super-slime:mobile-index'
import {Back,Glyph,Empty,Rows,active,JobProgress} from './catalog.js'
import {cached,purge,importAsset,assetName,cacheGroups,inventory,inspectPast,clearPast,type Asset} from './cache.js'
import {loadProfile,profileKey,initialOptions,matches,enqueue,type Job,type Input,type Profile} from './model.js'
import {size,extension,message,save as saveCopy} from './io.js'
import {PreferenceTransfer} from '../src/shared/preference-transfer.js'
import {Results} from './result.js'
import Workspace from './workspace.js'
import {useShare} from './share.js'
import Monitor from './monitor.js'
import type {MobileTool} from './plugin.js'
import logo from '../assets/logo.svg'
import './style.css'

const titles={home:'首页',catalog:'工具',flows:'工作流',tasks:'任务',options:'设置',pick:'匹配工具',licenses:'开源许可',manage:'工具管理'}
type Page=keyof typeof titles
type Filter=Group|'favorites'|'recent'|'all'
const tabs=[['home','首页',House],['catalog','工具',Grid2X2],['flows','工作流',FlowIcon],['tasks','任务',ListChecks]] as const
const searchTools=makeToolSearch(tools,tokens)
function SettingsView({prefs,edit,go,notify}:{prefs:Profile;edit:(v:Partial<Profile>)=>void;go:(page:Page)=>void;notify:(s:string)=>void}){
  const [parts,setParts]=useState<Asset[]>([])
  const local=useRef<HTMLInputElement>(null)
  const [deleting,confirm]=useState('')
  const [past,setPast]=useState<string[]>([])
  const [inspecting,inspect]=useState(false)
  const [older,review]=useState<{hash:string;size:number}[]>([])
  const refresh=async()=>{const state=await inventory();setParts(state.parts);setPast(state.past)}
  useEffect(()=>{void refresh().catch(e=>notify(message(e)))},[])
  const checkPast=async()=>{
    inspect(true)
    try{
      const items=await inspectPast(past)
      review(items)
      if(!items.length)notify('未发现可以确认的旧版组件，已保留原数据')
    }catch(e){notify(message(e))}
    finally{inspect(false)}
  }
  const discard=async()=>{
    inspect(true)
    try{
      await clearPast(older);review([]);await refresh()
      notify('已清理旧版组件，当前工具和设置已保留')
    }catch(e){notify(message(e))}
    finally{inspect(false)}
  }
  const remove=async(items:Asset[])=>{
    try{await Promise.all(items.map(purge));setParts(await cached());confirm('');notify(items[0].url?'已清理，下次使用自动获取':'已清理，下次使用可重新导入')}
    catch(e){notify(message(e))}
  }
  return <>
    <section className="panel pref">
      <div className="pref-row"><span>主题</span><div className="switcher">{([['system','系统'],['light','浅色'],['dark','深色']] as const).map(([theme,label])=><button key={theme} aria-pressed={prefs.theme===theme} onClick={()=>edit({theme})}>{label}</button>)}</div></div>
      <div className="pref-row"><span>配色</span><div className="switcher">{([['classic','咖褐'],['ink','墨黑']] as const).map(([palette,label])=><button key={palette} aria-pressed={prefs.palette===palette} onClick={()=>edit({palette})}>{label}</button>)}</div></div>
      <button className="pref-row" onClick={()=>go('manage')}>工具管理<span className="space"/><small>已启用 {tools.length-prefs.hidden.length}</small><ChevronRight size={16}/></button>
      <div className="pref-row">最近使用<span className="space"/><button className="link" disabled={!prefs.recent.length} onClick={()=>{edit({recent:[]});notify('已清空使用记录')}}>清除记录</button></div>
      <PreferenceTransfer platform="android" tools={tools} state={prefs} apply={edit}
        save={async text=>({message:await saveCopy({name:'super-slime.preferences.json',blob:new Blob([text],{type:'application/json'})})})}/>
    </section>
    <h2>工具缓存</h2>
    <section className="panel pref">
      <div className="pref-row"><span>本机缓存<small>{size(parts.reduce((n,p)=>n+p.size,0))}</small></span>
        <input ref={local} type="file" hidden aria-label="导入已验证组件" onChange={async e=>{
          const file=e.currentTarget.files?.[0]
          e.currentTarget.value=''
          if(!file)return
          try{const item=await importAsset(file);setParts(await cached());notify('已校验并保存 '+item.id)}catch(error){notify(message(error))}
        }}/>
        <button className="link" onClick={()=>local.current?.click()}>从文件导入</button></div>
      {cacheGroups(parts).map(({primary:p,items,size:bytes})=><div className="pref-row" key={p.id}><span>{assetName(p)}<small>{p.format==='font'?items.length+' 款字体':p.id} · v{p.version} · {size(bytes)}</small></span>
        <span className="space"/>{deleting===p.id?<><button className="link" onClick={()=>confirm('')}>取消</button><button className="link error" onClick={()=>remove(items)}>确认清理</button></>:<button aria-label={'清理 '+(p.format==='font'?'公式字体':p.id)} className="icon" onClick={()=>confirm(p.id)}><Trash2 size={16}/></button>}</div>)}
      {!!past.length&&<div className="pref-row">
        <span>旧版缓存<small>{older.length?older.length+' 项 · '+size(older.reduce((total,f)=>total+f.size,0))+'，回退旧版本时可能需要重新获取':past.length+' 项，当前版本无需使用'}</small></span>
        {older.length?<><button className="link" disabled={inspecting} onClick={()=>review([])}>取消</button><button className="link error" disabled={inspecting} onClick={discard}>清理旧版</button></>:
          <button className="link" disabled={inspecting} onClick={checkPast}>{inspecting?'检查中':'查看占用'}</button>}
      </div>}
      <p className="hint">文件在本机处理。组件来自 jsDelivr，语音模型来自 Hugging Face。查询文献时仅发送你确认的 DOI。</p>
    </section>
    <section className="panel pref">
      <div className="pref-row">super-slime<small>v{version} · {tools.length} 个工具</small></div>
      <button className="pref-row" onClick={()=>go('licenses')}>第三方组件与开源许可<ChevronRight size={16}/></button>
    </section>
  </>
}
function App(){
  const [{value:prefs,status},set]=useState(()=>loadProfile(tools))
  const pending=useRef<'initial'|'manual'|'recent'>('initial')
  const warned=useRef(false)
  const [page,setPage]=useState<Page>('home')
  const [category,select]=useState<Filter>('all')
  const [drag,setDrag]=useState(false)
  const dragDepth=useRef(0)
  const [tool,setTool]=useState<Input>()
  const workflowPicker=useRef<HTMLInputElement>(null)
  const [draft,editFlow]=useState<WorkflowDraft>()
  const [files,put]=useState<File[]>([])
  const [q,query]=useState('')
  const [jobs,update]=useState<Job[]>([])
  const [toast,show]=useState('')
  const [expanded,expand]=useState('')
  const [following,system]=useState(()=>matchMedia('(prefers-color-scheme:dark)').matches)
  const content=useRef<HTMLElement>(null),search=useRef<HTMLInputElement>(null),picker=useRef<HTMLInputElement>(null)
  const timer=useRef(0),savedScroll=useRef(0)
  const dark=prefs.theme==='dark'||(prefs.theme==='system'&&following)
  useEffect(()=>{
    const m=matchMedia('(prefers-color-scheme:dark)')
    const change=()=>system(m.matches)
    m.addEventListener('change',change)
    change()
    return()=>m.removeEventListener('change',change)
  },[])
  useEffect(()=>{
    const root=document.documentElement
    root.dataset.theme=dark?'dark':'light';root.dataset.palette=prefs.palette
    document.querySelector('meta[name=theme-color]')?.setAttribute('content',getComputedStyle(root).getPropertyValue('--bg').trim())
  },[dark,prefs.palette])
  const edit=(change:Partial<Profile>,automatic=false)=>{
    if(status!=='failed'&&Object.entries(change).every(([k,v])=>v===prefs[k as keyof Profile]))return
    if(!automatic||pending.current!=='manual')pending.current=automatic?'recent':'manual'
    set(p=>({...p,value:{...p.value,...change}}))
  }
  const remember=(id:string)=>{
    if(prefs.recent[0]!==id)edit({recent:[id,...prefs.recent.filter(k=>k!==id)].slice(0,18)},true)
  }
  const enabled=useMemo(()=>tools.filter(t=>!prefs.hidden.includes(t.id)),[prefs.hidden])
  const sections=useMemo(()=>catalogGroups(enabled),[enabled])
  const opening=useRef(0)
  useEffect(()=>()=>{opening.current++},[page,files,q,tool])
  const open=async(t:MobileTool)=>{
    const current=++opening.current
    const options=initialOptions(prefs,t)
    savedScroll.current=content.current?.scrollTop||0
    if(t.view==='monitor')remember(t.id)
    if(page==='pick'&&t.input==='text'){
      try{
        const draft=await readDraft(t.id,files,async f=>new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()))
        if(current===opening.current)setTool({tool:t,files:[],text:draft.text,options:{...options,...draft.options}})
      }catch(e){if(current===opening.current)notify(message(e))}
      return
    }
    setTool({tool:t,files:page==='pick'?files:[],text:'',options})
  }
  const go=(p:Page)=>{
    setTool(undefined);select('all');setPage(p);query('');put([]);expand('');setDrag(false);dragDepth.current=0
    content.current?.scrollTo(0,0)
  }
  const processFiles=(files:File[])=>{if(files.length){go('pick');put(files)}}
  const notify=(s:string)=>{
    show(s);clearTimeout(timer.current)
    if(!s)return
    timer.current=window.setTimeout(()=>show(''),3000)
  }
  const warning=status==='damaged'?'部分偏好无法读取，已保留旧记录。主动修改偏好后将保存当前设置。':
    status==='blocked'?'无法读取本机偏好。本次更改仅在当前会话有效，原记录未改动。':
    status==='failed'?'偏好保存失败，更改暂存于本次会话。请检查可用空间后重新选择主题以重试。':''
  useEffect(()=>{
    const action=pending.current
    pending.current='initial'
    // Visiting the app or recording recent tools must not replace unreadable data.
    if(action==='initial'&&status!=='new'||action==='recent'&&status!=='ready')return
    let next=status
    if(status!=='blocked'){
      try{localStorage.setItem(profileKey,JSON.stringify(prefs));next='ready'}catch{next='failed'}
    }
    if(next!==status)set(p=>({...p,status:next}))
    if(next==='ready')warned.current=false
    else if(action==='manual'){
      // Replace a success toast from the initiating control, at most one warning per outage.
      notify(warned.current?'':'偏好仅在本次会话生效，请查看设置')
      warned.current=true
    }
  },[prefs])
  const toggle=(t:MobileTool)=>{
    const favor=prefs.favorites.includes(t.id)
    edit({favorites:favor?prefs.favorites.filter(id=>id!==t.id):[t.id,...prefs.favorites]})
    notify(favor?'已取消收藏':'已收藏 '+t.name)
  }
  const back=()=>{
    if(draft){editFlow(undefined);return true}
    if(tool){
      setTool(undefined)
      update(items=>items.filter(j=>j.tool.id!=='system.clipboard'))
      requestAnimationFrame(()=>content.current?.scrollTo(0,savedScroll.current))
    }else if(q){query('');search.current?.blur()}
    else if(page==='catalog'&&category!=='all'){select('all');content.current?.scrollTo(0,0)}
    else if(page==='manage'||page==='licenses')go('options')
    else if(page!=='home')go('home')
    else return false
    return true
  }
  useEffect(()=>{
    const systemBack=()=>{
      const edit=document.activeElement
      if(edit instanceof HTMLTextAreaElement||edit instanceof HTMLInputElement&&['text','search','number','url','email','tel'].includes(edit.type)){
        edit.blur()
        return true
      }
      return back()
    }
    window.superSlimeBack=systemBack
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.repeat&&!e.isComposing&&e.keyCode!==229&&systemBack())e.preventDefault()}
    window.addEventListener('keydown',key)
    return()=>{delete window.superSlimeBack;window.removeEventListener('keydown',key)}
  })
  const changeJob=(job:Job)=>{
    update(list=>{
      const index=list.findIndex(j=>j.id===job.id)
      if(index===-1&&job.status!=='queued')return list
      const items=index<0?[job,...list]:list.map(j=>j.id===job.id?job:j)
      // Mobile file handles and results are session-only. Bound completed jobs.
      let bytes=0,count=0
      return items.filter(item=>{
        if(active(item))return true
        const used=item.files.reduce((n,f)=>n+f.size,0)+(item.result?.outputs??[]).reduce((n,f)=>n+f.blob.size,0)
        bytes+=used;count++
        return count<=8&&(bytes<96*1024**2||count===1)
      })
    })
  }
  const schedule=(input:Input)=>{
    if(jobs.filter(active).length>=6)throw Error('请等当前任务完成再添加')
    const id=crypto.randomUUID()
    const job:Job={...input,id,abort:new AbortController(),time:Date.now(),progress:0,status:'queued',message:'排队中'}
    enqueue(job,changeJob)
    if(!input.tool.flow)remember(input.tool.id)
    return id
  }
  const cancel=(j:Job)=>{j.abort.abort();changeJob({...j,status:'cancelled',message:'已取消'})}
  const filtered=useMemo(()=>{
    if(page==='pick'){
      const editors=editorTools(files,maxEditorBytes)
      const matchesFiles=(q.trim()?searchTools(q).filter(t=>!prefs.hidden.includes(t.id)):enabled).filter(t=>t.input==='text'?editors.includes(t.id):matches(t,files))
      return q.trim()?matchesFiles:rankFiles(matchesFiles,files.length,extension(files[0]?.name||''),prefs.favorites,editors)
    }
    if(q.trim())return searchTools(q).filter(t=>page==='manage'||!prefs.hidden.includes(t.id))
    if(page==='catalog'){
      if(category==='favorites'||category==='recent')return byIds(prefs[category],enabled)
      return category==='all'?enabled:groupTools(enabled,category)
    }
    return page==='manage'?tools:enabled
  },[page,category,enabled,q,files,prefs])
  const running=jobs.filter(active).length
  const home=page==='home'&&!q.trim()
  const shared=useShare({home:home&&!tool&&!draft,busy:running>0,receive:processFiles,manual:()=>picker.current?.click(),notify})
  const rows=(list:MobileTool[])=>list.length?<Rows list={list} open={open} starred={prefs.favorites} toggle={toggle}/>:<Empty>
    {q||page==='pick'?'没有匹配的工具':category==='favorites'?'暂无收藏':category==='recent'?'暂无记录':'暂无工具'}
  </Empty>
  const grouped=category!=='favorites'&&category!=='recent'
  const chip=(id:Filter,name:string)=>{
    const active=id===category||id==='all'&&grouped
    return <button key={id} aria-pressed={active} onClick={()=>{select(id===category?'all':id);content.current?.scrollTo(0,0)}}>{name}</button>
  }
  const launch=home&&!shared
  return <>
    {draft?<EditFlow initial={draft} tools={enabled} prefs={prefs} notify={notify} back={back} save={flow=>{
      edit({flows:[flow,...prefs.flows.filter(f=>f.id!==flow.id)]});editFlow(undefined);notify('工作流已保存')
    }}/>:tool?.tool.view==='monitor'?<Monitor title={tool.tool.name} favorite={prefs.favorites.includes(tool.tool.id)} toggle={()=>toggle(tool.tool)} back={back} notify={notify}/>:
    tool?<Workspace initial={tool} profile={prefs} settings={edit} jobs={jobs} favorite={()=>toggle(tool.tool)} back={back} schedule={schedule} cancel={cancel} notify={notify} processFiles={processFiles}/>:
    <div className={'frame'+(drag?' dropping':'')}
      onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect=home&&!shared?'copy':'none'}}
      onDragEnter={e=>{if(home&&!shared&&e.dataTransfer.types.includes('Files')){e.preventDefault();dragDepth.current++;setDrag(true)}}}
      onDragLeave={()=>{if(--dragDepth.current<=0){dragDepth.current=0;setDrag(false)}}}
      onDrop={e=>{e.preventDefault();dragDepth.current=0;setDrag(false);if(home&&!shared)processFiles(Array.from(e.dataTransfer.files))}}>
      {page==='home'?<header className="titlebar brandbar">
        <div className="brand">super-slime</div><span className="space"/>
        <button className="icon" aria-label="切换明暗" onClick={()=>edit({theme:dark?'light':'dark'})}>{dark?<Sun size={19}/>:<Moon size={19}/>}</button>
        <button className="icon" aria-label="设置" onClick={()=>go('options')}><Settings size={19}/></button>
      </header>:<header className="titlebar"><Back back={back}/><h1>{titles[page]}</h1><span className="space"/>
        {page==='flows'&&<>
          <input type="file" accept=".json,application/json" aria-label="选择工作流 JSON" ref={workflowPicker} hidden onChange={async e=>{
            const file=e.currentTarget.files?.[0]
            e.currentTarget.value=''
            if(!file)return
            try{editFlow(await readWorkflow(file,enabled,'android',prefs.flows));notify('')}catch(e){notify(message(e))}
          }}/>
          <button className="link" aria-label="导入工作流" onClick={()=>workflowPicker.current?.click()}>导入</button>
          <button className="link" aria-label="新建工作流" onClick={()=>editFlow(newFlow())}>新建</button>
        </>}
        {page==='tasks'&&<button className="link" disabled={!jobs.some(j=>!active(j))} onClick={()=>update(list=>list.filter(active))}>清空已结束</button>}
        {page==='pick'&&<button className="link" onClick={()=>picker.current?.click()}>重选</button>}
      </header>}
      <main ref={content} className={'content'+(launch?' landing':'')}>
        {launch&&<button type="button" className="hero" onClick={()=>picker.current?.click()} aria-label="选择文件" title="选择文件">
          <img src={logo} alt="super-slime" draggable={false}/>
        </button>}
        {['home','catalog','pick','manage'].includes(page)&&<label className="search"><Search size={18} strokeWidth={1.8}/>
          <input aria-label="搜索工具" type="search" ref={search} autoComplete="off" value={q} spellCheck={false}
            onChange={e=>{query(e.target.value);content.current?.scrollTo(0,0)}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.nativeEvent.isComposing&&e.keyCode!==229&&q.trim()&&page!=='manage'&&filtered.length){e.preventDefault();open(filtered[0])}}}/>
          {q&&<button aria-label="清空搜索" onClick={()=>{query('');search.current?.blur()}}><X size={16}/></button>}
        </label>}
        <input type="file" aria-label="选择待处理文件" hidden multiple ref={picker} onChange={e=>{processFiles(Array.from(e.currentTarget.files??[]));e.currentTarget.value=''}}/>
        {page==='manage'?<section className="panel pref">{filtered.map(t=><label className="pref-row" key={t.id}>{t.name}<input type="checkbox" checked={!prefs.hidden.includes(t.id)} onChange={e=>edit({hidden:e.target.checked?prefs.hidden.filter(i=>i!==t.id):[...prefs.hidden,t.id]})}/></label>)}</section>:
        page==='pick'?<>
          <div className="line file-summary"><b>{files[0]?.name}</b><small>{files.length>1?files.length+' 项 · ':''}{size(files.reduce((sum,f)=>sum+f.size,0))}</small></div>
          {rows(filtered)}
          {!!q.trim()&&!filtered.length&&<button className="link full" onClick={()=>{setPage('home');put([])}}>搜索全部工具</button>}
        </>:q.trim()?rows(filtered):
        home?shared:page==='catalog'?<>
          <div className="chips">
            <div className="scope" role="group" aria-label="工具列表">{chip('all','全部')}{chip('favorites','收藏')}{chip('recent','最近')}</div>
            {grouped&&<div className="groups" role="group" aria-label="按类别筛选">{sections.map(s=>chip(s.id,s.name))}</div>}
          </div>
          {category==='all'&&sections.length?sections.map(s=><section key={s.id} className="tool-section"><h2>{s.name}</h2>{rows(s.tools)}</section>):rows(filtered)}
        </>:page==='flows'?<Flows prefs={prefs} tools={enabled} edit={editFlow} start={open} update={flows=>edit({flows})} notify={notify}/>:
        page==='tasks'?<>
          {!!jobs.length&&<p className="hint detail">关闭应用前请另存结果。</p>}
          {!jobs.length?<Empty>暂无任务</Empty>:
            jobs.map(j=><article className="panel task" key={j.id}>
              <button className="task-head" onClick={()=>expand(expanded===j.id?'':j.id)}><Glyph tool={j.tool}/><span><b>{j.tool.name}</b><small>{j.message} · {new Date(j.time).toLocaleTimeString('zh-CN')}</small></span><ChevronDown size={16}/></button>
              {active(j)?<JobProgress job={j} cancel={()=>cancel(j)}/>:expanded===j.id&&<>
                {j.error&&<p className="error">{j.error}</p>}
                {j.result&&<Results result={j.result} tool={j.tool} notify={notify} continueWith={processFiles}/>}
                {!prefs.hidden.includes(j.tool.id)&&!j.tool.flow?.steps.some(step=>prefs.hidden.includes(step.id))&&j.tool.id!=='system.clipboard'&&j.tool.id!=='science.doi'&&<button className="link" onClick={()=>expand(schedule({tool:j.tool,files:j.files,text:j.text,options:j.options}))}>重新执行</button>}
              </>}
            </article>)}
        </>:page==='options'?<>
          {warning&&<p className="hint detail" role="status">{warning}</p>}
          <SettingsView prefs={prefs} edit={edit} go={go} notify={notify}/>
        </>:
        page==='licenses'?<pre className="notices selectable">{document.getElementById('notices')?.textContent}</pre>:rows(filtered)}
      </main>
      {tabs.some(([id])=>id===page)&&<nav className="dock">{tabs.map(([id,title,Icon])=><button aria-current={page===id?'page':undefined} key={id} onClick={()=>go(id)}><span><Icon size={21} strokeWidth={page===id?2:1.75}/>{id==='tasks'&&!!running&&<i>{running}</i>}</span>{title}</button>)}</nav>}
    </div>}
    {toast&&<button className="toast" role="status" onClick={()=>show('')}>{toast}</button>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
