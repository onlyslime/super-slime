import {useEffect,useState} from 'react'
import {LoaderCircle} from 'lucide-react'
import {call,message} from './bridge.js'
import Formula from './formula.js'

interface Font {family:string;style:string;weight:string;data:string}
let ready=false
let initializing:Promise<void>|undefined
async function load(){
  const files=await call<Font[]>('formula.fonts')
  const faces=await Promise.all(files.map(({data,family,style,weight})=>{
    const body=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
    return new FontFace(family,body,{style,weight}).load()
  }))
  for(const face of faces)document.fonts.add(face)
  ready=true
}

// The WebView has no network access. Only the local service can provide the
// pinned files. Non-online editions use their existing local CSS font faces.
export default function DesktopFormula({markup}:{markup?:string}) {
  const [loaded,setLoaded]=useState(ready)
  const [error,report]=useState('')
  useEffect(()=>{
    if(loaded)return
    let active=true
    initializing??=load().finally(()=>{initializing=undefined})
    initializing.then(()=>{if(active)setLoaded(true)},e=>{if(active)report(message(e))})
    return()=>{active=false}
  },[loaded])
  if(error)return <p className="inline-error" role="alert">{error}</p>
  return loaded?<Formula markup={markup}/>:<LoaderCircle size={19} className="spin" aria-label="正在排版"/>
}
