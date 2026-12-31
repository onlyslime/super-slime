import {useLayoutEffect,useRef,useState,type RefObject} from 'react'
import type {Value} from './plugin.js'

// A single slot belongs to the current app window. Never persist input, options,
// file handles or permissions. Restoring requires an explicit action.
export type TextMemory={id:string;text:string;other:string}|null
interface Props {
  memory:RefObject<TextMemory>
  id:string
  text:string
  other?:Value
  done:boolean
  restore:(text:string,other:string)=>void
}

export function DraftRecovery({memory,id,text,other,done,restore}:Props){
  const second=id==='document.diff'&&typeof other==='string'?other:''
  const allowed=id!=='system.clipboard'&&id!=='science.doi'
  const [saved,show]=useState(()=>allowed&&!text&&!second&&memory.current?.id===id?memory.current:null)
  const previous=useRef({text,second})
  const discard=()=>{
    if(memory.current?.id===id)memory.current=null
    show(null)
  }
  useLayoutEffect(()=>{
    if(!allowed)return
    const changed=text!==previous.current.text||second!==previous.current.second
    previous.current={text,second}
    if(done)return discard()
    // Opening a file or browsing through the tool must not replace a draft.
    if(!changed)return
    if(!text&&!second||text.length+second.length>2_000_000)return discard()
    memory.current={id,text,other:second}
    show(null)
  },[id,text,second,done,memory,allowed])
  if(!saved)return null
  return <div className="draft-recovery">
    <span>上次输入 · {(saved.text.length+saved.other.length).toLocaleString()} 字符</span>
    <button type="button" onClick={discard}>丢弃</button>
    <button type="button" onClick={()=>restore(saved.text,saved.other)}>恢复草稿</button>
  </div>
}
