import {useEffect,useRef,useState} from 'react'
import type {Tool} from '../shared/plugin.js'
import {headerMismatch} from '../shared/signatures.js'
import {call,choose,message,type FileInfo} from './bridge.js'

export function chooseInputs(tool:Tool,folder=tool.input==='folder'){
  return choose(tool.extensions,tool.maxFiles!==1&&tool.input!=='folder',folder)
}

export function addFiles(current:FileInfo[],items:FileInfo[]){
  const paths=new Map(current.map((f,i)=>[f.path,i]))
  const next=current.slice()
  let restored=false
  for(const item of items){
    const index=paths.get(item.path)
    if(index!==undefined){
      if(next[index].missing&&!item.missing){next[index]=item;restored=true}
      continue
    }
    paths.set(item.path,next.length)
    next.push(item)
  }
  if(next.length>5000)throw Error('单次最多选择 5000 项，请分批处理')
  return !restored&&next.length===current.length?current:next
}

// Read a bounded prefix only after a specific file tool was selected. File
// recommendation, the rest of the catalog and general utilities never read it.
const known=/^(?:pdf|png|jpe?g|jfif|gif|webp|mkv|webm|mp4|m4a|m4v|mov|wav|avi)$/i
function eligible(tool:Tool,file:FileInfo){
  if(file.folder||!known.test(file.extension))return false
  return ['pdf','image','video','audio'].includes(tool.category)||
    tool.category==='document'&&file.extension==='pdf'
}
export function useHeaders(tool:Tool,files:FileInfo[],enabled:boolean) {
  const approved=useRef(new WeakSet<FileInfo>())
  const [failure,setFailure]=useState<{files:FileInfo[],error:string}>()
  const error=files===failure?.files?failure.error:''
  const [,refresh]=useState(0)
  const needs=(f:FileInfo)=>eligible(tool,f)&&!approved.current.has(f)
  const checking=enabled&&!error&&files.some(needs)
  // An additional input does not invalidate an existing download.
  const first=checking&&!files.some(file=>approved.current.has(file))
  useEffect(()=>{
    if(!checking)return
    let active=true
    const inspect=async()=>{
      const batch=files.filter(needs)
      for(let i=0;i<batch.length&&active;i+=32){
        const items=batch.slice(i,i+32)
        const headers=await call<string[]>('native.headers',{files:items.map(f=>f.path)})
        if(!active)return
        if(headers.length!==items.length)throw Error('无法读取所选文件')
        for(const [j,item] of items.entries()){
          const bytes=Uint8Array.from(atob(headers[j]),c=>c.charCodeAt(0))
          const issue=headerMismatch(item.extension,bytes)
          if(issue)throw Error(issue+'，请更换「'+item.name+'」')
          approved.current.add(item)
        }
      }
      if(active){setFailure(undefined);refresh(n=>n+1)}
    }
    void inspect().catch(e=>{if(active)setFailure({files,error:message(e)})})
    return()=>{active=false}
  },[files,checking,tool.id])
  return {error,checking,first}
}
