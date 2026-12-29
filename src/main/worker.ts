import { join } from 'node:path'
import { mkdir,stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { executeStep } from './execution.js'
import type { Plugin, Result } from '../shared/plugin.js'
import type { InternalJob, WorkerMessage } from '../shared/types.js'
import { dependencies } from '../shared/dependencies.js'
import { pinLibraries } from './library-resolver.js'

const lifecycle = new AbortController()
function report(data:WorkerMessage) {
  if(process.connected) process.send?.(data)
}
// Only a pack preprocessed by our build invokes this callback. The parent resolves
// every module name against the executable's pinned library before replying.
let sequence=0,currentStep=0
const requests=new Map<number,{ok:(v:any)=>void;fail:(e:Error)=>void}>()
async function loadFeature(part:string) {
  const request=++sequence
  return new Promise((ok,fail)=>{
    requests.set(request,{ok,fail})
    report({kind:'load',request,part,step:currentStep})
  })
}
Object.defineProperty(globalThis,'__slimeLoad',{value:loadFeature})
async function resultDetails(result:Result,job:InternalJob){
  if(!result.files?.length)return
  const files=result.files.slice(0,100)
  result.fileSizes=await Promise.all(files.map(async file=>{
    const s=await stat(file).catch(()=>null)
    return s?.isFile()?s.size:null
  }))
  // Reuse an already installed native codec only for supported raster outputs.
  // A thumbnail will never pull in a new dependency or block a successful job.
  if(result.image||!job.engines.sharp||!(/\.(?:jpe?g|png|webp|avif|tiff?|gif)$/i).test(files[0]))return
  try{
    const sharp=createRequire(import.meta.url)('sharp') as typeof import('sharp').default
    const image=sharp(files[0],{limitInputPixels:64_000_000,pages:1})
    const meta=await image.metadata()
    const body=await image.rotate().resize(760,480,{fit:'inside',withoutEnlargement:true}).webp({quality:80}).toBuffer()
    if(body.length<=512*1024){
      result.image='data:image/webp;base64,'+body.toString('base64')
      result.previewSize={width:meta.width,height:meta.pageHeight||meta.height}
    }
  }catch{/* Preserve a valid output if the preview cannot be prepared. */}
}
async function run(job:InternalJob):Promise<Result> {
  if(job.modules){
    pinLibraries(job.engines)
    // require.resolve is independent of synchronous resolve hooks.
    Object.defineProperty(globalThis,'__slimePdfEntry',{value:job.engines.pdfjs??''})
  }
  let files=job.files, text=job.text, result:Result={}
  const n=job.steps.length,offset=job.offset??0,total=job.total??n
  let last=0
  for (let i=0;i<n;i++) {
    currentStep=i
    const step=job.steps[i], group=job.groups[i]
    if(!/^[a-z0-9_-]+$/.test(group)) throw new Error('无法加载工具组')
    const file=job.modules?pathToFileURL(job.modules[i]):new URL('./plugins/'+group+'.mjs',import.meta.url)
    const mod=await import(file.href) as {default:Plugin[]}
    const plugin=mod.default.find(p=>p.id===step.id)
    if(!plugin) throw new Error('工具未安装')
    for(const id of dependencies(plugin,step.options,files)) {
      if(!job.engines[id]) throw new Error('缺少组件 '+id+'，请在「设置 → 组件」安装或配置后再试')
    }
    const temp=join(job.temp,'work-'+i), out=i===n-1 ? job.out : join(job.temp,'output-'+i)
    await mkdir(temp,{recursive:true})
    await mkdir(out,{recursive:true})
    const prefix=total>1?'第 '+(offset+i+1)+' / '+total+' 步 · '+plugin.name:''
    report({kind:'log',message:prefix||'运行 '+plugin.name})
    report({kind:'progress',fraction:(offset+i)/total,message:prefix||'正在处理'})
    result=await executeStep(plugin,{files,text,options:step.options,engines:job.engines},out,temp,{
      signal:lifecycle.signal,
      progress(fraction,message){
        const now=Date.now()
        if(fraction<1&&now-last<85) return
        last=now
        report({kind:'progress',fraction:(offset+i+fraction)/total,message:[prefix,message].filter(Boolean).join(' · ')})
      },
      log(message){ report({kind:'log',message:String(message).slice(0,1000)}) },
      child(pid,alive){ report({kind:'child',pid,alive}) }
    })
    files=result.files??[]
    text=result.text??result.markdown??''
    if(i<n-1 && !files.length && !text) throw new Error(plugin.name+' 没有可传递给下一步的输出')
  }
  if(offset+n<total)return result
  if(total>1&&result.summary)result.summary=result.summary.replace('较原文件','较上一步')
  await resultDetails(result,job)
  return result
}
let started=false
process.on('disconnect',()=>{lifecycle.abort();setTimeout(()=>process.exit(0),250).unref()})
process.on('message',(msg:{type:string;job:InternalJob;request:number;file?:string;reason?:string})=>{
  if(msg.type==='module'){
    const request=requests.get(msg.request)
    requests.delete(msg.request)
    if(!request)return
    if(!msg.file)return request.fail(new Error(msg.reason||'模块获取失败'))
    void import(pathToFileURL(msg.file).href).then(request.ok,request.fail)
    return
  }
  if(msg.type==='cancel') {lifecycle.abort();return}
  if(started||msg.type!=='run') return
  started=true
  run(msg.job).then(result=>report({kind:'complete',result})).catch(error=>{
    report({kind:'error',message:error instanceof Error ? error.message : String(error)})
  })
})
