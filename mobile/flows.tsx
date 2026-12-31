import {useState} from 'react'
import {ArrowDown,ArrowRight,ArrowUp,ChevronDown,Pencil,Play,Download,Save,Trash2,Workflow as FlowIcon} from 'lucide-react'
import catalog,{tokens} from 'super-slime:mobile-tools'
import {compatible,type Workflow,type Step} from '../src/shared/types.js'
import {visible} from '../src/shared/fields.js'
import type {MobileTool,MobileResult} from './plugin.js'
import {initialOptions,checkedOptions,validate,type Profile} from './model.js'
import {assetFile,cached,prepareAssets,requiredAssets,retainAssets,type Asset} from './cache.js'
import {checkSelection} from './selection.js'
import {message,save as saveCopy} from './io.js'
import {encodeWorkflow,reviewNote} from '../src/shared/workflow-file.js'
import {connectionIssue,stepInputIssue,revealStep,StepPicker,type WorkflowEditor} from '../src/shared/workflow-editor.js'
import {Back,Glyph} from './catalog.js'
import {InputField} from './workspace.js'

const presets=[
  ['缩放并压缩图片','image.resize','image.compress'],
  ['拆分 PDF 并识别文字','pdf.split','pdf.ocr'],
  ['合并 PDF 并添加页码','pdf.merge','pdf.number'],
  ['视频提取音频并调节音量','video.audio','audio.volume'],
  ['图片转 PDF 并加水印','pdf.fromImages','pdf.watermark'],
  ['清理图片信息并打包','image.clean','file.zip'],
  ['二维码生成并打包','image.qrcode','file.zip']
]
export const newFlow=():Workflow=>({name:'',id:crypto.randomUUID(),steps:[]})
const eligible=(t:MobileTool)=>t.category!=='system'&&t.id!=='science.doi'&&!t.flow
const lookup=(tools:MobileTool[],id:string)=>tools.find(t=>t.id===id&&eligible(t))
function stepsOf(flow:Workflow,tools:MobileTool[]){
  if(flow.steps.length<2||flow.steps.length>8)throw Error('每条工作流支持 2 至 8 个步骤')
  const steps=flow.steps.map((s,i)=>{
    const tool=lookup(tools,s.id)
    if(!tool)throw Error('第 '+(i+1)+' 步的工具已停用或不再可用')
    try{return {tool,options:checkedOptions(tool,s.options)}}
    catch(e){throw Error('第 '+(i+1)+' 步 · '+message(e))}
  })
  for(let i=1;i<steps.length;i++){
    const {tool,options}=steps[i-1]
    if(!compatible(tool,steps[i].tool,options))throw Error('第 '+(i+1)+' 步无法接收上一步的结果')
  }
  return steps
}

async function prepareExtra(parts:Asset[],signal:AbortSignal,progress:(value:number)=>void){
  try{await prepareAssets(parts,signal,progress)}
  catch(error){
    signal.throwIfAborted()
    const saved:Asset[]=await cached().catch(()=>[])
    const missing=parts.filter(p=>!saved.includes(p))
    if(!missing.length)throw error
    const files=missing.slice(0,5).map(assetFile).join('、')+(missing.length>5?' 等 '+missing.length+' 项':'')
    const why=missing.some(p=>p.url)?message(error).replace(/。?$/,'。'):''
    throw Error(why+'可在「设置 → 工具缓存 → 从文件导入」导入 '+files+' 后重试。')
  }
}

function entryTool(steps:ReturnType<typeof stepsOf>){
  const first=steps[0].tool
  if(first.input!=='files')return first
  const entry={...first,minFiles:Math.max(1,first.minFiles??1)}
  // Renaming preserves the bytes, file count and extensions. Enforce the
  // next consumer's constraints before downloading anything on its behalf.
  for(let i=1;i<steps.length&&steps[i-1].tool.id==='file.rename';i++){
    const next=steps[i].tool
    entry.extensions=next.extensions
    entry.minFiles=Math.max(entry.minFiles,next.minFiles??1)
    for(const key of ['maxFiles','maxFileBytes','maxBatchBytes'] as const){
      if(next[key]!=null)entry[key]=Math.min(entry[key]??Infinity,next[key])
    }
  }
  return entry
}

/** Use the regular workspace, queue, progress and cancellation machinery. Never write intermediates. */
export function flowTool(flow:Workflow,tools:MobileTool[]):MobileTool{
  const steps=stepsOf(flow,tools)
  const first=entryTool(steps),last=steps[steps.length-1].tool
  return {
    ...first,flow,id:'flow.'+flow.id,name:flow.name,fields:[],output:last.output,produces:last.produces,
    description:steps.map(s=>s.tool.name).join('  →  '),
    hint:'共 '+steps.length+' 步。中间文件只在内存中传递，完成后可另存最终结果。',
    async run({signal,files,text,progress}){
      let result:MobileResult={}
      // The queue owns the predictable components. An archive only reveals
      // its contents here, after successful extraction into local memory.
      const planned=new Set(requiredAssets(flow.steps,files))
      const release:(()=>void)[]=[]
      try{
        for(let i=0;i<steps.length;i++){
          signal.throwIfAborted()
          const {tool,options}=steps[i]
          const label=(i+1)+' / '+steps.length+' · '+tool.name
          try{
            const ready=validate({tool,options,files,text})
            progress(i/steps.length,label)
            await new Promise<void>(ok=>setTimeout(ok,20))
            signal.throwIfAborted()
            const extra=requiredAssets([{id:tool.id,options:ready}],files).filter(part=>!planned.has(part))
            if(extra.length){
              await checkSelection(tool,files,signal)
              release.push(retainAssets(extra))
              for(const part of extra)planned.add(part)
              await prepareExtra(extra,signal,n=>progress(i/steps.length,label+' · 准备组件 '+Math.round(n*100)+'%'))
              signal.throwIfAborted()
            }
            result=await tool.run({signal,files,text,options:ready,progress:value=>progress((i+Math.max(0,Math.min(1,value)))/steps.length,label)})
            if(i===steps.length-1)break
            signal.throwIfAborted()
            const outputs=result.outputs??[]
            if(outputs.length>100||outputs.reduce((total,f)=>total+f.blob.size,0)>64*1024**2)throw Error('中间结果超过 100 个文件或 64 MB，请分批处理')
            files=outputs.map(f=>new File([f.blob],f.name,{type:f.blob.type}))
            text=result.text??result.markdown??''
            if(!files.length&&!text)throw Error('没有可继续处理的结果')
            result={}
          }catch(e){signal.throwIfAborted();throw Error(label+' · '+message(e))}
        }
      }finally{for(const drop of release)drop()}
      return result
    }
  }
}
interface Props {
  prefs:Profile
  tools:MobileTool[]
  start:(t:MobileTool)=>void
  edit:(s:Workflow)=>void
  update:(flows:Workflow[])=>void
  notify:(s:string)=>void
}

export function Flows({prefs,tools,start,edit,update,notify}:Props){
  const [removing,confirm]=useState('')
  const [sharing,share]=useState('')
  const [writing,write]=useState(false)
  const exportFlow=async(flow:Workflow)=>{
    if(writing)return
    write(true)
    try{
      const text=encodeWorkflow(flow,tools,'android')
      const blob=new Blob([text],{type:'application/json'})
      notify(await saveCopy({name:'super-slime.'+flow.name+'.json',blob}))
    }catch(e){notify(message(e))}
    finally{share('');write(false)}
  }
  const enabled=tools.filter(eligible)
  const templates=presets.filter(([, ...ids])=>ids.every(id=>lookup(tools,id)))
  return <div className="flows">
    {prefs.flows.length>0&&<>
      <h2>已保存<small>{prefs.flows.length}</small></h2>
      {prefs.flows.map(flow=>{
        const steps=flow.steps.map(s=>lookup(tools,s.id))
        const issue=connectionIssue(flow.steps,enabled,catalog)
        const ready=!issue
        return <article className="panel flow" key={flow.id}>
          <div className="line"><span className="glyph"><FlowIcon size={19}/></span><b>{flow.name}</b></div>
          <p>{issue?'第 '+(issue.index+1)+' 步 · '+issue.detail:steps.map((t,i)=>t?.name??flow.steps[i].id).join('  →  ')}</p>
          {sharing===flow.id?<div className="flow-confirm">
            <p>导出 JSON 副本会包含步骤与参数，例如水印和替换文字。分享前请检查内容。</p>
            <div className="line"><button className="secondary" disabled={writing} onClick={()=>share('')}>取消</button><span className="space"/><button className="primary" disabled={writing} onClick={()=>exportFlow(flow)}>{writing?'正在保存':'保存副本'}</button></div>
          </div>:removing===flow.id?<div className="line"><button className="secondary" onClick={()=>confirm('')}>取消</button><span className="space"/>
            <button className="secondary warn" onClick={()=>{update(prefs.flows.filter(x=>x.id!==flow.id));confirm('')}}>确认删除</button></div>:
            <div className="line flow-actions">
              <button className="secondary" disabled={!ready} onClick={()=>{try{start(flowTool(flow,tools))}catch(e){notify(message(e))}}}>
                {ready&&<Play size={15}/>}{issue?issue.unavailable?'请先启用相应工具':'请先调整步骤':'使用工作流'}</button>
              <button className="icon" aria-label="编辑工作流" onClick={()=>edit(flow)}><Pencil size={17}/></button>
              <button className="icon" aria-label="导出工作流" disabled={!ready||writing} onClick={()=>{notify('');confirm('');share(flow.id)}}><Download size={16}/></button>
              <button className="icon" aria-label="删除工作流" onClick={()=>{share('');confirm(flow.id)}}><Trash2 size={17}/></button>
            </div>}
        </article>
      })}
    </>}
    <h2>模板</h2>
    {templates.length?<section className="rows">
      {templates.map(([name,...ids])=><button className="entry template" key={name} onClick={()=>edit({...newFlow(),name,steps:ids.map(id=>({id,options:initialOptions(prefs,lookup(tools,id)!)}))})}>
        <span className="template-icons">{ids.map(id=><Glyph key={id} tool={lookup(tools,id)!}/>)}</span>
        <span>{name}</span><span className="space"/><ArrowRight size={16}/>
      </button>)}
    </section>:<p className="hint">启用更多工具后，可用的模板会显示在这里。</p>}
  </div>
}

export function EditFlow({editor,prefs,tools,back,save,notify}:Pick<Props,'prefs'|'tools'|'notify'>&{editor:WorkflowEditor;back:()=>void;save:(flow:Workflow)=>void}){
  const [validated,setValidated]=useState(false)
  const {draft:initial,current,show}=editor
  if(!initial)return null
  const {name,steps}=initial
  const update=(steps:Step[])=>editor.change({...initial,steps})
  const enabled=tools.filter(eligible)
  const last=steps.at(-1)
  const previous=last&&lookup(tools,last.id)
  const available=enabled.filter(t=>last?previous&&compatible(previous,t,last.options):['files','text','markdown'].includes(t.output))
  const issue=connectionIssue(steps,enabled,catalog)??(validated?stepInputIssue(steps,enabled,checkedOptions):undefined)
  const move=(i:number,offset:number)=>{
    const copy=steps.slice(),item=copy.splice(i,1)[0];copy.splice(i+offset,0,item);update(copy);show(i+offset)
  }
  const finish=()=>{
    try{
      if(!name.trim()){
        document.getElementById('flow-name')?.focus()
        throw Error('请填写工作流名称')
      }
      const bad=issue??stepInputIssue(steps,enabled,checkedOptions)
      if(bad){
        notify('');setValidated(true);show(bad.index);revealStep(bad.index)
        return
      }
      if(!prefs.flows.some(f=>f.id===initial.id)&&prefs.flows.length>=50)throw Error('最多保存 50 条工作流')
      const flow={id:initial.id,name:name.trim(),steps}
      const checked=stepsOf(flow,tools)
      save({...flow,steps:checked.map(s=>({id:s.tool.id,options:s.options}))})
    }catch(e){notify(message(e))}
  }
  return <div className="frame edit-flow">
    <header className="titlebar"><Back back={back}/><h1>{prefs.flows.some(f=>f.id===initial.id)?'编辑工作流':initial.incoming?'核对导入':'新建工作流'}</h1><span className="space"/>
      <button className="link" onClick={finish}><Save size={16}/>保存</button></header>
    <main className="content">
      <label className="field panel"><span>工作流名称</span><input id="flow-name" aria-label="工作流名称" placeholder="例如，照片整理" maxLength={50} value={name} onChange={e=>editor.change({...initial,name:e.target.value})}/></label>
      {initial.incoming&&<p className="hint detail" role="status">{reviewNote(initial)}</p>}
      {!initial.incoming&&<p className="hint detail">名称和步骤参数会保存在本机。请勿将敏感内容填入固定参数。</p>}
      {steps.map((step,i)=>{
        const t=lookup(tools,step.id)
        const open=current===i
        return <section className="panel flow-step" id={'flow-step-'+i} key={i+'-'+step.id}>
          <div className="line">
            <button className="step-toggle" aria-expanded={open} onClick={()=>show(open?-1:i)}>
              <span className="step-no">{i+1}</span><b>{t?.name??'已停用 · '+step.id}</b><ChevronDown size={14}/></button>
            <span className="space"/>
            <button aria-label="上移" className="icon" disabled={!i} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
            <button aria-label="下移" className="icon" disabled={i===steps.length-1} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
            <button aria-label="移除步骤" className="icon" onClick={()=>{update(steps.filter((_,j)=>j!==i));show(-1)}}><Trash2 size={16}/></button>
          </div>
          {issue?.index===i&&<p className="step-warning" role="alert">{issue.detail}</p>}
          {t&&open&&(t.fields?.length?<div className="fields">{t.fields.filter(f=>visible(f,step.options)).map(f=><InputField key={f.key} field={f} options={step.options}
            change={v=>update(steps.map((s,j)=>j===i?{...s,options:{...s.options,[f.key]:v}}:s))}/>)}</div>:<small>{t.description}</small>)}
        </section>
      })}
      <StepPicker tools={available} spellings={tokens} count={steps.length} limit={8} add={(tool,preset)=>{
        update([...steps,{id:tool.id,options:{...initialOptions(prefs,tool),...preset}}]);show(steps.length)
      }}/>
      <p className="hint detail">可添加 2 至 8 步，结果会传给下一步。</p>
    </main>
  </div>
}
