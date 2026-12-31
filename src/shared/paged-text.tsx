import type {Result} from './plugin.js'
import {useMemo,useState,useRef,useLayoutEffect,type TextareaHTMLAttributes} from 'react'
import {ChevronLeft,ChevronRight} from 'lucide-react'
import {textPages,previewLines,previewUnits} from './text-pages.js'

function usePages(text:string){
  const cuts=useMemo(()=>textPages(text),[text])
  const [index,turn]=useState(0)
  useLayoutEffect(()=>turn(0),[text])
  const page=Math.min(cuts.length-1,index)
  return {cuts,page,turn,part:cuts.length>1?text.slice(cuts[page],cuts[page+1]):text}
}

function Pages({total,page,turn,toggle,group='结果'}:{total:number;page:number;turn:(n:number)=>void;toggle?:()=>void;group?:string}){
  return <div className="text-pager" role="group" aria-label={group+'分页'}>
    <span className="pager-label" title={toggle?'仅预览当前页，开始处理时使用完整输入':'仅预览当前页，复制和另存均使用完整结果'}>{toggle?'处理全文':'分页预览'}</span>
    <button type="button" aria-label={group+'上一页'} disabled={!page} onClick={()=>turn(page-1)}><ChevronLeft size={16}/></button>
    <select value={page} aria-label={group+'页码'} onChange={e=>turn(Number(e.target.value))}>
      {Array.from({length:total},(_,i)=><option key={i} value={i}>{i+1} / {total}</option>)}
    </select>
    <button type="button" aria-label={group+'下一页'} disabled={page+1>=total} onClick={()=>turn(page+1)}><ChevronRight size={16}/></button>
    {toggle&&<button type="button" className="pager-edit" onClick={toggle}>编辑全文</button>}
  </div>
}
type InputProps=Omit<TextareaHTMLAttributes<HTMLTextAreaElement>,'value'|'onChange'> & {
  value:string
  update:(value:string)=>void
  jsonError?:string
}
export function TextInput({value,update,jsonError,...props}:InputProps){
  const {page,cuts,part,turn}=usePages(value)
  const [editing,edit]=useState(false)
  const el=useRef<HTMLTextAreaElement>(null)
  const paged=cuts.length>1&&!editing
  useLayoutEffect(()=>{
    if(cuts.length===1)edit(false)
  },[cuts])
  useLayoutEffect(()=>{
    const node=el.current
    if(paged||!node)return
    // Chromium can emit an input event per line on a large insertion. Handle
    // this one operation in memory before it mutates the textarea's layout.
    const bulk=(e:InputEvent)=>{
      if(!e.cancelable||e.isComposing||node.disabled||node.readOnly||
        !['insertText','insertFromPaste'].includes(e.inputType))return
      const data=e.data??e.dataTransfer?.getData('text/plain')
      if(!data||data.length<=previewLines)return
      const text=data.replace(/\r\n?/g,'\n')
      const start=node.selectionStart,end=node.selectionEnd
      const next=node.value.slice(0,start)+text+node.value.slice(end)
      if(next.length<=previewUnits&&textPages(next).length===1)return
      e.preventDefault()
      if(start===0&&end===node.value.length)edit(false)
      update(next)
      requestAnimationFrame(()=>{
        if(node===el.current&&node.value===next)node.setSelectionRange(start+text.length,start+text.length)
      })
    }
    node.addEventListener('beforeinput',bulk)
    return ()=>node.removeEventListener('beforeinput',bulk)
  },[paged,update])
  const group=props['aria-label']==='输入内容'?'输入':props['aria-label']??'输入'
  const focusAt=(caret:number)=>{
    if(paged)edit(true)
    requestAnimationFrame(()=>{
      const node=el.current
      if(!node)return
      node.setSelectionRange(caret,caret)
      node.focus()
      node.scrollIntoView({block:'nearest'})
    })
  }
  // Textareas normalize CR and CRLF to LF. The JSON reader also skips a
  // leading BOM. Translate the reported position without rewriting the input.
  const showAll=()=>focusAt(value.slice(0,cuts[page]).replace(/\r\n/g,'\n').length)
  const location=jsonError&&/JSON 第 (\d+) 行第 (\d+) 列附近有误/.exec(jsonError)
  const locate=()=>{
    if(!location)return
    const text=value.replace(/\r\n?/g,'\n')
    let start=text.charCodeAt(0)===0xfeff?1:0
    for(let line=1;line<Number(location[1]);line++){
      const end=text.indexOf('\n',start)
      if(end<0)return
      start=end+1
    }
    focusAt(start+Number(location[2])-1)
  }
  return <>
    {location&&<button type="button" className="text-location" aria-label="定位错误" onClick={locate}>
      第 {location[1]} 行第 {location[2]} 列附近有误 <b>定位错误</b>
    </button>}
    {paged?<Pages total={cuts.length} page={page} turn={turn} toggle={showAll} group={group}/>:editing&&cuts.length>1?
      <div className="text-pager"><span>正在编辑全文</span><button type="button" className="pager-edit" onClick={()=>edit(false)}>分页预览</button></div>:null}
    <textarea {...props} key={paged?page:-1} ref={el} readOnly={paged} value={paged?part:value}
      onChange={e=>{
        if(paged)return
        const next=e.currentTarget.value
        // Don't interrupt someone typing or composing through a page boundary.
        // An atomic large paste/import can immediately use a read-only preview.
        if(!editing&&next.length>previewLines&&Math.abs(next.length-value.length)<1024)edit(true)
        update(next)
      }}/>
  </>
}

type Diff=NonNullable<Result['diff']>
export function ComparedText({diff,className}:{diff:Diff;className:string}){
  const text=useMemo(()=>diff.map(p=>p.value).join(''),[diff])
  return <TextResult text={text} className={className} diff={diff}/>
}
function changes(diff:Diff,start:number,end:number){
  let offset=0
  const visible=[]
  for(const [i,part] of diff.entries()){
    const from=offset
    offset+=part.value.length
    if(from>=end)break
    if(offset>start)visible.push(<span key={i} className={part.kind}>{part.value.slice(Math.max(start-from,0),end-from)}</span>)
  }
  return visible
}
export function TextResult({text,className,diff}:{text:string;className:string;diff?:Diff}){
  const {page,cuts,part,turn}=usePages(text)
  const el=useRef<HTMLPreElement>(null)
  const change=(next:number)=>{
    turn(next)
    // Desktop scrolls the enclosing result panel. Mobile scrolls the pre itself.
    el.current?.closest('.result-body')?.scrollTo({top:0})
  }
  return <>
    {cuts.length>1&&<Pages total={cuts.length} page={page} turn={change}/>}
    <pre ref={el} key={page} className={className}>{diff?changes(diff,cuts[page],cuts[page]+part.length):part}</pre>
  </>
}
