import {useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react'
import {ChevronDown,Plus,Search,X} from 'lucide-react'
import {catalogGroups,groupOf,groups} from './catalog.js'
import {makeToolSearch,searchOptions} from './search.js'
import {compatible,outputExtension,type Step} from './types.js'
import type {Tool,Options} from './plugin.js'
import type {WorkflowDraft} from './workflow-file.js'

// A partially filled workflow can contain local paths or private text.
// Keep one edited copy in the current window, separate from saved workflows.
export function useWorkflowEditor(){
  const [draft,edit]=useState<WorkflowDraft>()
  const [unfinished,keep]=useState<WorkflowDraft>()
  const [replacement,confirm]=useState<WorkflowDraft|'discard'>()
  const [current,show]=useState(0)
  const begin=(next:WorkflowDraft)=>{
    if(unfinished&&unfinished.id!==next.id){confirm(next);return}
    if(!unfinished)show(0)
    edit(unfinished??next)
    confirm(undefined)
  }
  const change=(value:WorkflowDraft)=>{
    edit(value)
    keep(value)
  }
  const pause=()=>{
    edit(undefined)
    confirm(undefined)
  }
  const finish=()=>{
    pause()
    keep(undefined)
  }
  const discard=()=>{
    finish()
    if(replacement&&replacement!=='discard'){
      show(0)
      edit(replacement)
    }
  }
  return {draft,unfinished,replacement,current,show,begin,change,pause,finish,confirm,discard}
}
export type WorkflowEditor=ReturnType<typeof useWorkflowEditor>

export function WorkflowResume({editor}:{editor:WorkflowEditor}){
  const {unfinished,replacement}=editor
  const panel=useRef<HTMLElement>(null)
  useLayoutEffect(()=>{
    if(!replacement)return
    panel.current?.scrollIntoView({block:'nearest'})
    panel.current?.querySelector('button')?.focus({preventScroll:true})
  },[replacement])
  if(!unfinished)return null
  return <section className="flow-resume panel" ref={panel} aria-label="未保存的工作流">
    <div>
      <strong>{unfinished.name.trim()||'未命名工作流'} · {unfinished.steps.length} 步</strong>
      <small role="status">{replacement?replacement==='discard'?'丢弃这次修改？':'继续打开其他工作流会丢弃这次修改。':'尚未保存，仅在本次打开期间保留'}</small>
    </div>
    {replacement?<div className="flow-options">
      <button onClick={()=>editor.confirm(undefined)}>取消</button>
      <button className="flow-discard" onClick={editor.discard}>{replacement==='discard'?'确认丢弃':'丢弃并继续'}</button>
    </div>:<div className="flow-options">
      <button onClick={()=>editor.confirm('discard')}>丢弃</button>
      <button className="flow-resume-action" onClick={()=>editor.begin(unfinished)}>继续编辑</button>
    </div>}
  </section>
}

export function connectionIssue(steps:Step[],tools:Tool[],catalog=tools){
  let previous:Tool|undefined
  for(const [index,step] of steps.entries()){
    const tool=tools.find(t=>t.id===step.id)
    if(!tool){
      const name=catalog.find(t=>t.id===step.id)?.name
      return {index,unavailable:true,detail:name?'「'+name+'」已停用，请启用或移除这一步':'工具不可用，请移除这一步'}
    }
    if(previous&&!compatible(previous,tool,steps[index-1].options)){
      const format=outputExtension(previous,steps[index-1].options)
      const result=format?' '+format.toUpperCase()+' 文件':'上一步的结果'
      return {index,unavailable:false,detail:'「'+tool.name+'」无法接收'+result+'，请调整第 '+index+' 步或更换本步工具'}
    }
    previous=tool
  }
}

export function stepInputIssue<T extends Tool>(steps:Step[],tools:T[],check:(tool:T,options:Options)=>Options){
  for(const [index,step] of steps.entries()){
    const tool=tools.find(t=>t.id===step.id)
    if(!tool)continue
    try{
      const values=check(tool,step.options)
      for(const field of tool.fields??[]){
        const value=values[field.key]
        if(field.type==='number'&&field.step===1&&typeof value==='number'&&!Number.isSafeInteger(value))
          return {index,detail:'「'+field.label+'」需要整数'}
      }
    }
    catch(e){
      const detail=e instanceof Error?e.message:'请检查步骤参数'
      const number=tool.fields?.find(f=>f.type==='number'&&detail.includes('「'+f.label+'」'))
      if(number?.min!=null&&number.max!=null)
        return {index,detail:'「'+number.label+'」请填写 '+number.min+' 至 '+number.max+' 之间的'+(number.step===1?'整数':'数字')}
      return {index,detail}
    }
  }
}

export function revealStep(index:number){
  requestAnimationFrame(()=>document.getElementById('flow-step-'+index)?.scrollIntoView({block:'start'}))
}

interface PickerProps<T extends Tool>{
  tools:T[]
  spellings:Record<string,string[]>
  count:number
  limit:number
  add:(tool:T,preset:Options)=>void
}
export function StepPicker<T extends Tool>({tools,spellings,count,limit,add}:PickerProps<T>){
  const [query,type]=useState('')
  const [open,expand]=useState(false)
  const [index,point]=useState(0)
  const field=useRef<HTMLInputElement>(null)
  const panel=useRef<HTMLDivElement>(null)
  const search=useMemo(()=>makeToolSearch(catalogGroups(tools).flatMap(g=>g.tools),spellings),[tools,spellings])
  const results=useMemo(()=>search(query),[search,query])
  const active=Math.min(index,results.length-1)
  const close=()=>{expand(false);point(0);type('')}
  const choose=(tool:T)=>{
    field.current?.blur()
    close()
    add(tool,searchOptions(tool,query))
    revealStep(count)
  }
  useLayoutEffect(()=>{
    if(!open)return
    // A phone keyboard resizes the view after the focus event.
    const reveal=()=>panel.current?.scrollIntoView({block:'nearest'})
    reveal()
    window.addEventListener('resize',reveal)
    window.visualViewport?.addEventListener('resize',reveal)
    return ()=>{
      window.removeEventListener('resize',reveal)
      window.visualViewport?.removeEventListener('resize',reveal)
    }
  },[open,results.length])
  useEffect(()=>{
    if(open)panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'})
  },[active,open,query])
  const keydown=(e:KeyboardEvent<HTMLInputElement>)=>{
    if(e.nativeEvent.isComposing||e.keyCode===229||e.ctrlKey||e.metaKey||e.altKey)return
    if(e.key==='Escape'){
      e.stopPropagation();e.preventDefault();field.current?.blur();close()
    }else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      if(results.length)point((active+(e.key==='ArrowDown'?1:-1)+results.length)%results.length)
    }else if(e.key==='Enter'){
      e.preventDefault()
      if(!e.repeat&&results[active])choose(results[active])
    }
  }
  const label=count?'添加下一步':'添加第一步'
  if(count>=limit)return <p className="step-limit">已达到 {limit} 步上限</p>
  if(!tools.length)return <p className="step-limit">{count?'没有工具可以接收这一步的输出。可调整输出格式或将它作为最后一步。':'暂无可用工具'}</p>
  return <div className="step-picker" ref={panel} onBlur={e=>{
    if(!e.currentTarget.contains(e.relatedTarget)){expand(false);point(0)}
  }}>
    <div className="step-field" onClick={()=>field.current?.focus()}>
      <Search size={17}/>
      <input ref={field} type="text" role="combobox" aria-label={label} aria-expanded={open}
        aria-controls={open?'step-options':undefined} aria-autocomplete="list"
        aria-activedescendant={open&&active>=0?'step-choice-'+active:undefined}
        autoComplete="off" spellCheck={false} value={query} placeholder={label+'，搜索名称或拼音'}
        onChange={e=>{type(e.target.value);point(0);expand(true)}} onFocus={()=>expand(true)} onKeyDown={keydown}/>
      {query?<button type="button" aria-label="清空步骤搜索" onMouseDown={e=>e.preventDefault()} onClick={()=>{type('');point(0)}}><X size={16}/></button>:
        <><small>{tools.length} 项</small><ChevronDown size={16}/></>}
    </div>
    {open&&<div className="step-results" id="step-options" role="listbox" aria-label="可添加的工具">
      {results.map((t,i)=><button type="button" id={'step-choice-'+i} key={t.id} data-step-tool={t.id}
        role="option" aria-selected={active===i} tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>choose(t)}>
        <span>{t.name}</span><small>{groups[groupOf(t)]}</small><Plus size={16}/>
      </button>)}
      {!results.length&&<p role="status">{count?'没有匹配的可用工具，请检查上一步的输出格式或换个关键词':'没有匹配的工具，请换个关键词'}</p>}
    </div>}
  </div>
}
