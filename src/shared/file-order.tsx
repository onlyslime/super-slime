import {useLayoutEffect,useRef,useState} from 'react'
import {ArrowDownAZ,ArrowDownUp,Undo2} from 'lucide-react'

const names=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
type History<T>={current:T[];previous:T[][]}

// Only keep references to this selection. A picker, a drop, or a clear
// replaces the array from outside and must invalidate the undo stack.
export function useFileOrder<T extends {name:string}>(files:T[],update:(next:T[])=>void){
  const [history,remember]=useState<History<T>>()
  const list=useRef<HTMLDivElement>(null)
  const previous=history?.current===files?history.previous:[]
  useLayoutEffect(()=>{
    if(history&&history.current!==files)remember(undefined)
  },[history,files])
  const change=(next:T[])=>{
    if(next.length===files.length&&next.every((item,i)=>item===files[i]))return
    remember({current:next,previous:[files,...previous.slice(0,9)]})
    update(next)
  }
  const undo=()=>{
    if(!previous.length)return
    const [current,...rest]=previous
    remember(rest.length?{current,previous:rest}:undefined)
    update(current)
  }
  const reorder=(next:T[])=>{
    list.current?.scrollTo(0,0)
    change(next)
  }
  const controls=(files.length>1||previous.length>0)&&<div className="file-order" role="group" aria-label="文件顺序">
    {files.length>1&&<>
      <button type="button" onClick={()=>reorder([...files].sort((a,b)=>names.compare(a.name,b.name)))}><ArrowDownAZ size={15}/>按名称排序</button>
      <button type="button" onClick={()=>reorder([...files].reverse())}><ArrowDownUp size={15}/>倒序</button>
    </>}
    <button type="button" disabled={!previous.length} onClick={undo} title="撤销列表中的上一次排序或移除"><Undo2 size={15}/>撤销</button>
  </div>
  return {list,controls,change}
}
