import {useLayoutEffect,useRef,type ReactNode} from 'react'

/** Native top layer keeps the page inert and returns focus to the opener. Put the safe action first. */
export function Modal({label,close,children,variant=''}:{label:string;close:()=>void;children:ReactNode;variant?:string}){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog ref={ref} className={'modal '+variant} aria-label={label} aria-modal="true"
    onCancel={e=>{e.preventDefault();close()}}
    onKeyDown={e=>{
      e.stopPropagation()
      if(e.ctrlKey&&['k','o','f','enter'].includes(e.key.toLowerCase())||e.altKey&&e.key==='ArrowLeft')e.preventDefault()
    }}
    onDragEnter={e=>{e.preventDefault();e.stopPropagation()}}
    onDragOver={e=>{e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='none'}}
    onDrop={e=>{e.preventDefault();e.stopPropagation()}}
  >{children}</dialog>
}
