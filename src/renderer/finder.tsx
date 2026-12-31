import {useRef,useState,type KeyboardEvent,type RefObject} from 'react'
import {CornerDownLeft,Search,X} from 'lucide-react'
import {categories,Emblem,useSearch} from './catalog.js'
import type {Tool} from '../shared/plugin.js'

// In a workspace the search field is a transient tool switcher. Filtering never
// navigates, discards the current input, or loads a candidate's dependencies.
export function Finder({field,tools,picks,choose}:{field:RefObject<HTMLInputElement|null>;tools:Tool[];picks:Tool[];choose:(tool:Tool,query:string)=>void}){
  const [text,setText]=useState('')
  const [open,show]=useState(false)
  const [cursor,point]=useState(0)
  const previous=useRef<HTMLElement|null>(null)
  const list=useRef<HTMLDivElement>(null)
  const results=useSearch(tools,text)
  const items=text.trim()?results:picks
  const active=Math.min(cursor,items.length-1)
  const change=(next:string)=>{
    setText(next);point(0)
    list.current?.scrollTo({top:0})
  }
  const close=()=>{show(false);change('')}
  const escape=()=>{
    field.current?.blur()
    if(previous.current?.isConnected)previous.current.focus({preventScroll:true})
    close()
  }
  const select=(tool:Tool)=>{
    close()
    field.current?.blur()
    choose(tool,text)
  }
  const keydown=(e:KeyboardEvent<HTMLInputElement>)=>{
    if(e.nativeEvent.isComposing||e.keyCode===229)return
    if(e.repeat&&(e.key==='Escape'||e.key==='Enter'||e.altKey&&e.key==='ArrowLeft')){
      e.preventDefault();e.stopPropagation();return
    }
    if(e.key==='Escape'||(e.altKey&&e.key==='ArrowLeft')){
      e.preventDefault();e.stopPropagation();escape()
    }else if(e.key==='Enter'){
      e.preventDefault();e.stopPropagation()
      if(items[active]&&!e.ctrlKey&&!e.altKey)select(items[active])
    }else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
      e.preventDefault();e.stopPropagation()
      if(!items.length)return
      const next=(active+(e.key==='ArrowUp'?-1:1)+items.length)%items.length
      point(next)
      requestAnimationFrame(()=>document.getElementById('candidate-'+next)?.scrollIntoView({block:'nearest'}))
    }
  }
  return <div className="search finder" onClick={e=>{if(e.target===e.currentTarget)field.current?.focus()}}>
    <Search size={17} strokeWidth={2}/>
    <input ref={field} role="combobox" aria-label="全局搜索" aria-autocomplete="list" aria-expanded={open} aria-controls={open?'tool-options':undefined}
      aria-activedescendant={open&&active>=0?'candidate-'+active:undefined} spellCheck={false}
      title="切换工具 (Ctrl + K)" aria-keyshortcuts="Control+K Control+F" placeholder={open?'搜索并切换工具':undefined}
      value={text} onChange={e=>change(e.currentTarget.value)} onKeyDown={keydown}
      onFocus={e=>{previous.current=e.relatedTarget instanceof HTMLElement?e.relatedTarget:null;show(true)}} onBlur={close}/>
    {text?<button className="icon-btn" title="清除搜索" tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>change('')}><X size={15}/></button>:null}
    {open&&<aside className="finder-pop" onMouseDown={e=>e.preventDefault()}>
      <div ref={list} id="tool-options" role="listbox" aria-label="可切换的工具">
        {items.map((tool,index)=><div key={tool.id} data-tool={tool.id} role="presentation">
          <button id={'candidate-'+index} className="tool-link" role="option" aria-selected={index===active} tabIndex={-1}
            onClick={()=>select(tool)} type="button">
            <Emblem tool={tool} size={17}/><strong>{tool.name}</strong>
            <small>{categories[tool.category][0]}</small>{index===active&&<CornerDownLeft size={14}/>}
          </button></div>)}
      </div>
      {!items.length&&<p role="status">没有匹配的工具</p>}
    </aside>}
  </div>
}
