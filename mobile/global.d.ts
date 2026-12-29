declare module 'super-slime:mobile-tools' {
  const tools:import('./plugin.js').MobileTool[]
  export default tools
  export const tokens:Record<string,string[]>
  export const icons:Record<string,import('lucide-react').LucideIcon>
}
declare module 'super-slime:mobile-index' {
  export const assets:Record<string,import('./cache.js').Asset>
  export const version:string
  export const builtinReader:{main:string;worker:string}|null
}
declare module '*.svg' {const url:string;export default url}
interface Window {
  SuperSlimeAndroid?: {
    saveBase64(name:string,mime:string,base64:string):boolean
    beginSave?(name:string,mime:string,size:number):string
    appendSave?(id:string,base64:string):boolean
    finishSave?(id:string):boolean
    abortSave?(id:string):boolean
    copyText(text:string):boolean
    requestPaste():boolean
  }
  superSlimeBack?:()=>boolean
  __slimeVendor:(name:string)=>unknown
}
