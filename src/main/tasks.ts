import { fork, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, open, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, extname, join, resolve, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import PQueue from 'p-queue'
import type { Tool, Result } from '../shared/plugin.js'
import { active, compatible, type WorkerMessage, type Task, type Job, type InternalJob, type TaskEvent } from '../shared/types.js'
import { validateOptions, validateFiles } from './execution.js'
import { phaseEnd } from '../shared/dependencies.js'
import { headerMismatch } from '../shared/signatures.js'
import type {Features} from './features.js'

export interface RecordTool extends Tool { group:string }
interface TaskSetup {
  tools:Map<string, RecordTool>
  features?:Features
  prepareLater?:(steps:Job['steps'],files:string[],signal:AbortSignal,report:(label:string)=>void)=>Promise<void>
  engines:()=>Record<string,string>
  modulePath:()=>string
  disabled:()=>string[]
  defaultOutput:()=>string
  event:(e:TaskEvent)=>void
  history:(tasks:Task[])=>void
}

interface Running {
  task:Task
  job:Job
  abort:AbortController
  result?:Result
}
export function errorText(e:unknown) {return (e instanceof Error?e.message:String(e)).slice(0,2000)}
function log(task:Task,message:string) {
  task.logs.push(new Date().toLocaleTimeString('zh-CN',{hour12:false})+'  '+message.slice(0,1000))
  if(task.logs.length>60) task.logs.splice(0,task.logs.length-60)
}
export class Tasks {
  queue=new PQueue({concurrency:2})
  records=new Map<string,Running>()
  previous:Task[]
  setup:TaskSetup
  constructor(setup:TaskSetup,previous:Task[]=[]) {
    this.setup=setup
    this.previous=previous.filter(t=>!active(t)).slice(0,60).map(t=>({...t,retryable:false,logs:[]}))
  }
  list() {
    return [...Array.from(this.records.values(),x=>x.task).reverse(), ...this.previous].slice(0,100)
  }
  getResult(id:string) {return this.records.get(id)?.result}
  clear() {
    this.previous=[]
    for(const [id,r] of this.records) if(!active(r.task)) this.records.delete(id)
    this.persist()
  }
  persist() {
    this.setup.history(this.list().filter(t=>!active(t)).slice(0,60).map(t=>({...t,logs:[],error:t.error?'本次任务未成功，重新运行可查看详情':undefined,summary:undefined,message:'',retryable:false})))
  }
  add(job:Job) {
    if(!job||!Array.isArray(job.steps)||job.steps.length<1||job.steps.length>16) throw new Error('每个任务应有 1 到 16 个步骤')
    if(this.queue.size>60) throw new Error('任务过多，请等待部分任务完成')
    if(typeof job.text!=='string'||job.text.length>8*1024*1024||!Array.isArray(job.files)||job.files.length>5000) throw new Error('输入过大，请分批执行')
    if(job.folder&&(!isAbsolute(job.folder)||job.folder.startsWith('\\\\'))) throw new Error('请指定本地输出文件夹')
    const tools=job.steps.map(step=>{
      const tool=this.setup.tools.get(step.id)
      if(!tool||this.setup.disabled().includes(tool.id)) throw new Error('该工具已停用或未安装')
      step.options=validateOptions(tool,step.options)
      return tool
    })
    if(tools.length>1&&tools.some(t=>t.category==='system'||t.id==='science.doi')) throw new Error('此操作需要单独确认，无法加入工作流')
    for(let i=1;i<tools.length;i++) if(!compatible(tools[i-1],tools[i],job.steps[i-1].options)) throw new Error('步骤格式不匹配，请检查第 '+(i+1)+' 步「'+tools[i].name+'」')
    const task:Task={
      id:randomUUID(),name:job.name?.slice(0,60)||tools[0].name,toolId:tools[0].id,created:Date.now(),
      inputCount:job.files.length,status:'queued',progress:0,logs:[],message:'等待执行',retryable:!['system.windows','science.doi','system.clipboard'].includes(tools[0].id)
    }
    const record={job,task,abort:new AbortController()}
    this.records.set(task.id,record)
    this.emit(record)
    void this.queue.add(()=>this.run(record,tools)).catch(()=>{})
    return task.id
  }
  retryInput(id:string) {
    const record=this.records.get(id)
    if(!record||!record.task.retryable||active(record.task)) throw new Error('请重新打开工具并确认操作')
    if(record.job.steps.some(s=>this.setup.disabled().includes(s.id)))throw Error('该工具已停用，请先启用')
    return structuredClone(record.job)
  }
  retry(id:string) {
    return this.add(this.retryInput(id))
  }
  cancel(id:string) {
    const record=this.records.get(id)
    if(record&&active(record.task)) {
      record.abort.abort()
      if(record.task.status==='queued'){
        Object.assign(record.task,{status:'cancelled',ended:Date.now(),message:'已取消'})
      } else record.task.message='正在停止'
      this.emit(record)
    }
  }
  async close() {
    for(const id of this.records.keys()) this.cancel(id)
    await this.queue.onIdle()
  }
  emit(record:Running) {this.setup.event({task:record.task})}
  private async run(record:Running,tools:RecordTool[]) {
    const {task,job,abort:{signal}}=record
    if(signal.aborted) return
    task.status='running'; task.started=Date.now(); task.message='正在准备'
    this.emit(record)
    let temp='',stage='',result:Result|undefined
    try {
      temp=await mkdtemp(join(tmpdir(),'super-slime-'))
      const last=tools.at(-1)!
      const root=job.folder||this.setup.defaultOutput()
      const needsOutput=last.output==='files'
      if(needsOutput) {
        await mkdir(root,{recursive:true})
        stage=await mkdtemp(join(root,'.super-slime-'))
      }
      const out=stage||join(temp,'output')
      signal.throwIfAborted()
      result=await this.workflow(record,tools,temp,out)
      signal.throwIfAborted()
      if(result.files?.length) {
        if(!stage) throw new Error('工具返回文件，但没有声明文件输出')
        const rels=result.files.map(p=>{
          const rel=relative(stage,p)
          if(!rel||isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep)) throw new Error('输出目录异常')
          return rel
        })
        const name=task.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,36)
        const stamp=new Date().toLocaleString('sv-SE').replace(/[ :]/g,'-')
        const final=join(root,name+'_'+stamp+'_'+task.id.slice(0,6))
        if(await stat(final).catch(()=>null)) throw new Error('输出目录已存在，请重试')
        await rename(stage,final)
        stage=''
        task.folder=final
        result.files=rels.map(r=>join(final,r))
        if(result.text) result.text=result.text.replaceAll(out,final)
        if(result.summary) result.summary=result.summary.replaceAll(out,final)
      }
      task.status='done';task.progress=1;task.message='处理完成'
      task.summary=result.summary?.slice(0,200) || (result.files?.length?'已生成 '+result.files.length+' 项':'处理完成')
      record.result=result
      log(task,task.summary)
    } catch (err) {
      if(signal.aborted) { task.status='cancelled';task.message='已取消' }
      else {task.status='error';task.error=errorText(err);task.message='执行失败'}
      log(task,task.error??task.message)
    } finally {
      for(const path of [temp,stage]) if(path) await rm(path,{force:true,recursive:true,maxRetries:4,retryDelay:150}).catch(()=>log(task,'临时目录被占用，未能清理 '+path))
      task.ended=Date.now()
      this.emit(record)
      const finished=Array.from(this.records.values()).reverse().filter(r=>!active(r.task))
      for(const [i,r] of finished.entries()) {
        if(i>=10) r.result=undefined
        if(i>=30) {
          this.previous.unshift({...r.task,retryable:false,logs:[]})
          this.records.delete(r.task.id)
        }
      }
      this.previous.length=Math.min(60,this.previous.length)
      this.persist()
    }
  }
  // Only split at an ambiguous file type. A new worker sees the additional
  // verified library paths from the outset, without changing a running resolver.
  private async workflow(record:Running,tools:RecordTool[],temp:string,out:string):Promise<Result>{
    const {job,task,abort:{signal}}=record
    const total=tools.length
    let files=job.files,text=job.text
    for(let offset=0;offset<total;){
      signal.throwIfAborted()
      const end=phaseEnd(tools,offset)
      const segment=tools.slice(offset,end)
      const steps=job.steps.slice(offset,end)
      if(offset){
        const prefix='第 '+(offset+1)+' / '+total+' 步 · '+tools[offset].name
        const report=(label:string)=>{task.message=prefix+' · '+label;this.emit(record)}
        try{
          report('正在检查上一步的文件')
          await validateFiles(tools[offset],files)
          for(const file of files){
            signal.throwIfAborted()
            const handle=await open(file,'r')
            try{
              const {buffer,bytesRead}=await handle.read(Buffer.alloc(1024),0,1024,0)
              const issue=headerMismatch(extname(file).slice(1),buffer.subarray(0,bytesRead))
              if(issue)throw Error(basename(file)+' · '+issue)
            }finally{await handle.close()}
          }
          signal.throwIfAborted()
          await this.setup.prepareLater?.(steps,files,signal,report)
        }catch(error){throw Error(prefix+' · '+errorText(error))}
      }
      const modules=this.setup.features?.library?await Promise.all(segment.map(t=>this.setup.features!.ensure(t.id,signal))):undefined
      signal.throwIfAborted()
      const result=await this.executeChild(record,{...job,files,text,steps,offset,total,
        groups:segment.map(t=>t.group),engines:this.setup.engines(),modules,
        temp:join(temp,'segment-'+offset),out:end===total?out:join(temp,'transfer-'+end)})
      if(end===total)return result
      files=result.files??[]
      text=result.text??result.markdown??''
      if(!files.length)throw Error(tools[end-1].name+' 没有可传递给下一步的文件')
      offset=end
    }
    throw Error('请选择有效的工作流')
  }
  private executeChild(record:Running,job:InternalJob):Promise<Result> {
    const {task,abort:{signal}}=record
    const module=fileURLToPath(new URL('./worker.mjs',import.meta.url))
    return new Promise((done,reject)=>{
      const child=fork(module,[],{silent:true,windowsHide:true,execArgv:['--max-old-space-size=1024'],serialization:'advanced',env:{...process.env,NODE_PATH:job.modules?'':this.setup.modulePath()}})
      const external=new Set<number>()
      let response:Result|undefined, error:Error|undefined
      let stopTimer:NodeJS.Timeout|undefined
      const stop=()=>{
        for(const pid of external) try {process.kill(pid)} catch {}
        if(child.connected) child.send({type:'cancel'},()=>{})
        stopTimer??=setTimeout(()=>{child.kill()},650)
      }
      const isRegex=job.steps.some(s=>s.id==='dev.regex')
      const timeout=isRegex?6000:job.files.length?8*3600_000:60000
      const timer=setTimeout(()=>{error=new Error('运行时间过长，已停止。请检查输入或减小处理规模。');stop()},timeout)
      signal.addEventListener('abort',stop,{once:true})
      child.stdout?.resume()
      let errText=''
      child.stderr?.on('data',buf=>{errText=(errText+buf.toString('utf8')).slice(-1200)})
      child.on('message',(msg:WorkerMessage)=>{
        if(msg.kind==='load'){
          const step=job.steps[msg.step]
          if(!job.modules||!this.setup.features||!step)return stop()
          const reply=(file?:string,reason?:string)=>{
            if(child.connected)child.send({type:'module',request:msg.request,file,reason},()=>{})
          }
          void this.setup.features.ensure(step.id,signal,msg.part).then(file=>reply(file),cause=>reply(undefined,errorText(cause)))
        }else if(msg.kind==='child') {
          if(msg.alive) external.add(msg.pid)
          else external.delete(msg.pid)
        } else if(msg.kind==='log') log(task,msg.message)
        else if(msg.kind==='progress') {
          task.progress=Math.max(task.progress,Math.min(0.995,msg.fraction))
          if(msg.message) task.message=msg.message.slice(0,180)
          this.emit(record)
        } else {
          if(msg.kind==='complete') response=msg.result
          else error??=new Error(msg.message)
          if(child.connected) child.disconnect()
          stopTimer??=setTimeout(()=>child.kill(),300)
        }
      })
      // On Windows, disconnecting a fork's advanced IPC can suppress the close event.
      // The exit event still guarantees the worker is gone and its file handles are released.
      const finish=(code:number|null)=>{
        clearTimeout(timer);clearTimeout(stopTimer)
        signal.removeEventListener('abort',stop)
        for(const pid of external) try {process.kill(pid)} catch {}
        if(error) reject(error)
        else if(!response) reject(new Error(errText||'任务进程异常结束，退出码 '+code))
        else done(response)
      }
      child.once('error',err=>{error??=err;if(!child.pid)finish(null)})
      child.once('exit',finish)
      child.send({type:'run',job})
      if(signal.aborted) stop()
    })
  }
}
