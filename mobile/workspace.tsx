import {TextInput} from '../src/shared/paged-text.js'
import {DraftRecovery,type TextMemory} from '../src/shared/draft-recovery.js'
import {useDeferredValue,useEffect,useRef,useState,type ChangeEvent,type RefObject} from 'react'
import {Clipboard,FolderOpen,Play,Plus,RotateCcw,Save,Trash2,Upload,LoaderCircle,X} from 'lucide-react'
import {defaults,visible} from '../src/shared/fields.js'
import {assets} from 'super-slime:mobile-index'
import {hasDoiBridge} from './plugins/doi.js'
import type {Field,Options,Value} from '../src/shared/plugin.js'
import {Back,Glyph,StarButton,JobProgress,PickedFiles,active} from './catalog.js'
import {Results} from './result.js'
import {needsFlowText,preferenceOptions,validate,type Job,type Profile,type Input} from './model.js'
import {prepareAssets,requiredAssets,retainAssets,importAsset,assetName,assetSource,assetFile,cached,type Asset} from './cache.js'
import {checkSelection} from './selection.js'
import {size,message,pasteText,copyText} from './io.js'

interface Props{
  initial:WorkspaceInput
  memory:RefObject<TextMemory>
  profile:Profile
  favorite:()=>void
  back:()=>void
  settings:(values:Partial<Profile>)=>void
  jobs:Job[]
  schedule:(data:Input)=>string
  cancel:(j:Job)=>void
  notify:(s:string)=>void
  processFiles:(files:File[])=>void
  updateSelection?:(files:File[])=>void
}
export function InputField({field:f,options,change}:{field:Field;options:Options;change:(value:Value)=>void}){
  const value=options[f.key]??f.default??''
  const p={value:String(value),onChange:(e:ChangeEvent<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>)=>change(e.target.value),placeholder:f.placeholder,'aria-label':f.label}
  if(f.type==='textarea')return <div className="field textarea">
    <span>{f.label}</span>
    <TextInput aria-label={f.label} placeholder={f.placeholder} value={String(value)} update={change} rows={4} spellCheck={false}/>
    {f.hint&&<small>{f.hint}</small>}
  </div>
  return <label className={'field '+f.type}>
    <span>{f.label}</span>
    {f.type==='select'?<select {...p}>{f.choices?.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select>:

      f.type==='checkbox'?<input aria-label={f.label} type="checkbox" checked={!!value} onChange={e=>change(e.target.checked)}/>:
      f.type==='number'?<input {...p} type="number" min={f.min} max={f.max} step={f.step??'any'} inputMode="decimal"/>:
      f.type==='color'?<div className="line"><input {...p} type="color"/><small>{String(value)}</small></div>:
      <input {...p} type="text" autoComplete="off" spellCheck={false}/>}
    {f.hint&&<small>{f.hint}</small>}
  </label>
}
export type WorkspaceInput=Input&{previousError?:string}
export default function Workspace({initial,memory,profile,settings,favorite,back,jobs,schedule,cancel,notify,processFiles,updateSelection}:Props){
  const {tool}=initial
  const doi=tool.id==='science.doi'
  const canQuery=doi&&hasDoiBridge()&&Object.values(assets).some(a=>!!a.url)
  const [files,setFiles]=useState(initial.files)
  const [text,setText]=useState(initial.text)
  const [options,setOptions]=useState(initial.options)
  const [jobId,setId]=useState('')
  const [messageText,report]=useState('')
  const [invalid,invalidInput]=useState('')
  const [checking,setChecking]=useState(false)
  const selected=useRef<AbortController|null>(null)
  const validatingInput=useRef(false)
  useEffect(()=>()=>selected.current?.abort(),[])
  const steps=tool.flow?.steps??[{id:tool.id,options}]
  const minimum=tool.input==='files'?(tool.flow?Math.max(1,tool.minFiles??1):tool.minFiles??1):0
  const parts=files.length<minimum||needsFlowText(tool,text)?[]:requiredAssets(steps,files)
  const partKey=parts.map(p=>p.hash).sort().join('|')
  const requiresParts=parts.length>0
  const importer=useRef<HTMLInputElement>(null)
  const [missing,showMissing]=useState<Asset[]>([])
  const [pending,setPending]=useState(requiresParts)
  const [importing,setImporting]=useState('')
  const importStop=useRef<AbortController|null>(null)
  const [fraction,advance]=useState(0)
  const [paused,pause]=useState(false)
  const stopping=useRef<AbortController|null>(null)
  const [failure,setFailure]=useState('')
  const [attempt,retry]=useState(0)
  const file=useRef<HTMLInputElement>(null)
  const result=useRef<HTMLDivElement>(null)
  const job=jobs.find(j=>j.id===jobId)
  const mark=tool.id==='document.markdown'
  const deferred=useDeferredValue(text)
  const busy=active(job)
  const folderTool=['file.space','file.tree'].includes(tool.id)&&!tool.flow
  const nativeFolder=!tool.flow&&tool.minFiles===0&&(folderTool||['file.large','file.search'].includes(tool.id))
  const pickerLabel=folderTool?nativeFolder?'改用 ZIP 文件':'选择 ZIP 文件':'选择文件'
  const pickerHint=nativeFolder?'下方可直接选择本机目录':folderTool?'仅查看目录信息，不解压文件':
    tool.extensions?.length?tool.extensions.slice(0,8).join(' · ').toUpperCase()+(tool.extensions.length>8?' 等':''):'选择本地文件，保留原件'
  const textInput=tool.input==='text'
  const reset=()=>{if(!busy)setId('');report('')}
  useEffect(()=>{
    showMissing([]);pause(false);advance(0);invalidInput('');setImporting('')
    validatingInput.current=requiresParts
    if(!requiresParts){setFailure('');setPending(false);return}
    const stop=new AbortController()
    const release=retainAssets(parts)
    stopping.current=stop
    let alive=true
    setFailure('');setPending(true)
    void (async()=>{
      try{await checkSelection(tool,files,stop.signal)}
      catch(e){if(stop.signal.aborted)throw e;if(alive)invalidInput(message(e));return}
      finally{if(alive)validatingInput.current=false}
      await prepareAssets(parts,stop.signal,v=>{if(alive)advance(v)})
    })().catch(async e=>{
      if(!alive)return
      if(stop.signal.reason==='pause'){pause(true);return}
      const ready:Asset[]=await cached().catch(()=>[])
      if(!alive)return
      if(stop.signal.reason==='pause'){pause(true);return}
      showMissing(parts.filter(a=>!ready.includes(a)))
      setFailure(stop.signal.aborted?'网络请求超时，请稍后重试':message(e))
    }).finally(()=>{if(alive)setPending(false)})
    return()=>{alive=false;stop.abort();importStop.current?.abort();release()}
  },[tool.id,attempt,partKey])
  useEffect(()=>{
    if(!job||!['done','error'].includes(job.status))return
    const frame=requestAnimationFrame(()=>{
      const target=result.current
      if(!target)return
      const behavior=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'
      target.scrollIntoView({behavior,block:'start'})
    })
    return ()=>cancelAnimationFrame(frame)
  },[job?.status])
  // Home/share selections enter here without a picker preflight. Recheck an
  // invalid or pending list after removal even when the component set is equal.
  // A valid reorder must not restart a paused download or discard progress.
  const changeFiles=(next:File[])=>{
    selected.current?.abort()
    selected.current=null
    setChecking(false)
    if(invalid||validatingInput.current)retry(value=>value+1)
    setFiles(next)
    updateSelection?.(next)
    reset()
  }
  const readInput=async(read:(signal:AbortSignal)=>Promise<void>)=>{
    selected.current?.abort()
    const pick=selected.current=new AbortController()
    setChecking(true)
    try{await read(pick.signal)}
    catch(error){if(!pick.signal.aborted)report(message(error))}
    finally{if(selected.current===pick){selected.current=null;setChecking(false)}}
  }
  const loadText=(read:()=>Promise<string>)=>readInput(async signal=>{
    const value=await read()
    signal.throwIfAborted()
    if(!value)throw Error('没有可读取的文字，已保留原输入')
    setText(value);reset()
  })
  const handleFiles=(e:ChangeEvent<HTMLInputElement>)=>{
    const next=Array.from(e.currentTarget.files??[])
    e.currentTarget.value=''
    if(!next.length)return
    if(textInput)return loadText(async()=>{
      if(next[0].size>2*1024**2)throw Error('文本文件不能超过 2 MB')
      return new TextDecoder('utf-8',{fatal:true}).decode(await next[0].arrayBuffer())
    })
    return readInput(async signal=>{
      const updated=tool.maxFiles===1?next:[...files,...next]
      await checkSelection(tool,updated,signal)
      signal.throwIfAborted()
      selected.current=null
      changeFiles(updated)
    })
  }
  const submit=(lookup=false)=>{
    if(busy&&job)return cancel(job)
    if(paused)return retry(n=>n+1)
    if(failure)return retry(n=>n+1)
    if(pending||checking||invalid)return
    try{
      const input={tool,files,text,options}
      const checked=validate(input)
      // An online action is scoped to a single tap. Never read this choice from saved defaults.
      if(doi&&lookup&&jobs.some(active))throw Error('请等当前任务完成，再确认文献查询')
      const id=schedule({...input,options:doi?{lookup:lookup&&canQuery}:checked})
      report('');setId(id)
    }catch(e){report(message(e))}
  }
  const saveOptions=()=>{
    try{
      const clean=preferenceOptions(tool,options)
      settings({defaults:{...profile.defaults,[tool.id]:clean}})
      report('')
      notify('已保存默认参数')
    }catch(error){report(message(error))}
  }
  return <div className="workspace frame">
    <header className="titlebar"><Back back={back}/><h1 title={tool.description}>{tool.name}</h1><span className="space"/>{!tool.flow&&<StarButton active={profile.favorites.includes(tool.id)} change={favorite}/>}</header>
    <main className="content">
      {(tool.flow||tool.input==='none'&&!tool.fields?.length)&&<div className="purpose"><Glyph tool={tool}/><span>{tool.description}</span></div>}
      <fieldset className="workspace-inputs" disabled={busy||(textInput&&checking)}>
      <input type="file" hidden accept={tool.extensions?.length?tool.extensions.map(ext=>'.'+ext).join(','):undefined} multiple={tool.input==='files'&&tool.maxFiles!==1} ref={file} onChange={handleFiles} aria-label="选择本地文件"/>
      {textInput?<section className="panel">
        <div className="line"><h3>{tool.id==='document.diff'?'原始文本':'输入'}</h3><span className="space"/>
          {tool.sample&&<button className="link" onClick={()=>{setText(tool.sample!);reset()}}>示例</button>}
          <button className="icon" aria-label="导入文本" onClick={()=>file.current?.click()}><Upload size={18}/></button>
          <button className="icon" aria-label="粘贴" onClick={()=>loadText(pasteText)}><Clipboard size={17}/></button>
          <button className="icon" aria-label="清空输入" onClick={()=>{setText('');reset()}}><Trash2 size={17}/></button>
        </div>
        {!tool.flow&&<DraftRecovery memory={memory} id={tool.id} text={text} other={options.other} done={job?.status==='done'} restore={(first,other)=>{
          setText(first)
          if(tool.id==='document.diff')setOptions(v=>({...v,other}))
          reset()
        }}/>}
        <TextInput className="editor" aria-label="输入内容" rows={doi?3:6} autoComplete="off" spellCheck={false} value={text}
          jsonError={tool.id==='dev.json'?(job?job.error:text===initial.text?initial.previousError:undefined):undefined}
          placeholder={tool.placeholder?.replace('右侧','下方')||'在此输入或粘贴…'} update={next=>{setText(next);reset()}}/>
      </section>:tool.input==='files'?<section className="panel">
        {files.length?<div className="line file-controls"><h3>已选 {files.length} 项</h3><span className="space"/>
          <button className="link" onClick={()=>processFiles(files)}>换工具</button>
          <button className="link" onClick={()=>changeFiles([])}>清空</button>
          <button className="link" onClick={()=>file.current?.click()}><Plus size={15}/>{tool.maxFiles===1?'更换':'添加'}</button>
        </div>:<button className="picker" onClick={()=>file.current?.click()}><FolderOpen size={25}/><b>{pickerLabel}</b><small>{pickerHint}</small></button>}
        <PickedFiles files={files} update={changeFiles}/>
        {minimum>1&&files.length<minimum&&<p className="selection-hint" role="status">{files.length?'还需 '+(minimum-files.length)+' 个文件':'请至少选择 '+minimum+' 个文件'}</p>}
      </section>:null}
      {!!tool.fields?.length&&<section className="panel">
        <div className="line"><h3>参数</h3><span className="space"/><button className="icon" aria-label="恢复默认" onClick={()=>{setOptions(defaults(tool));reset()}}><RotateCcw size={17}/></button>
          {tool.fields.some(f=>!['text','textarea'].includes(f.type))&&<button className="icon" aria-label="保存为默认参数" onClick={saveOptions}><Save size={17}/></button>}</div>
        <div className="fields">{tool.fields.filter(f=>visible(f,options)).map(f=><InputField key={f.key} field={f} options={options} change={v=>{setOptions({...options,[f.key]:v});reset()}}/>)}</div>
      </section>}
      </fieldset>
      {tool.hint&&<p className="hint detail">{tool.hint}</p>}
      {doi&&<p className="hint detail">{canQuery?'检查在本机完成。每次确认查询后，仅向 Crossref 发送 DOI。':'检查编号和生成链接在本机完成。当前环境不支持在线查询。'}</p>}
      <div ref={result} className="output">
        {job?.result?<Results key={job.id} result={job.result} tool={tool} notify={notify} continueWith={processFiles}/>:
          mark&&deferred&&!job?<Results result={{text:deferred,markdown:deferred}} tool={tool} notify={notify} continueWith={processFiles}/>:null}
        {job?.status==='cancelled'&&<p className="hint detail">已取消</p>}
      </div>
      {failure&&!!missing.length&&<section className="panel import-help">
        <h3>所需组件</h3>
        <input hidden type="file" multiple aria-label="导入工具所需组件" ref={importer} onChange={async e=>{
          const picked=Array.from(e.currentTarget.files??[])
          e.currentTarget.value=''
          if(!picked.length||importing)return
          const transfer=importStop.current=new AbortController()
          let count=0
          try{
            for(const asset of picked){
              if(transfer.signal.aborted)return
              setImporting('正在校验 '+(count+1)+' / '+picked.length)
              await importAsset(asset,parts)
              count++
            }
          }catch(err){if(!transfer.signal.aborted)notify(message(err))}
          if(transfer.signal.aborted)return
          setImporting('')
          if(count){setFailure('');setPending(true);report('');retry(n=>n+1)}
        }}/>
        {missing.map(item=><div className="import-row" key={item.id}>
          <span>{assetName(item)} · {size(item.size)}<small>{assetFile(item)}</small></span>
          <button className="link" onClick={()=>copyText(assetSource(item)).then(()=>notify('已复制组件地址')).catch(e=>notify(message(e)))}>复制地址</button>
        </div>)}
      </section>}
    </main>
    <footer className="action-footer">
      {!importing&&(messageText||invalid||failure||job?.error)&&<p className="error" role="alert">{messageText||invalid||failure||job?.error}</p>}
      {busy&&job?<JobProgress job={job} cancel={()=>cancel(job)}/>:importing?<div className="primary preparation" role="status"><LoaderCircle size={16} className="spin"/>{importing}</div>:pending?<div className="prepare-line">
        <div className="primary preparation" role="progressbar" aria-label="正在准备" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction*100)}>
          <i style={{width:(fraction*100)+'%'}}/><LoaderCircle size={16} className="spin"/>正在准备{fraction>0?' '+Math.min(99,Math.round(fraction*100))+'%':''}
        </div>
        <button className="secondary" aria-label="停止准备" onClick={()=>stopping.current?.abort('pause')}><X size={17}/></button>
      </div>:<div className="workspace-commands">
        {failure&&!!missing.length&&<button className="secondary import-local" onClick={()=>importer.current?.click()}><Upload size={16}/>从文件导入</button>}
        {canQuery&&<button className="secondary import-local" onClick={()=>submit(true)}>查询文献</button>}
        <button className="primary full" disabled={checking||!!invalid} onClick={()=>submit()}>
        {paused||failure?<RotateCcw size={16}/>:<Play size={15} fill="currentColor"/>}
        {doi?'检查编号':checking?'检查文件':invalid?'请更换文件':paused?'继续准备':failure?'重试':nativeFolder&&!files.length?(job?.result?'重选本机目录':'选择本机目录'):job?.result?'再次处理':tool.flow?'运行工作流':folderTool?'分析 ZIP':mark?'生成预览':'开始处理'}
        </button>
      </div>}
    </footer>
  </div>
}
