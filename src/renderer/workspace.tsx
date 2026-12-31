import {TextInput,TextResult,ComparedText} from '../shared/paged-text.js'
import {DraftRecovery,type TextMemory} from '../shared/draft-recovery.js'
import { useState, useEffect, useLayoutEffect, useDeferredValue, useMemo, useRef, lazy, Suspense, type RefObject } from 'react'
import { ArrowRight, AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, Clipboard, Copy, Download, FileCheck, FolderOpen, LoaderCircle, Play, RefreshCw, RotateCcw, Save, Square, Trash2, Upload, X, XCircle } from 'lucide-react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import type { Options,Result,Tool } from '../shared/plugin.js'
import { active, type Boot, type Job, type Settings, type Task, type Workflow,type Engine } from '../shared/types.js'
import type {FeatureState} from '../shared/modules.js'
import { defaults } from '../shared/fields.js'
import type {TextDraft} from '../shared/text-drop.js'
import { optionDefaults } from '../shared/preferences.js'
import { dependencies as needed, nextInputs, preparationOptions, phaseEnd } from '../shared/dependencies.js'
import { bytes, call, on, choose, copy, fileName, message, openFolder, type FileInfo } from './bridge.js'
import { Fields, FilePicker, OutputFolder } from './forms.js'
import {useHeaders} from './selection.js'
import { Emblem, StarButton, State, type Page } from './catalog.js'
import { ClipboardView, MonitorView } from './live.js'
const Chart=lazy(()=>import('./chart.js'))
const Formula=lazy(()=>import('./desktop-formula.js'))
interface Preparation {id:string;label:string;progress:number;request?:string;received?:number;total?:number}
export interface Box extends Boot {
  setFeatures:(state:FeatureState)=>void
  setEngines:(list:Engine[])=>void
  installation?:Preparation
  navigate:(page:Page)=>void
  settingsChange:(p:Partial<Settings>)=>void
  notify:(s:string,bad?:boolean)=>void
  submit:(job:Job)=>Promise<string>
  favorite:(t:Tool)=>void
  open:(t:Tool)=>void
  pickFiles:(folder:boolean)=>void
  locateFile:(index:number)=>void
  continueWith:(files:string[])=>Promise<void>
  back:()=>void
}
export function RichText({markdown,html}:{markdown?:string;html?:string}) {
  const body=useMemo(()=>{
    if((markdown??html??'').length>200000)return '<p>预览限制为 20 万字符，仍可复制或保存完整内容。</p>'
    let parsed=''
    try {parsed=markdown?marked.parse(markdown,{async:false,gfm:true}):html??''}
    catch {return '<p>无法渲染内容，请检查嵌套格式。</p>'}
    return DOMPurify.sanitize(parsed,{USE_PROFILES:{html:true},FORBID_TAGS:['style','script','object','iframe','form','video','audio','source','img','input','button','select','textarea','link','meta','base'],FORBID_ATTR:['style','src','srcset','href','target','action','id','name','class']})
  },[markdown,html])
  return <div className="markdown" dangerouslySetInnerHTML={{__html:body}}/>
}
function quoteCsv(input:unknown) {
  const text=String(input??'')
  return '"'+(typeof input==='string'&&/^[=+\-@\t\r]/.test(text)?"'":'')+text.replaceAll('"','""')+'"'
}
function tableText(t:NonNullable<Result['table']>,csv=false) {
  return [t.columns,...t.rows].map(row=>row.map(v=>csv?quoteCsv(v):String(v??'')).join(csv?',':'\t')).join('\r\n')
}
type ChooseWindow=(target:string,app:string)=>void
export function Results({result:r,notify,folder,tool,continueWith,pickWindow}:{result:Result;notify:Box['notify'];folder?:string;tool?:Tool;continueWith?:Box['continueWith'];pickWindow?:ChooseWindow}) {
  const [limit,setLimit]=useState(200)
  const [filter,setFilter]=useState('')
  const deferred=useDeferredValue(filter)
  const table=useMemo(()=>r.table??(r.chart?{
    columns:[tool?.id==='science.plot'?'x':'类别',...r.chart.series.map(s=>s.name)],
    rows:r.chart.labels.map((label,index)=>[label,...r.chart!.series.map(s=>s.values[index])])
  }:undefined),[r.table,r.chart,tool])
  const content=useMemo(()=>r.text??r.markdown??(table?tableText(table):r.diff?r.diff.map(x=>(x.kind==='add'?'+ ':x.kind==='remove'?'- ':'  ')+x.value).join(''):r.files?.join('\n')),[r,table])
  const isTable=!!table&&!r.text
  const rows=useMemo(()=>deferred?r.table?.rows.filter(row=>row.some(v=>String(v??'').toLocaleLowerCase().includes(deferred.toLocaleLowerCase()))):r.table?.rows,[deferred,r.table])
  const copyResult=async()=>{if(!content)return;await copy(content);notify('已复制到剪贴板')}
  const save=async()=>{
    const [target]=await choose([],false,true)
    if(!target)return
    const bib=content?.trimStart().startsWith('@')?'bib':content?.trimStart().startsWith('[')?'json':'txt'
    const ext=isTable?'csv':r.markdown?'md':r.latex?'tex':tool?.id==='science.bibtex'?bib:tool?.id==='dev.json'?'json':tool?.id==='dev.sql'?'sql':'txt'
    const path=await call<string>('exportText',{folder:target,ext,text:isTable?tableText(table!,true):content})
    notify('已保存 '+fileName(path))
  }
  return <div className="result-body">
    {(r.summary||content)&&<div className="result-top">{!!r.files?.length&&<CheckCircle2 className="success-icon" size={17}/>}<span className="result-summary" title={r.summary}>{r.summary||'处理结果'}</span><div className="grow"/>{content&&<>
      <button className="icon-btn" title="复制结果" onClick={copyResult}><Copy size={16}/></button>
      {!r.files?.length&&<button className="icon-btn" title="另存副本" onClick={save}><Download size={16}/></button>}
    </>}</div>}
    {r.image&&/^data:image\/(png|jpeg|webp|gif);base64,/.test(r.image)&&<figure className="preview-image"><img alt="处理结果预览" src={r.image}/>{r.previewSize&&<figcaption>{(r.files?.length??0)>1?'首张预览 · ':''}{r.previewSize.width.toLocaleString()} × {r.previewSize.height.toLocaleString()}</figcaption>}</figure>}
    {tool?.id==='dev.color'&&r.text&&<div className="swatch" style={{background:r.text.split('\n')[0]}}/>}
    {(r.markdown||r.html)&&<RichText markdown={r.markdown} html={r.html}/>}
    <Suspense fallback={<LoaderCircle className="spin" size={19}/>}>
      {r.chart&&<Chart chart={r.chart} notify={notify}/>}
      {r.latex&&<Formula markup={r.formulaMarkup}/>}
    </Suspense>
    {r.diff&&<ComparedText className="diff-output" diff={r.diff}/>}
    {r.table&&rows&&<>{r.table.rows.length>12&&<input className="filter-rows" placeholder="筛选表格内容" value={filter} onChange={e=>setFilter(e.target.value)}/>}<div className="table-wrap"><table><thead><tr>{r.table.columns.map((c,i)=><th key={i}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(0,limit).map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{j===0&&pickWindow&&tool?.id==='system.windows'?
        <button type="button" className="window-choice" title="填入目标窗口编号" aria-label={'选择窗口 '+row[1]+' '+v} onClick={()=>pickWindow(String(v),String(row[1]))}>
          <span>{String(v)}</span><ArrowRight size={13}/>
        </button>:String(v??'')}</td>)}</tr>)}</tbody>
      </table></div>{rows.length>limit&&<button className="small-link load-more" onClick={()=>setLimit(limit+200)}>已显示 {limit} / {rows.length} 行 · 加载更多</button>}</>}
    {r.text!==undefined&&!r.markdown&&!r.html&&<TextResult className="result-text" text={r.text}/>}
    {!!r.files?.length&&<div className="output-files">
      <div className="output-actions">{folder&&<button className="btn" onClick={()=>openFolder(folder)}><FolderOpen size={16}/>打开输出目录</button>}
        {continueWith&&r.files.length<=5000&&<button className="btn" onClick={()=>void continueWith(r.files!).catch(e=>notify(message(e),true))}>继续处理<ArrowRight size={15}/></button>}</div>
      {r.files.slice(0,100).map((file,i)=><div className="output-item" key={i} title={file}><FileCheck size={16}/><span>{fileName(file)}</span>{r.fileSizes?.[i]!=null&&<small>{bytes(r.fileSizes[i]!)}</small>}</div>)}
      {r.files.length>100&&<small>其余 {r.files.length-100} 项可在输出目录中查看</small>}
    </div>}
  </div>
}
export function TaskResult({task,notify,tool,continueWith,pickWindow}:{task:Task;notify:Box['notify'];tool?:Tool;continueWith?:Box['continueWith'];pickWindow?:ChooseWindow}) {
  const [result,setResult]=useState<Result|null>()
  const [failure,setFailure]=useState('')
  const [attempt,retry]=useState(0)
  useEffect(()=>{
    let alive=true
    setResult(undefined);setFailure('')
    if(task.status==='done')call<Result|null>('result',{id:task.id})
      .then(r=>{if(alive)setResult(r)})
      .catch(e=>{if(alive)setFailure(message(e)||'请稍后重试')})
    return ()=>{alive=false}
  },[task.id,task.status,attempt])
  if(active(task)) return <div className="running"><LoaderCircle size={26} className="spin"/><strong>{task.message||'执行中'}</strong>
    <progress max="1" value={task.progress}/><span>{Math.round(task.progress*100)}%</span>
    <button className="btn" onClick={()=>call('cancel',{id:task.id})}><Square size={14}/>取消任务</button></div>
  if(task.status==='error'||task.status==='cancelled')return <div className="outcome error"><XCircle size={23}/><h3>{task.status==='error'?'未能完成':'任务已取消'}</h3><p>{task.error}</p></div>
  if(failure)return <State icon={AlertTriangle} detail={failure} action={<div className="button-row">
    {task.folder&&<button className="btn" onClick={()=>openFolder(task.folder!)}>打开目录</button>}
    <button className="btn" onClick={()=>retry(v=>v+1)}>重新读取</button>
  </div>}>未能读取处理结果</State>
  if(result===undefined)return <div className="running"><LoaderCircle className="spin" size={22}/></div>
  if(!result)return <State icon={CheckCircle2} detail={task.folder?'结果文件保留在输出目录中':'为保护隐私，旧任务的正文不会写入历史记录'} action={task.folder&&<button className="btn" onClick={()=>openFolder(task.folder!)}>打开目录</button>}>任务已完成</State>
  return <Results result={result} notify={notify} tool={tool} folder={task.folder} continueWith={continueWith} pickWindow={pickWindow}/>
}
// Match the service's selection rules here so browsing or rejecting a file
// never starts a runtime, engine or plugin transfer.
function selectionIssue(tool:Tool,files:FileInfo[]){
  if(tool.input==='text'||tool.input==='none')return ''
  const min=tool.minFiles??1,max=tool.maxFiles??(tool.input==='folder'?1:5000)
  if(files.length<min)return tool.input==='folder'?'请选择文件夹':min===1?'请选择文件':'请至少选择 '+min+' 个文件'
  if(files.length>max)return '一次最多选择 '+max+' 项'
  for(const item of files){
    if(item.missing)return '无法读取「'+item.name+'」，请补选或移除这一项'
    if(tool.input==='folder'&&!item.folder)return '请选择文件夹'
    if(tool.input==='files'&&item.folder)return '请选择文件，当前工具不接受文件夹'
    if(item.folder)continue
    if(tool.extensions?.length&&!tool.extensions.includes(item.extension))return '不支持此格式，请更换「'+item.name+'」'
    if(!item.size&&['image','pdf','audio','video'].includes(tool.category))return '文件是空的，请更换「'+item.name+'」'
  }
  return ''
}
export type WorkspaceDraft=TextDraft&{folder?:string;previousError?:string}
export function Workspace({box,tool,flow,files,setFiles,draft,memory}:{box:Box;draft?:WorkspaceDraft;memory:RefObject<TextMemory>;tool:Tool;flow?:Workflow;files:FileInfo[];setFiles:(f:FileInfo[])=>void}) {
  const [text,setText]=useState(draft?.text??'')
  const deferred=useDeferredValue(text)
  const confirmEach=['system.windows','science.doi'].includes(tool.id)
  const windowTool=tool.id==='system.windows'
  const [opts,setOptions]=useState<Options>(()=>({...optionDefaults(tool,box.settings.config[tool.id]),...draft?.options}))
  const [taskId,setTaskId]=useState('')
  const [submitting,setSubmitting]=useState(false)
  const [error,setError]=useState('')
  const initial=box.settings.output||box.defaultOutput
  const [folder,setFolder]=useState(draft?.folder||initial)
  // Native drops and Ctrl+O can change the selection outside FilePicker.
  // Never paint a previous run's actions next to a different set of inputs.
  useLayoutEffect(()=>{setTaskId('');setError('')},[files,folder])
  const task=box.tasks.find(t=>t.id===taskId)
  const resultPanel=useRef<HTMLDivElement>(null)
  const errorNotice=useRef<HTMLParagraphElement>(null)
  useLayoutEffect(()=>{
    if(error)errorNotice.current?.scrollIntoView({block:'nearest'})
  },[error])
  useEffect(()=>{
    if(!task?.id)return
    const frame=requestAnimationFrame(()=>{
      const panel=resultPanel.current
      const editor=panel?.previousElementSibling
      if(panel&&editor&&panel.getBoundingClientRect().top>=editor.getBoundingClientRect().bottom)
        panel.scrollIntoView({block:'start'})
    })
    return ()=>cancelAnimationFrame(frame)
  },[task?.id])
  const busy=submitting||task&&active(task)
  const steps=flow?flow.steps:[{id:tool.id,options:opts}]
  const list=steps.map(s=>box.tools.find(t=>t.id===s.id)!)
  const last=list.at(-1)!
  const starting=list.slice(0,phaseEnd(list))
  const spec=steps.slice(0,starting.length).map(({id,options})=>({id,options:preparationOptions(id,options)}))
  const dependencies=[...new Set(starting.flatMap((t,i)=>{
    const inputs=i===0?files.map(f=>f.path):nextInputs(list[i-1],spec[i-1].options)
    return needed(t,spec[i].options,inputs)
  }))].map(id=>box.engines.find(e=>e.id===id))
  const missing=dependencies.filter(e=>!e?.path||e.error)
  const [loading,setLoading]=useState(false)
  const [problem,setProblem]=useState('')
  const [attempt,retry]=useState(0)
  const [request,setRequest]=useState('')
  const [moduleTransfer,setModuleTransfer]=useState<Preparation>()
  const [paused,pause]=useState(false)
  const stopping=useRef('')
  const transfer=box.installation&&(box.installation.request===request||box.installation.id==='runtime'&&!box.runtime)?
    box.installation:moduleTransfer?.request===request?moduleTransfer:undefined
  const fraction=transfer?Math.max(0,Math.min(99,Math.floor(transfer.progress*100))):undefined
  const transferSize=transfer?.total&&transfer?.received!=null?bytes(transfer.received)+' / '+bytes(transfer.total):''
  const transferLabel=transfer?[transfer.label,transferSize].filter(Boolean).join(' · '):'正在准备所需组件'
  useEffect(()=>on<Preparation>('featureProgress',setModuleTransfer),[])
  const bundleKey=dependencies.map(e=>e?.id).sort().join('|')
  const selectionError=selectionIssue(tool,files)
  const headers=useHeaders(tool,files,!selectionError)
  const issue=selectionError||headers.error
  const waiting=!!issue||headers.first
  useEffect(()=>{
    pause(false);setModuleTransfer(undefined)
    // Open the regular workspace immediately. File pickers and all fields stay usable.
    if(waiting||tool.view||list.every(t=>t.quick)||(!missing.length&&(!box.features.modular||starting.every(s=>box.features.cached.includes(s.id))))){
      setProblem('');setLoading(false);return
    }
    let alive=true,settled=false
    const request=crypto.randomUUID()
    setRequest(request);setLoading(true);setProblem('')
    void call<{features:FeatureState;engines:Engine[]}>('prepare',{request,steps:spec,files:files.map(f=>f.path)}).then(response=>{
      if(!alive)return
      box.setFeatures(response.features)
      box.setEngines(response.engines)
    }).catch(error=>{
      if(!alive)return
      if(stopping.current===request)pause(true)
      else setProblem(message(error))
    }).finally(()=>{settled=true;if(alive)setLoading(false)})
    return()=>{
      alive=false
      if(!settled&&stopping.current!==request)void call('prepare.cancel',{request}).catch(()=>{})
    }
  },[bundleKey,attempt,tool.id,waiting])
  const pending=waiting||headers.checking||paused||loading||missing.length>0
  const stopPreparing=async()=>{
    if(!request||stopping.current===request)return
    stopping.current=request
    try{await call('prepare.cancel',{request})}catch(e){stopping.current='';box.notify(message(e),true)}
  }
  const textMode=tool.input==='text'
  const mark=tool.id==='document.markdown'&&!flow
  const resetResult=()=>{
    if(!busy)setTaskId('')
    if(confirmEach)setOptions(v=>({...v,confirm:false}))
    setError('')
  }
  const pickWindow:ChooseWindow=(target,app)=>{
    setOptions(v=>({...v,mode:v.mode==='list'?'left':v.mode,target,confirm:false}))
    setError('')
    box.notify('已选择 '+app+'，核对操作并确认后生效')
    requestAnimationFrame(()=>document.getElementById('option-target')?.scrollIntoView({block:'nearest'}))
  }
  const updateOptions=(v:Options)=>{
    if(windowTool){
      setOptions(v.mode!==opts.mode||v.target!==opts.target?{...v,confirm:false}:v)
      setError('')
    }else{
      if(!busy)setTaskId('')
      setOptions(v)
      setError('')
    }
  }
  const run=async()=>{
    if(busy||pending||problem||tool.view)return
    setSubmitting(true);setError('')
    try {
      const id=await box.submit({steps,files:files.map(f=>f.path),text,folder,name:flow?.name})
      setTaskId(id)
    } catch(e){setError(message(e))}
    finally{setSubmitting(false);if(confirmEach)setOptions(v=>({...v,confirm:false}))}
  }
  useEffect(()=>{
    const listener=(e:KeyboardEvent)=>{if(!e.isComposing&&e.keyCode!==229&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();if(!e.repeat&&!e.altKey&&!document.querySelector('dialog[open]'))void run()}}
    window.addEventListener('keydown',listener)
    return()=>window.removeEventListener('keydown',listener)
  })
  const importText=async()=>{
    const [path]=await choose(['txt','md','markdown','json','jsonl','ndjson','yaml','yml','csv','tsv','xml','sql','bib','tex'],false)
    if(!path)return
    const next=await call<string>('readText',{path})
    if(!next)return box.notify('文件为空，已保留原输入')
    setText(next);resetResult()
  }
  const configure=()=>{
    const config={...box.settings.config}
    try{config[tool.id]=optionDefaults(tool,opts,true)}
    catch(e){setError(message(e));return}
    setError('')
    box.settingsChange({config})
    box.notify('已将当前参数设为默认值')
  }
  return <div className="page tool-page enter">
    <div className="tool-header">
      <button className="icon-btn back" title="返回 (Esc)" onClick={box.back}><ArrowLeft size={19}/></button>
      <Emblem tool={tool} size={23}/>
      <div><h1 title={flow?undefined:tool.description}>{flow?.name??tool.name}</h1>{flow&&<p>{list.map(t=>t.name).join('  →  ')}</p>}</div>
      <div className="grow"/>
      {!flow&&<StarButton active={box.settings.favorites.includes(tool.id)} toggle={()=>box.favorite(tool)}/>}
    </div>
    {problem&&<div className="alert"><AlertTriangle size={18}/><span>{problem}</span><div className="grow"/><button className="btn" onClick={()=>retry(x=>x+1)}>重试</button><button className="small-link" onClick={()=>box.navigate('engines')}>组件<ChevronRight size={15}/></button></div>}
    {tool.view==='monitor'?<MonitorView box={box} tool={tool}/>:tool.view==='clipboard'?<ClipboardView box={box} tool={tool}/>:<div className="work-grid">
      <div className="panel work-input">
        <div className="work-fields" inert={!!busy} aria-busy={!!busy}>
          {textMode?<div className="text-entry">
            <div className="panel-title"><b>{tool.id==='document.diff'?'原始文本':'输入'}</b><span className="grow"/>
              {tool.sample&&<button className="small-link" onClick={()=>{setText(tool.sample!);resetResult()}}>示例</button>}
              <button className="icon-btn" title="从文件导入" onClick={importText}><Upload size={15}/></button>
              <button className="icon-btn" title="粘贴" onClick={async()=>{
                const next=await call<string>('native.paste')
                if(!next)return box.notify('剪贴板没有可读取的纯文本')
                setText(next);resetResult()
              }}><Clipboard size={15}/></button>
              <button className="icon-btn" title="清空" onClick={()=>{setText('');resetResult()}}><Trash2 size={15}/></button>
            </div>
            {!flow&&<DraftRecovery memory={memory} id={tool.id} text={text} other={opts.other} done={task?.status==='done'} restore={(first,other)=>{
              setText(first)
              if(tool.id==='document.diff')setOptions(v=>({...v,other}))
              resetResult()
            }}/>}
            <TextInput spellCheck={false} aria-label="输入内容" className={'editor'+(mark?' tall':'')} value={text}
              jsonError={!flow&&tool.id==='dev.json'?(task?task.error:text===draft?.text?draft.previousError:undefined):undefined}
              update={next=>{setText(next);resetResult()}} placeholder={tool.placeholder??'在这里输入或粘贴文本…'}/>
          </div>:tool.input!=='none'?<FilePicker tool={tool} files={files} update={setFiles} add={box.pickFiles} locate={box.locateFile}
            match={()=>void box.continueWith(files.map(f=>f.path)).catch(e=>box.notify(message(e),true))}/>:null}
          {issue&&!!files.length&&<p className="inline-error" role="alert">{issue}</p>}
          {!flow&&!!tool.fields?.length&&<section className="params">
            <div className="panel-title"><b>参数</b><div className="grow"/>
              <button className="icon-btn" title="恢复初始参数" onClick={()=>{setOptions(defaults(tool));resetResult()}}><RotateCcw size={15}/></button>
              {!confirmEach&&<button className="icon-btn" title="保存为默认参数" onClick={configure}><Save size={15}/></button>}
            </div>
            <Fields fields={tool.fields} values={opts} update={updateOptions}/>
          </section>}
          {!textMode&&tool.input==='none'&&!tool.fields?.length&&<p className="hint">{tool.description}</p>}
          {!flow&&tool.hint&&<p className="hint">{tool.hint}</p>}
          {last.output==='files'&&<OutputFolder path={folder} change={setFolder} initial={initial}/>}
          {error&&<p ref={errorNotice} role="alert" className="inline-error">{error}</p>}
        </div>
        <div className="actions">
          {loading?<span className="preparing" title={transferLabel}>
            <span className="prepare-track" role="progressbar" aria-label="正在准备" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction} aria-valuetext={transferLabel}>
              <i className={fraction===undefined?'unknown':''} style={fraction===undefined?undefined:{width:fraction+'%'}}/>
            </span>
            <LoaderCircle className="spin" size={14}/><span>正在准备{fraction!==undefined?' '+fraction+'%':''}</span>
            {transferSize&&<small>{transferSize}</small>}
            <button title="取消准备" aria-label="取消准备" onClick={stopPreparing}><X size={14}/></button>
          </span>:paused?<button className="small-link" onClick={()=>retry(i=>i+1)}><RefreshCw size={14}/>继续准备</button>:
          <span className="muted">{headers.checking?'检查所选文件':issue?(files.length?'请检查输入':issue):flow?steps.length+' 个步骤':files.length?files.length+' 个输入':textMode?text.length.toLocaleString()+' 字符':tool.id==='science.doi'&&opts.confirm?'仅发送 DOI':windowTool&&opts.mode==='list'?'只读查询':'本地运行'}</span>}<div className="grow"/>
          <button className="btn primary" title="Ctrl + Enter" aria-keyshortcuts="Control+Enter" disabled={!!busy||pending||!!problem} onClick={run}>{busy?<LoaderCircle className="spin" size={16}/>:<Play size={15} fill="currentColor"/>}{busy?'执行中':mark?'生成预览':flow?'运行工作流':windowTool?opts.mode==='list'?'列出窗口':'应用调整':'开始处理'}</button>
        </div>
      </div>
      <div className="panel work-result" ref={resultPanel}>
        <div className="panel-title"><b>{mark?'预览':'结果'}</b><span className="grow"/>
          <button className="small-link jump-input" onClick={()=>resultPanel.current?.closest('.tool-page')?.scrollIntoView({block:'start'})}>返回输入</button>
          {task&&<button className="small-link" onClick={()=>box.navigate('tasks')}>任务<ChevronRight size={14}/></button>}
        </div>
        {task?<TaskResult key={task.id} task={task} notify={box.notify} tool={last} continueWith={box.continueWith} pickWindow={windowTool?pickWindow:undefined}/>:mark&&deferred?<Results result={{markdown:deferred,text:deferred}} notify={box.notify} tool={tool}/>:<State icon={FileCheck} detail={!flow&&tool.input!=='none'?tool.description:undefined}>{textMode&&!text||!textMode&&waiting?'等待输入':'等待处理'}</State>}
      </div>
    </div>}
  </div>
}
