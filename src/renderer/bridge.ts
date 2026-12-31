import type { Boot, Task } from '../shared/types.js'
import {preferences} from '../shared/preferences.js'
import { QuickQueue } from './quick-queue.js'
let quick:QuickQueue|undefined
interface Host {
  postMessage(data:unknown):void
  postMessageWithAdditionalObjects(data:unknown,objects:File[]):void
  addEventListener(name:'message',callback:(e:MessageEvent)=>void):void
}
const api=(window as unknown as {chrome:{webview:Host}}).chrome.webview
const pending=new Map<string,{resolve:(v:any)=>void;reject:(e:Error)=>void}>()
const events=new EventTarget()
api.addEventListener('message',({data})=>{
  if(data.event){events.dispatchEvent(new CustomEvent(data.event,{detail:data.data}));return}
  const entry=pending.get(data.id)
  if(!entry)return
  pending.delete(data.id)
  if(data.error)entry.reject(new Error(data.error))
  else entry.resolve(data.result)
})
let seq=0
export async function call<T=unknown>(method:string,params:unknown={},files?:File[]):Promise<T> {
  const handled=quick?.intercept(method,params)
  if(handled)return handled as Promise<T>
  const value=await send<T>(method,params,files)
  if(method==='boot'){
    const boot=value as Boot
    boot.settings=preferences(boot.settings)
    quick=new QuickQueue(boot,task=>events.dispatchEvent(new CustomEvent('task',{detail:task})))
    boot.tasks=quick.merge(boot.tasks)
  }
  if(method==='clear')quick?.clear()
  if(quick&&(method==='clear'||method==='list'))return quick.merge(value as Task[]) as T
  return value
}
function send<T>(method:string,params:unknown,files?:File[]):Promise<T> {
  const id=String(++seq)
  return new Promise((resolve,reject)=>{
    pending.set(id,{resolve,reject})
    try{
      const data={id,method,params}
      if(files) api.postMessageWithAdditionalObjects(data,files)
      else api.postMessage(data)
    }catch(e){pending.delete(id);reject(e)}
  })
}
export function on<T>(event:string,handle:(x:T)=>void) {
  const listener=(e:Event)=>handle((e as CustomEvent).detail)
  events.addEventListener(event,listener)
  return ()=>events.removeEventListener(event,listener)
}
export const windowAction=(action:string,edge?:number)=>call('native.window',{action,edge})
export const choose=(extensions:string[]=[],multiple=true,folder=false)=>call<string[]>('native.choose',{extensions:extensions.join(','),multiple,folder})
export const openFolder=(path:string)=>call('native.folder',{path})
export const copy=(text:string)=>call('native.copy',{text})
export type FileInfo={path:string;name:string;size:number;extension:string;folder:boolean;missing?:boolean}
export const describe=(files:string[])=>call<FileInfo[]>('describe',{files})
export const bytes=(size:number)=>size>=1024**3?(size/1024**3).toFixed(2)+' GB':size>=1024**2?(size/1024**2).toFixed(1)+' MB':size>=1024?(size/1024).toFixed(1)+' KB':size+' B'
export const fileName=(path:string)=>path.split(/[/\\]/).pop()??path
export function message(e:unknown){return e instanceof Error?e.message:String(e)}
