import {readDraft,type TextDraft} from '../shared/text-drop.js'
import type {TextMemory} from '../shared/draft-recovery.js'
import {searchOptions} from '../shared/search.js'
import {acceptsFiles,frequent} from '../shared/catalog.js'
import {Finder} from './finder.js'
import {Modal} from './modal.js'
import React, { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {AlertCircle,Check,ChevronRight,FileUp,FolderOpen,LoaderCircle,Minus,Moon,Search,Square,Sun,X,Copy} from 'lucide-react'
import { call, on, windowAction, choose, describe, message, type FileInfo } from './bridge.js'
import { Home, nav, orderedTools, useSearch, type Nav, type Page } from './catalog.js'
import { Workspace, type Box, type WorkspaceDraft } from './workspace.js'
import {addFiles,chooseInputs} from './selection.js'
import { TasksPage, EnginePage, SettingsPage } from './management.js'
import { WorkflowPage } from './workflows.js'
import {useWorkflowEditor} from '../shared/workflow-editor.js'
import { active, type Boot, type Settings, type Job, type Workflow, type Task, type Engine } from '../shared/types.js'
import type { Tool } from '../shared/plugin.js'
import type {FeatureState} from '../shared/modules.js'
import './style.css'

const root=createRoot(document.getElementById('root')!)
function Loading({error}:{error?:string}){
  return <div className="loading"><img src="./logo.svg" alt=""/><h2>super-slime</h2>{error?<p>{error}</p>:<LoaderCircle size={21} className="spin"/>}</div>
}
function dragWindow(e:MouseEvent) {
  if(e.button!==0||(e.target as HTMLElement).closest('button, input, label, select, a, textarea, .search'))return
  if(e.detail>=2)void windowAction('max')
  else void windowAction('drag')
}
interface NativeState {maximized:boolean;files:string[];version:string;menu:boolean}
function useDark(theme:Settings['theme']) {
  const [dark,setDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)')
    const listener=()=>setDark(media.matches)
    media.addEventListener('change',listener)
    listener()
    return ()=>media.removeEventListener('change',listener)
  },[])
  const value=theme==='dark'||(theme==='system'&&dark)
  useEffect(()=>{document.documentElement.dataset.theme=value?'dark':'light'},[value])
  return value
}

function App({boot,native}:{boot:Boot;native:NativeState}){
  const [prefs,setPrefs]=useState(boot.settings)
  const refPrefs=useRef(prefs)
  const [page,setPage]=useState<Page>('home')
  const [tool,setTool]=useState<Tool>()
  const [flow,setFlow]=useState<Workflow>()
  const flowEditor=useWorkflowEditor()
  const [query,setQuery]=useState('')
  const [focused,setFocused]=useState(false)
  const [selected,setSelected]=useState(0)
  const [suggestions,setSuggestions]=useState<FileInfo[]>([])
  const [incoming,setIncoming]=useState<string[]>([])
  const [input,setInput]=useState<FileInfo[]>([])
  const fileTool=tool&&['paths','folder','files'].includes(tool.input)
  const [draft,setDraft]=useState<WorkspaceDraft>()
  const memory=useRef<TextMemory>(null)
  const opening=useRef(0)
  useEffect(()=>()=>{opening.current++},[page,suggestions,query,tool,input])
  const [tasks,setTasks]=useState(boot.tasks)
  const [runtime,setRuntime]=useState(boot.runtime)
  const [engines,setEngines]=useState(boot.engines)
  const [features,setFeatures]=useState(boot.features)
  const [installation,setInstallation]=useState<{id:string;label:string;progress:number}>()
  const [maximized,setMaximized]=useState(native.maximized)
  const [drag,setDrag]=useState(false)
  const [askExit,setAskExit]=useState(false)
  const [toast,setToast]=useState<{text:string;bad:boolean}>()
  const scrollMarker=useRef(0)
  const [toolKey,setToolKey]=useState(0)
  const search=useRef<HTMLInputElement>(null)
  const main=useRef<HTMLElement>(null)
  const timer=useRef<number>(0)
  const dragDepth=useRef(0)
  const dark=useDark(prefs.theme)
  useEffect(()=>{document.documentElement.dataset.scene=prefs.scene},[prefs.scene])
  const available=useMemo(()=>boot.tools.filter(t=>!prefs.disabled.includes(t.id)),[prefs.disabled,boot.tools])
  const matches=useSearch(available,query)
  const results=useMemo(()=>orderedTools(page,available,prefs,query,matches,suggestions),[page,available,prefs,query,matches,suggestions])
  const common=useMemo(()=>frequent(available,prefs),[available,prefs])
  const launcher=page==='home'&&!tool&&!suggestions.length
  const shortcuts=launcher&&focused&&!query.trim()
  const cards=shortcuts?common:results
  const running=tasks.filter(active).length
  const isList=!!query.trim()||!!suggestions.length
  const showSpecial=['workflows','tasks','engines','settings'].includes(page)&&!isList
  const notify=(text:string,bad=false)=>{
    clearTimeout(timer.current)
    if(!text){setToast(undefined);return}
    setToast({text,bad})
    timer.current=window.setTimeout(()=>setToast(undefined),bad?5600:2850)
  }
  const settingsChange=(p:Partial<Settings>)=>{
    refPrefs.current={...refPrefs.current,...p}
    setPrefs(refPrefs.current)
    void call<Settings>('settings',p).then(async saved=>{
      if(p.repository!==undefined)setFeatures(await call<FeatureState>('features'))
    }).catch(e=>notify(message(e),true))
  }
  const favorite=(t:Tool)=>{
    const ids=refPrefs.current.favorites
    const exists=ids.includes(t.id)
    settingsChange({favorites:exists?ids.filter(x=>x!==t.id):[t.id,...ids]})
    notify(exists?'已取消收藏':'已收藏')
  }
  const remember=(id:string)=>settingsChange({recent:[id,...refPrefs.current.recent.filter(x=>x!==id)].slice(0,24)})
  const navigate=(to:Page)=>{
    flowEditor.pause()
    setFocused(false)
    setDraft(undefined)
    setToast(undefined)
    setTool(undefined);setFlow(undefined);setQuery('');setSelected(0);setSuggestions([]);setPage(to);setInput([])
    main.current?.scrollTo(0,0)
  }
  const open=async(t:Tool,workflow?:Workflow,term=query)=>{
    const current=++opening.current
    setToast(undefined)
    let initial:TextDraft|undefined
    if(!tool&&!workflow&&t.input==='text'&&suggestions.length){
      try{initial=await readDraft(t.id,suggestions,f=>call<string>('readText',{path:f.path}))}
      catch(e){if(current===opening.current)notify(message(e),true);return}
      if(current!==opening.current)return
    }
    flowEditor.pause()
    setDraft(workflow?undefined:{text:initial?.text??'',options:searchOptions(t,term,initial?.options)})
    if(!tool&&cards.includes(t))setSelected(cards.indexOf(t))
    setFocused(false)
    scrollMarker.current=main.current?.querySelector('.matches')?.scrollTop??main.current?.scrollTop??0
    setTool(t);setFlow(workflow);setToolKey(k=>k+1);setInput(initial?[]:suggestions)
    search.current?.blur()
    main.current?.scrollTo(0,0)
  }
  const editInput=async(task:Task)=>{
    const current=++opening.current
    try{
      const job=await call<Job>('retryInput',{id:task.id})
      const files=job.files.length?await call<FileInfo[]>('describe',{files:job.files,includeMissing:true}):[]
      if(current!==opening.current)return
      const first=available.find(t=>t.id===job.steps[0].id)
      if(!first||job.steps.some(s=>refPrefs.current.disabled.includes(s.id)))throw Error('该工具已停用，请先启用')
      scrollMarker.current=main.current?.scrollTop??0
      setTool(first);setToolKey(k=>k+1);setInput(files)
      setDraft({text:job.text,options:job.steps[0].options,folder:job.folder,previousError:task.error})
      setFlow(job.steps.length>1?{id:task.id,name:task.name,steps:job.steps}:undefined)
      main.current?.scrollTo(0,0)
      if(files.some(f=>f.missing))requestAnimationFrame(()=>{
        main.current?.querySelector('.missing-file')?.scrollIntoView({block:'nearest'})
      })
    }catch(e){if(current===opening.current)notify(message(e),true)}
  }
  const locateFile=async(index:number)=>{
    if(!tool||!input[index]?.missing)return
    const current=opening.current
    try{
      const [path]=await choose(tool.extensions,false,tool.input==='folder')
      if(!path||current!==opening.current)return
      if(input.some((f,i)=>i!==index&&f.path===path))return notify('文件已在列表中')
      const [found]=await describe([path])
      if(current===opening.current&&found)setInput(input.map((f,i)=>i===index?found:f))
    }catch(e){notify(message(e),true)}
  }
  const switchTo=(next:Tool,term:string)=>{
    if(next.id===tool?.id&&!flow)return
    const keep=fileTool&&!input.some(f=>f.missing)&&acceptsFiles(next,input)?input:[]
    open(next,undefined,term)
    setQuery(term)
    setSuggestions(keep)
    setInput(keep)
    setSelected(0)
  }
  const back=()=>{
    setToast(undefined)
    if(tool){
      const changed=fileTool&&suggestions.length>0&&input!==suggestions
      if(changed){setSuggestions(input);setSelected(0)}
      // Mount the shortcut list before restoring its scroll position. Running
      // a tool can also change its position in the recent list.
      if(!isList&&page==='home'){
        setFocused(true)
        setSelected(Math.max(0,common.indexOf(tool)))
      }
      setTool(undefined);setDraft(undefined);setInput([]);setFlow(undefined)
      requestAnimationFrame(()=>{
        const area=main.current?.querySelector('.matches')??main.current
        area?.scrollTo(0,changed?0:scrollMarker.current)
        if(!changed)area?.querySelector('.tool-card.selected')?.scrollIntoView({block:'nearest'})
        if(isList||page==='home')search.current?.focus({preventScroll:true})
        else document.getElementById('result-'+tool.id)?.querySelector('button')?.focus({preventScroll:true})
      })
    }
    else if(flowEditor.replacement)flowEditor.confirm(undefined)
    else if(flowEditor.draft){flowEditor.pause();main.current?.scrollTo(0,0)}
    else if(query||shortcuts){setQuery('');setSelected(0);setFocused(false);search.current?.blur()}
    else if(page==='engines')navigate('settings')
    else if(page!=='home'&&page!=='all'&&!showSpecial)navigate('all')
    else navigate('home')
  }
  const submit=async(job:Job)=>{
    const id=await call<string>('submit',job)
    remember(job.steps[0].id)
    return id
  }
  const handlePaths=async(paths:string[],replace=false)=>{
    if(!paths.length)return
    const view=opening.current
    const files=await describe(paths)
    if(view!==opening.current)return receive(paths)
    if(tool&&fileTool&&!replace){
      if(document.querySelector('.work-fields[inert]'))return notify('任务正在处理，完成后可更换文件')
      const next=addFiles(tool.maxFiles===1||tool.input==='folder'?[]:input,files)
      if(next===input)return notify('文件已在列表中')
      setInput(next)
    } else {
      const next=addFiles(replace?[]:suggestions,files)
      if(next===suggestions)return notify('文件已在列表中')
      if(tool||page!=='home'||replace)setQuery('')
      flowEditor.pause()
      setTool(undefined);setInput([]);setDraft(undefined);setFlow(undefined);setPage('home');setSuggestions(next);setSelected(0)
      requestAnimationFrame(()=>search.current?.focus({preventScroll:true}))
      main.current?.scrollTo(0,0)
    }
  }
  const receive=(paths:string[])=>{
    if(paths.length)setIncoming(current=>[...new Set([...current,...paths])].slice(0,5000))
  }
  const showMatches=()=>{
    const batch=incoming
    setIncoming([])
    void handlePaths(batch,true).catch(e=>notify(message(e),true))
  }
  // Explorer can start a process per selected item. Group the arrivals on an
  // empty home page. Preserve any draft in an existing tool until the user acts.
  const autoOpen=!tool&&page==='home'&&!query&&!suggestions.length&&!askExit
  useEffect(()=>{
    if(!incoming.length||!autoOpen)return
    const id=window.setTimeout(showMatches,240)
    return()=>window.clearTimeout(id)
  },[incoming,autoOpen])
  // A file brought in from outside the current form must never erase a
  // draft. The banner lets the user switch to matching when they are ready.
  const acceptPaths=async(selection:Promise<string[]>,replace=false)=>{
    const view=opening.current
    const paths=await selection
    if(view!==opening.current||(tool?!fileTool:page==='workflows'))return receive(paths)
    return handlePaths(paths,replace)
  }
  const pick=async(replace=false,folder?:boolean)=>{
    if(fileTool&&document.querySelector('.work-fields[inert]'))return notify('任务正在处理，完成后可更换文件')
    try{await acceptPaths(tool&&fileTool?chooseInputs(tool,folder):choose(),replace)}
    catch(e){notify(message(e),true)}
  }
  const refresh=async(probe=false)=>setEngines(await call<Engine[]>('engines',{probe}))
  useEffect(()=>{
    if(boot.settingsUnreadable)notify('设置文件无法读取。保存新设置时会在原目录保留旧文件的副本。',true)
    const stop=on<Task>('task',task=>setTasks(list=>[task,...list.filter(t=>t.id!==task.id)].sort((a,b)=>b.created-a.created).slice(0,100)))
    const stopMax=on<boolean>('window',setMaximized)
    const stopRuntime=on<string>('runtime',setRuntime)
    const stopModules=on<FeatureState>('features',setFeatures)
    const stopEngines=on<Engine[]>('engineState',setEngines)
    const stopInstall=on<{id:string;label:string;progress:number}>('installation',setInstallation)
    const stopSearch=on('search',()=>{search.current?.focus();search.current?.select()})
    const onError=(e:PromiseRejectionEvent)=>{e.preventDefault();notify(message(e.reason),true)}
    window.addEventListener('unhandledrejection',onError)
    const stopFiles=on<string[]>('openFiles',receive)
    receive(native.files)
    void call<string[]>('native.listen').then(receive).catch(e=>notify(message(e),true))
    if(prefs.zoom!==1) void call('native.zoom',{value:prefs.zoom})
    if(prefs.tray)void call('native.tray',{on:true})
    if(prefs.hotkey)void call('native.hotkey',{on:true}).catch(e=>notify(message(e)+'，本次未启用。下次启动会重新尝试。',true))
    return()=>{stop();stopFiles();stopMax();stopSearch();stopInstall();stopModules();stopEngines();stopRuntime();window.removeEventListener('unhandledrejection',onError)}
  },[])
  useEffect(()=>on('quit',()=>{
    if(running||installation)setAskExit(true)
    else void windowAction('exit')
  }),[running,installation])
  useEffect(()=>{
    function keydown(e:KeyboardEvent){
      if(e.isComposing||e.keyCode===229)return
      if(document.querySelector('dialog[open]'))return
      if(e.repeat&&(e.key==='Escape'||e.altKey&&e.key==='ArrowLeft'||e.ctrlKey&&e.key.toLowerCase()==='o'||e.key==='Enter'&&e.target===search.current)){
        e.preventDefault()
        return
      }
      if(e.key==='Escape'){
        if(e.target!==search.current&&(e.target instanceof HTMLTextAreaElement||e.target instanceof HTMLInputElement&&['text','search','number','url','email','tel'].includes(e.target.type))){
          e.target.blur()
          return
        }
        back()
      }
      if(e.ctrlKey&&(e.key.toLowerCase()==='k'||e.key.toLowerCase()==='f')){
        e.preventDefault();search.current?.focus();search.current?.select()
      }
      if(e.ctrlKey&&e.key.toLowerCase()==='o'){
        e.preventDefault();void pick()
      }
      if(e.altKey&&e.key==='ArrowLeft'){e.preventDefault();back()}
      if(e.target===search.current&&(isList||shortcuts)&&!tool) {
        if(e.key==='Enter'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&cards[selected]){e.preventDefault();open(cards[selected])}
        const dirs:Record<string,number>={ArrowDown:1,ArrowUp:-1}
        const d=dirs[e.key]
        if(d&&cards.length){
          e.preventDefault()
          const next=(selected+d+cards.length)%cards.length
          setSelected(next)
          requestAnimationFrame(()=>document.querySelector('.tool-card.selected')?.scrollIntoView({block:'nearest'}))
        }
      }
    }
    window.addEventListener('keydown',keydown)
    return()=>window.removeEventListener('keydown',keydown)
  })
  function navBtn(key:Nav) {
    const [name,Icon]=nav[key]
    const count=key==='tasks'?running:key==='settings'&&installation?1:0
    const section=flow?'workflows':tool?'all':page==='engines'?'settings':page in nav?page:'all'
    const current=section===key
    return <button type="button" className={'nav-btn'+(current?' active':'')} key={key} title={name} aria-label={name} aria-current={current?'page':undefined} onClick={()=>navigate(key)}>
      <Icon size={21} strokeWidth={current?2:1.75}/><span>{name}</span>{!!count&&<small>{count}</small>}
    </button>
  }
  const box:Box={...boot,runtime,settings:prefs,engines,tasks,features,setFeatures,setEngines,installation,open,navigate,notify,settingsChange,submit,back,favorite,pickFiles:folder=>pick(false,folder),locateFile,continueWith:files=>handlePaths(files,true)}
  return <div className={'shell'+(drag?' dragging':'')}
    onDragEnter={e=>{e.preventDefault();if(e.dataTransfer.types.includes('Files')){dragDepth.current++;setDrag(true)}}}
    onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'}}
    onDragLeave={e=>{e.preventDefault();if(--dragDepth.current<=0){dragDepth.current=0;setDrag(false)}}}
    onDrop={async e=>{
      e.preventDefault();dragDepth.current=0;setDrag(false)
      if(document.querySelector('.work-fields[inert]')){
        notify('任务正在处理，完成后可更换文件。也可以从首页开始新任务。')
        return
      }
      const files=Array.from(e.dataTransfer.files)
      try{if(files.length)await acceptPaths(call('native.dropped',{},files))}
      catch(e){notify(message(e).includes('postMessageWithAdditionalObjects')?'请从本地文件夹拖入文件，或使用「选择文件」':message(e),true)}
    }}>
    <aside className="sidebar" onMouseDown={dragWindow}>
      <nav aria-label="主导航" className="nav-top">{(['home','all','workflows','tasks'] as Nav[]).map(navBtn)}</nav>
      <nav className="nav-bottom">{navBtn('settings')}</nav>
    </aside>
    <div className={'stage'+(launcher?' launcher':'')} onBlur={e=>{
      if(!(e.relatedTarget instanceof Element&&e.relatedTarget.closest('.search,.matches,.hero'))){
        setFocused(false)
        if(shortcuts)setSelected(0)
      }
    }}>
      <div className="topbar" onMouseDown={dragWindow}>
        <div className="brand">super-slime</div>
        {tool||showSpecial?<Finder field={search} tools={available} picks={common} choose={switchTo}/>:<div className="search" onClick={e=>{if(e.target===e.currentTarget)search.current?.focus()}}>
          <Search size={18} strokeWidth={1.8}/><input ref={search} aria-label="全局搜索" aria-keyshortcuts="Control+K Control+F" autoComplete="off" spellCheck={false} value={query}
            title="搜索工具 (Ctrl + K)" onFocus={()=>setFocused(true)}
            placeholder={suggestions.length?'筛选匹配的工具':focused?'搜索工具名、拼音或扩展名':undefined}
            aria-controls={isList||shortcuts?'catalog':undefined}
            onChange={e=>{setQuery(e.target.value);setSelected(0);main.current?.scrollTo(0,0);main.current?.querySelector('.matches')?.scrollTo(0,0)}}/>
          {query&&<button className="icon-btn" title="清除搜索" onClick={()=>{setQuery('');setSelected(0);search.current?.focus()}}><X size={15}/></button>}
          {launcher&&<button type="button" className="open-files" title="选择或拖入文件 (Ctrl + O)" aria-label="选择本地文件" onClick={()=>pick()}><FolderOpen size={20} strokeWidth={1.8}/></button>}
        </div>}
        <div className="grow"/>
        <button className="icon-btn theme-btn" title={dark?'切换浅色模式':'切换深色模式'} onClick={()=>settingsChange({theme:dark?'light':'dark'})}>{dark?<Sun size={18}/>:<Moon size={18}/>}</button>
        <span className="divider"/>
        <div className="window-buttons">
          <button title="最小化" onClick={()=>windowAction('min')}><Minus size={16}/></button>
          <button title={maximized?'还原':'最大化'} onClick={()=>windowAction('max')}>{maximized?<Copy size={14}/>:<Square size={13}/>}</button>
          <button className="close" title="关闭" onClick={()=>windowAction('close')}><X size={17}/></button>
        </div>
      </div>
      {!!incoming.length&&!autoOpen&&<div className="incoming" role="status">
        <FileUp size={16}/><span>打开了 {incoming.length} 项</span>
        <button className="small-link" onClick={showMatches}>查看<ChevronRight size={14}/></button>
        <button className="icon-btn" title="忽略此次打开" onClick={()=>setIncoming([])}><X size={15}/></button>
      </div>}
      <main ref={main}>
        {tool?<Workspace key={toolKey} draft={draft} memory={memory} box={box} tool={tool} flow={flow} files={input} setFiles={setInput}/>:
          !showSpecial?<Home tools={available} page={page} active={cards} query={query} selected={selected} files={suggestions} prefs={prefs} settings={settingsChange} navigate={navigate} open={open} favorite={favorite} choose={pick} updateFiles={files=>{setSuggestions(files);setSelected(0)}}/>:
          page==='tasks'?<TasksPage box={box} refresh={setTasks} editInput={editInput}/>:
          page==='engines'?<EnginePage box={box} refresh={refresh} setEngines={setEngines} installation={installation} setInstallation={setInstallation}/>:
          page==='workflows'?<WorkflowPage editor={flowEditor} box={box} run={w=>open(boot.tools.find(t=>t.id===w.steps[0].id)!,w)}/>:
          <SettingsPage box={box} native={native}/>}
      </main>
    </div>
    {drag&&<div className="drag-overlay" role="status"><div><FileUp size={22}/>{fileTool||!tool&&suggestions.length?'松开添加文件':'松开匹配工具'}</div></div>}
    {askExit&&<Modal label="确认退出" close={()=>setAskExit(false)}><h2>还有 {running+(installation?1:0)} 个任务未完成</h2><p>退出会停止当前任务，已完成的结果将保留。</p><div className="button-row"><button className="btn" onClick={()=>setAskExit(false)}>继续运行</button><button className="btn danger" onClick={()=>windowAction('exit')}>停止并退出</button></div></Modal>}
    {toast&&<div className={'toast'+(toast.bad?' bad':'')} role="status">{toast.bad?<AlertCircle size={17}/>:<Check size={17}/>}<span>{toast.text}</span><button title="关闭提示" onClick={()=>setToast(undefined)}><X size={14}/></button></div>}
    {!maximized&&['w','e','n','nw','ne','s','sw','se'].map((dir,i)=><div key={dir} className={'edge edge-'+dir} onMouseDown={e=>{if(e.button===0)void windowAction('resize',10+i)}}/>)}
  </div>
}
root.render(<Loading/>)
Promise.all([call<Boot>('boot'),call<NativeState>('native.ready')]).then(([boot,native])=>root.render(<App boot={boot} native={native}/>)).catch(e=>root.render(<Loading error={message(e)}/>))
