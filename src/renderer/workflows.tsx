import {Modal} from './modal.js'
import { useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowDown, ArrowRight, ArrowUp, ArrowLeft, ChevronDown, ChevronRight, Copy, Download, Upload, GitBranch, Pencil, Play, Plus, Save, Trash2, Workflow as WorkflowIcon, X } from 'lucide-react'
import { compatible, type Step, type Workflow } from '../shared/types.js'
import { visible } from '../shared/fields.js'
import { optionDefaults } from '../shared/preferences.js'
import type { Tool } from '../shared/plugin.js'
import { Emblem, PageHead, Section, State, categories } from './catalog.js'
import { Fields, Select, move } from './forms.js'
import type { Box } from './workspace.js'
import { presets } from '../shared/presets.js'
import { encodeWorkflow, readWorkflow, reviewNote, type WorkflowDraft } from '../shared/workflow-file.js'
import { call, message, openFolder } from './bridge.js'
export function WorkflowPage({box,run}:{box:Box;run:(flow:Workflow)=>void}) {
  const [confirm,setConfirm]=useState('')
  const picker=useRef<HTMLInputElement>(null)
  const [sending,setSending]=useState<Workflow>()
  const [saved,setSaved]=useState('')
  const [writing,setWriting]=useState(false)
  const [current,setCurrent]=useState(0)
  const [candidate,setCandidate]=useState('')
  const workflows=box.settings.workflows
  const tools=box.tools.filter(t=>!box.settings.disabled.includes(t.id)&&t.id!=='system.windows'&&t.category!=='system'&&t.id!=='science.doi')
  const find=(id:string)=>box.tools.find(t=>t.id===id)
  const item=(id:string)=>({id,options:optionDefaults(find(id)!,box.settings.config[id])})
  const [edit,setEdit]=useState<WorkflowDraft>()
  const previous=edit?.steps.at(-1)
  const next=tools.filter(t=>previous?find(previous.id)&&compatible(find(previous.id)!,t):['files','text','markdown'].includes(t.output))
  const mismatch=(steps:Step[])=>steps.findIndex((s,i)=>!tools.some(t=>t.id===s.id)||i>0&&!compatible(find(steps[i-1].id)!,find(s.id)!))
  async function restore(file:File){
    try{
      setEdit(await readWorkflow(file,tools,'windows',workflows));box.notify('');setCurrent(0);setCandidate('');setConfirm('');setSaved('')
    }catch(e){box.notify(message(e),true)}
  }
  async function output(flow:Workflow){
    if(writing)return
    setWriting(true)
    try{
      const text=encodeWorkflow(flow,tools,'windows')
      const file=await call<string>('exportText',{ext:'json',text,folder:box.settings.output||box.defaultOutput})
      setSaved(file)
    }catch(e){box.notify(message(e),true)}
    finally{setSending(undefined);setWriting(false)}
  }
  function update(steps:Step[],index:number){if(edit)setEdit({...edit,steps});setCandidate('');setCurrent(index)}
  function make(name:string,ids:string[]) {
    const steps=ids.map(item)
    if(ids[0]==='video.audio')Object.assign(steps[0].options,{format:'wav',sampleRate:'16000',mono:true})
    if(ids[1]==='audio.transcribe')steps[1].options.format='srt'
    return {id:crypto.randomUUID(),name,steps}
  }
  function start(name='',ids:string[]=[]) {
    setEdit(make(name,ids))
    setCandidate('');setCurrent(0)
  }
  const save=()=>{
    if(!edit)return
    if(!edit.name.trim())return box.notify('请填写工作流名称',true)
    if(edit.steps.length<2)return box.notify('请至少添加两个步骤',true)
    const bad=mismatch(edit.steps)
    if(bad>=0)return box.notify('第 '+(bad+1)+' 步不可用或输入格式不兼容',true)
    for(const [i,s] of edit.steps.entries()){
      const required=find(s.id)?.fields?.find(f=>visible(f,s.options)&&f.required&&(s.options[f.key]===undefined||s.options[f.key]===''))
      if(required){setCurrent(i);return box.notify('请填写第 '+(i+1)+' 步的「'+required.label+'」',true)}
    }
    if(!workflows.some(w=>w.id===edit.id)&&workflows.length>=200)return box.notify('最多保存 200 条工作流',true)
    box.settingsChange({workflows:[{id:edit.id,steps:edit.steps,name:edit.name.trim()},...workflows.filter(w=>w.id!==edit.id)]})
    setEdit(undefined);box.notify('工作流已保存')
  }
  if(edit)return <div className="page enter">
    <div className="page-head"><button className="icon-btn" title="返回工作流" onClick={()=>setEdit(undefined)}><ArrowLeft size={18}/></button><h1>{workflows.find(w=>w.id===edit.id)?'编辑工作流':edit.incoming?'核对导入工作流':'新建工作流'}</h1><div className="grow"/><button className="btn primary" onClick={save}><Save size={15}/>保存工作流</button></div>
    <div className="panel flow-name"><label htmlFor="flow-name">工作流名称</label><input id="flow-name" placeholder="例如，批量调整图片" value={edit.name} maxLength={50} onChange={e=>setEdit({...edit,name:e.target.value})}/></div>
    {edit.incoming&&<div className="panel flow-notice" role="status">{reviewNote(edit)}</div>}
    {!edit.incoming&&<p className="hint">按顺序处理，只保留最后一步的结果。名称和参数保存在本机。</p>}
    <div className="flow-editor">{edit.steps.map((s,i)=>{
      const t=find(s.id),opened=current===i
      if(!t)return <div className="panel row" key={i}>原工具 {s.id} 不可用<button className="small-link" onClick={()=>update(edit.steps.filter((_,index)=>index!==i),-1)}>移除</button></div>
      return <article className="panel flow-step" key={s.id+i}>
        <div className="row">
          <button className="row-heading" onClick={()=>setCurrent(opened?-1:i)} aria-expanded={opened}><span className="seq">{i+1}</span><Emblem tool={t}/><span><strong>{t.name}</strong><small>{t.description}</small></span></button>
          {mismatch(edit.steps)===i&&<span className="status error">检查输入格式</span>}
          <div className="row-actions">
            <button className="icon-btn" title="上移" disabled={i===0} onClick={()=>update(move(edit.steps,i,i-1),i-1)}><ArrowUp size={15}/></button>
            <button className="icon-btn" title="下移" disabled={i===edit.steps.length-1} onClick={()=>update(move(edit.steps,i,i+1),i+1)}><ArrowDown size={15}/></button>
            <button className="icon-btn" title="移除步骤" onClick={()=>update(edit.steps.filter((_,index)=>index!==i),-1)}><Trash2 size={15}/></button>
            <button className="icon-btn" title="显示参数" onClick={()=>setCurrent(opened?-1:i)}>{opened?<ChevronDown size={18}/>:<ChevronRight size={18}/>}</button>
          </div>
        </div>
        {opened&&<div className="step-config">{t.fields?.length?<Fields fields={t.fields} values={s.options} update={options=>update(edit.steps.map((v,index)=>index===i?{...v,options}:v),i)}/>:<span className="muted">此步骤无需额外配置</span>}{t.hint&&<p className="hint">{t.hint}</p>}</div>}
      </article>
    })}</div>
    {edit.steps.length<16&&<div className="new-step">
      <Select label="选择工具" value={candidate} change={setCandidate} options={[{value:'',label:next.length?(previous?'选择可接收上一步结果的工具':'选择第一个工具'):'此步骤只能作为最后一步'},...next.map(t=>({value:t.id,label:categories[t.category][0]+' · '+t.name}))]}/>
      <button className="btn" disabled={!candidate} onClick={()=>update([...edit.steps,item(candidate)],edit.steps.length)}><Plus size={15}/>添加步骤</button>
    </div>}
  </div>
  const usable=presets.filter(([, ...ids])=>ids.every(id=>tools.find(t=>t.id===id))&&mismatch(ids.map(item))<0)
  return <div className="page enter">
    <PageHead title="工作流">
      <input type="file" accept=".json,application/json" aria-label="选择工作流 JSON" ref={picker} hidden onChange={e=>{
        const file=e.currentTarget.files?.[0];e.currentTarget.value=''
        if(file)void restore(file)
      }}/>
      <button className="btn" aria-label="导入工作流" onClick={()=>picker.current?.click()}><Upload size={15}/>导入</button>
      <button className="btn primary" aria-label="新建工作流" onClick={()=>start()}><Plus size={16}/>新建</button>
    </PageHead>
    {saved&&<div role="status" className="panel flow-notice"><span title={saved}>已保存 · {saved.split(/[\\/]/).pop()}</span><button className="small-link" onClick={()=>openFolder(saved.slice(0,saved.lastIndexOf('\\')+1))}>打开目录</button><button className="icon-btn" title="收起保存提示" onClick={()=>setSaved('')}><X size={15}/></button></div>}
    {sending&&<Modal label="导出工作流" close={()=>{if(!writing)setSending(undefined)}}>
      <h2>导出工作流</h2>
      <p>将「{sending.name}」保存为本地 JSON 副本。文件包含步骤和参数，包括水印、替换文字等。分享前请检查内容。</p>
      <div className="button-row"><button className="btn" disabled={writing} onClick={()=>setSending(undefined)}>取消</button><button className="btn primary" disabled={writing} onClick={()=>output(sending)}>{writing?'正在保存':'保存副本'}</button></div>
    </Modal>}
    {!!workflows.length&&<div className="rows">{workflows.map(w=>{
      const bad=mismatch(w.steps)>=0
      return <div className="panel row" key={w.id}>
        <div className="row-heading"><span className="glyph tone-teal"><WorkflowIcon size={21}/></span><span><strong>{w.name}</strong><small>{w.steps.map(s=>find(s.id)?.name??s.id).join('  →  ')}</small></span></div>
        {confirm===w.id?<div className="row-actions"><button className="btn" onClick={()=>setConfirm('')}>取消</button><button className="btn danger" onClick={()=>{box.settingsChange({workflows:workflows.filter(x=>x.id!==w.id)});setConfirm('')}}>确认删除</button></div>:<div className="row-actions">
          <button className="icon-btn" disabled={bad} title="导出工作流" onClick={()=>{box.notify('');setSending(w)}}><Download size={16}/></button>
          <button className="icon-btn" title="编辑工作流" onClick={()=>{setEdit(structuredClone(w));setCurrent(0);setCandidate('')}}><Pencil size={16}/></button>
          <button className="icon-btn" title="删除工作流" onClick={()=>setConfirm(w.id)}><Trash2 size={16}/></button>
          <button className="btn" disabled={bad} onClick={()=>run(w)}><Play size={14}/>{bad?'工具不可用':'使用'}</button>
        </div>}
      </div>
    })}</div>}
    {!!usable.length&&<><Section title="模板"/><div className="presets">{usable.map(([name,...ids])=><button key={name} className="panel preset" title={ids.map(id=>find(id)!.name).join(' → ')} onClick={()=>start(name,ids)}>
      <div className="preset-icons">{ids.map((id,i)=><span key={id}>{i>0&&<ArrowRight size={16}/>}<Emblem tool={find(id)!}/></span>)}</div>
      <strong>{name}</strong><span className="grow"/><ChevronRight size={15}/>
    </button>)}</div></>}
  </div>
}
