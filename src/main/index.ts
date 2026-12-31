import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { sampler } from './resources.js'
import { basename, dirname, extname, join, resolve, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { Task, Settings, Job } from '../shared/types.js'
import { Profile } from './profile.js'
import { preferences } from '../shared/preferences.js'
import { Tasks, errorText, type RecordTool } from './tasks.js'
import { Engines } from './engines.js'
import { Features,checkRepository } from './features.js'
import { installPackage,removePackage } from './installer.js'
import { packages,archiveName } from './packages.js'
import { dependencies, nextInputs, phaseEnd, preparationOptions } from '../shared/dependencies.js'
import {validateOptions} from './execution.js'
import { allocator } from './execution.js'

const base=dirname(fileURLToPath(import.meta.url))
const root=process.env.SUPER_SLIME_DATA||join(homedir(),'.super-slime')
const defaultOutput=join(process.env.SUPER_SLIME_DOCUMENTS||join(homedir(),'Documents'),'super-slime')
mkdirSync(root,{recursive:true})
const profile=new Profile(root)
const manifest=JSON.parse(readFileSync(join(base,'tools.json'),'utf8')) as {tools:RecordTool[];version:string;development:boolean}
const tools=new Map(manifest.tools.map(t=>[t.id,t]))
const settings:Settings=preferences(profile.load('settings',{}))
function send(obj:unknown) {process.stdout.write(JSON.stringify(obj)+'\n')}
const engines=new Engines(root,()=>settings.paths,manifest.development)
const features=new Features(base,root,()=>settings.repository||'')
const preparations=new Map<string,AbortController>()
let installation:{id:string;controller:AbortController}|undefined
let transfer:Promise<unknown>|undefined
const jobs=new Tasks({
  tools,features,engines:()=>({...engines.resolve(),matte:join(base,'matte.exe')}),modulePath:()=>engines.modulePath(),disabled:()=>settings.disabled,defaultOutput:()=>settings.output||defaultOutput,
  async prepareLater(steps,files,signal,report){
    const safe=steps.map(s=>({id:s.id,options:preparationOptions(s.id,s.options)}))
    const ready=await prepare({steps:safe,files,request:randomUUID()},signal,report)
    send({event:'engineState',data:ready.engines})
  },
  event:({task})=>send({event:'task',data:task}),history:tasks=>profile.save('history',tasks)
},profile.load<Task[]>('history',[]).filter(t=>t&&typeof t.id==='string'&&typeof t.created==='number'))
const resources=sampler()
function configure(p:Partial<Settings>) {
  for(const key of ['disabled','favorites','recent'] as const) if (p[key]) {
    if(!Array.isArray(p[key])) throw new Error('配置格式有误')
    settings[key]=[...new Set(p[key].filter(id=>tools.has(id)))].slice(0,key==='recent'?24:1000)
  }
  if(p.theme&&['system','light','dark'].includes(p.theme)) settings.theme=p.theme
  if(p.scene==='classic'||p.scene==='ink')settings.scene=p.scene
  if(typeof p.repository==='string')settings.repository=checkRepository(p.repository.trim())
  if(typeof p.engineFolder==='string'){
    if(p.engineFolder&&(!isAbsolute(p.engineFolder)||p.engineFolder.startsWith('\\\\')))throw Error('请选择本地组件缓存目录')
    settings.engineFolder=p.engineFolder
  }
  if(p.layout==='grid'||p.layout==='list') settings.layout=p.layout
  if(typeof p.output==='string') {
    if(p.output&&(!isAbsolute(p.output)||p.output.startsWith('\\\\'))) throw new Error('请指定本地目录')
    settings.output=p.output
  }
  if(typeof p.tray==='boolean') settings.tray=p.tray
  if(typeof p.hotkey==='boolean') settings.hotkey=p.hotkey
  if(typeof p.zoom==='number'&&p.zoom>=.75&&p.zoom<=1.5) settings.zoom=p.zoom
  if(p.workflows) {
    if(!Array.isArray(p.workflows)||p.workflows.length>200||p.workflows.some(w=>!w?.name?.trim()||!Array.isArray(w.steps)||w.steps.length<2||w.steps.length>16||w.steps.some(s=>!tools.has(s.id)))) throw new Error('工作流应包含 2 到 16 个有效步骤')
    if(p.workflows.some(w=>w.steps.some(s=>tools.get(s.id)?.category==='system'||s.id==='science.doi')))throw new Error('请单独运行需要确认的工具')
    settings.workflows=p.workflows
  }
  if(p.config&&typeof p.config==='object') {settings.config=p.config;delete settings.config['system.windows'];delete settings.config['science.doi']}
  profile.save('settings',settings)
  return settings
}
function offlineAssets(id:string) {
  const folder=settings.engineFolder
  if(folder&&isAbsolute(folder)&&!folder.startsWith('\\\\')&&packages[id].assets.every(a=>existsSync(join(folder,archiveName(a)))))return folder
}

// Serialise shared engine installs. A second tool reuses the first download.
let pending=Promise.resolve()
async function prepare(p:{request:string;steps:Job['steps'];files:string[]},parent?:AbortSignal,report?:(label:string)=>void) {
  if(!Array.isArray(p.steps)||!p.steps.length||p.steps.length>16||!Array.isArray(p.files)||!p.request||preparations.has(p.request))throw Error('工具请求无效')
  const controller=new AbortController()
  const signal=parent?AbortSignal.any([controller.signal,parent]):controller.signal
  signal.throwIfAborted()
  preparations.set(p.request,controller)
  try {
    const needed=new Set<string>()
    let inputs=p.files
    const sequence=p.steps.map(step=>{
      const tool=tools.get(step.id)
      if(!tool||settings.disabled.includes(tool.id))throw Error('该工具已停用或未安装')
      return tool
    })
    const end=phaseEnd(sequence)
    for(let i=0;i<end;i++){
      const step=p.steps[i],tool=sequence[i]
      await features.ensure(tool.id,signal,undefined,(received,total)=>{
        report?.('正在准备组件 '+Math.floor(100*received/total)+'%')
        send({event:'featureProgress',data:{id:tool.id,request:p.request,label:tool.name,progress:received/total,received,total}})
      })
      for(const id of dependencies(tool,step.options,inputs))needed.add(id)
      inputs=nextInputs(tool,step.options)
    }
    if(features.library)send({event:'features',data:features.state()})
    const work=pending.then(async()=>{
      if(!needed.size)return
      if(transfer)await transfer.catch(()=>{})
      signal.throwIfAborted()
      // Package membership is not a dependency. A standalone FFprobe is
      // sufficient for metadata, even if the FFmpeg entry is missing or broken.
      const required=()=>{
        const entries=engines.scan()
        return Array.from(needed,id=>{
          const entry=entries.find(e=>e.id===id)
          if(!entry||!Object.hasOwn(packages,id))throw Error('当前版本无法自动获取该组件')
          if(entry.error)throw Error(entry.name+' · '+entry.error+'，请在「设置 → 组件」重新检测或更改路径')
          return entry
        })
      }
      // Check every requested path before installing anything. Only missing
      // entries share a download, and working custom paths retain precedence.
      let entries=required()
      const custom=entries.filter(e=>e.source==='custom').map(e=>e.id)
      if(custom.length&&entries.some(e=>!e.path)){
        // A saved executable may still exist but no longer run. Test just
        // these explicitly configured paths before downloading companions.
        await engines.probe(new Set(custom),signal)
        signal.throwIfAborted()
        entries=required()
      }
      const missing=new Set(entries.filter(e=>!e.path).map(e=>e.packageId??e.id))
      for(const id of missing){
        signal.throwIfAborted()
        const name=engines.detected.find(e=>e.id===id)?.name??id
        installation={id,controller}
        const progress=(progress:number,label:string,received?:number,total?:number)=>{
          report?.(label+' '+Math.floor(100*progress)+'%')
          send({event:'installation',data:{id,progress,label,received,total,request:p.request}})
        }
        try{
          progress(0,'正在准备 '+name)
          transfer=installPackage(engines.root,id,signal,progress,offlineAssets(id))
          await transfer
          if(required().some(e=>(e.packageId??e.id)===id&&!e.path))throw Error(name+' 未就绪，请在「设置 → 组件」重新检测')
        }finally{
          transfer=undefined;installation=undefined
          send({event:'installation',data:null})
        }
      }
    })
    pending=work.catch(()=>{})
    await work
    signal.throwIfAborted()
    return {features:features.state(),engines:engines.detected}
  } catch(e){
    if(features.library)send({event:'features',data:features.state()})
    if(signal.aborted)throw Error('已停止准备，重新打开可继续')
    throw e
  }finally{preparations.delete(p.request)}
}
async function exclusiveExport(folder:string,name:string,contents:Buffer|string){
  await mkdir(folder,{recursive:true})
  const allocate=allocator(folder)
  // An overlapping export in this process or another instance can reserve the same
  // filename after the existence check. Only retry a duplicate, never replace it.
  for(let retry=0;;retry++){
    const file=allocate(name)
    try{await writeFile(file,contents,{flag:'wx'});return file}
    catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST'||retry>=32)throw error}
  }
}
async function handle(method:string,p:any) {
  switch(method) {
    case 'boot': return {tools:manifest.tools.map(({group,...tool})=>tool),version:manifest.version,settings,tasks:jobs.list(),engines:engines.detected,root,defaultOutput,runtime:process.versions.node,features:features.state()}
    case 'features': return features.state()
    case 'formula.fonts': return features.formulaFonts()
    case 'prepare': return prepare(p)
    case 'prepare.cancel': preparations.get(p.request)?.abort();return true
    case 'features.previous':
      if(!features.earlier)throw Error('此版本没有独立模块')
      return features.earlier.review()
    case 'features.clearPrevious':
      if(jobs.queue.pending||jobs.queue.size||preparations.size||features.inFlight.size)throw Error('请等待当前任务结束后再清理')
      if(!features.earlier)throw Error('此版本没有独立模块')
      return features.earlier.clear(p.token)
    case 'features.remove':
      if(jobs.queue.pending||jobs.queue.size||preparations.size)throw Error('请等待当前任务结束后再清理')
      return features.remove(p.id)
    case 'settings': return configure(p)
    case 'submit': return jobs.add(p as Job)
    case 'cancel': jobs.cancel(p.id);return true
    case 'retry': return jobs.retry(p.id)
    case 'retryInput': return jobs.retryInput(p.id)
    case 'result': return jobs.getResult(p.id)??null
    case 'clear': jobs.clear();return jobs.list()
    case 'list': return jobs.list()
    case 'resources': return resources()
    case 'engines': return engines.probe()
    case 'engine.cancel': installation?.controller.abort();return true
    case 'engine.install':
    case 'engine.remove': {
      if(installation||preparations.size)throw new Error('请先等待当前组件操作完成')
      if(!Object.hasOwn(packages,p.id))throw new Error('未知组件')
      if(jobs.queue.pending||jobs.queue.size)throw new Error('有任务正在执行，请稍后再操作组件')
      const id=packages[p.id].base??p.id
      const controller=new AbortController()
      installation={id,controller}
      try{
        if(method==='engine.install') {
          if(p.local&&(!isAbsolute(p.local)||p.local.startsWith('\\\\')))throw Error('请选择本地文件夹')
          transfer=installPackage(engines.root,id,controller.signal,(progress,label)=>send({event:'installation',data:{id,progress,label}}),p.local||offlineAssets(id))
          await transfer
          delete settings.paths[id]
          if(id==='ffmpeg')delete settings.paths.ffprobe
          profile.save('settings',settings)
        } else {
          transfer=removePackage(engines.root,id)
          await transfer
        }
        return await engines.probe()
      }catch(e){if(controller.signal.aborted)throw new Error('已取消组件下载');throw e}
      finally{installation=undefined;transfer=undefined}
    }
    case 'engine.path': {
      const {id,path}=p
      if(path) {engines.validate(id,path);settings.paths[id]=path}
      else delete settings.paths[id]
      profile.save('settings',settings)
      return engines.probe()
    }
    case 'describe': {
      if(!Array.isArray(p.files)||p.files.length>5000) throw new Error('单次最多选择 5000 项')
      const output=[]
      for(const file of p.files) {
        if(!isAbsolute(file)||file.startsWith('\\\\')) throw new Error('只支持本地文件和文件夹')
        const info=await stat(file).catch(()=>null)
        if(!info&&p.includeMissing===true){
          output.push({path:file,name:basename(file),extension:extname(file).slice(1).toLowerCase(),folder:false,size:0,missing:true})
          continue
        }
        if(!info) throw new Error('找不到 '+basename(file))
        output.push({path:file,name:basename(file),extension:extname(file).slice(1).toLowerCase(),folder:info.isDirectory(),size:info.size})
      }
      return output
    }
    case 'readText': {
      const path=p.path
      if(!isAbsolute(path)||path.startsWith('\\\\')||(await stat(path)).size>4*1024*1024) throw new Error('请选择 4 MB 以内的本地文本文件')
      return new TextDecoder('utf-8',{fatal:true}).decode(await readFile(path))
    }
    case 'exportImage': {
      const {folder,data}=p
      if(!isAbsolute(folder)||folder.startsWith('\\\\')||typeof data!=='string'||data.length>24*1024*1024||!data.startsWith('data:image/png;base64,')) throw new Error('图表或目标文件夹无效')
      const image=Buffer.from(data.slice('data:image/png;base64,'.length),'base64')
      if(image.length<33||image.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('预览图像格式无效')
      return exclusiveExport(folder,'图表_'+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'.png',image)
    }
    case 'exportText': {
      const folder=p.folder||settings.output||defaultOutput
      if(!isAbsolute(folder)||folder.startsWith('\\\\')||typeof p.text!=='string') throw new Error('请指定本地目录和要导出的文本')
      const ext=['txt','md','csv','json','yaml','xml','sql','tex','bib','srt'].includes(p.ext)?p.ext:'txt'
      return exclusiveExport(folder,'super-slime_'+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'.'+ext,(ext==='csv'?'\ufeff':'')+p.text)
    }
    default: throw new Error('未知操作')
  }
}
const rl=createInterface({input:process.stdin,crlfDelay:Infinity})
rl.on('line',line=>{
  let request
  try {request=JSON.parse(line)}catch{return}
  const {id,method,params}=request
  if(typeof id!=='string'||typeof method!=='string') return
  handle(method,params??{}).then(result=>send({id,result})).catch(e=>send({id,error:errorText(e)}))
})
function close() {
  for(const c of preparations.values())c.abort()
  installation?.controller.abort()
  void Promise.allSettled([jobs.close(),pending,transfer]).finally(()=>process.exit(0))
}
rl.on('close',close)
process.stdout.on('error',close)
