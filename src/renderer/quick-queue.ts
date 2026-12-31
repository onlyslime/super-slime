import PQueue from 'p-queue'
import type {Result,Tool} from '../shared/plugin.js'
import {active,compatible,type Boot,type Job,type Task} from '../shared/types.js'

interface Record {task:Task;job?:Job;result?:Result;stop?:()=>void}
const historyKey='super-slime.quick.history'
const before=(a:Task,b:Task)=>b.created-a.created

// Lightweight jobs run in a disposable WebView worker. Earlier results stay available
// even if the native service is started from a different workspace in the meantime.
export class QuickQueue {
  private tools:Map<string,Tool>
  private disabled:string[]
  private records=new Map<string,Record>()
  private queue=new PQueue({concurrency:2})
  constructor(boot:Boot, private send:(task:Task)=>void){
    this.disabled=boot.settings.disabled
    this.tools=new Map(boot.tools.map(t=>[t.id,t]))
    try{
      const prior:Task[]=JSON.parse(localStorage.getItem(historyKey)??'[]')
      for(const task of prior.slice(0,60)){
        if(!this.tools.has(task?.toolId)||!/^quick-[a-f0-9-]{36}$/.test(task.id)||active(task))continue
        this.records.set(task.id,{task:{...task,logs:[],retryable:false}})
      }
    }catch{/* Transient tasks also work without browser storage. */}
  }
  private persist(){
    const history=[...this.records.values()].map(r=>r.task).filter(t=>!active(t)).sort(before).slice(0,60)
    const safe=history.map(({id,name,toolId,inputCount,created,started,ended,status,progress})=>
      ({id,name,toolId,inputCount,created,started,ended,status,progress,logs:[],message:'',retryable:false,
        error:status==='error'?'未能完成，重新运行可查看详情':undefined}))
    try {localStorage.setItem(historyKey,JSON.stringify(safe))}catch{}
    // Keep long texts out of storage and bound the in-memory results of the current session.
    for(const [i,item] of history.entries())if(i>=16){
      const r=this.records.get(item.id)!
      if(r.job){r.job=undefined;r.result=undefined;r.task.retryable=false;this.send({...r.task})}
    }
    const ids=new Set(history.map(t=>t.id))
    for(const [id,r] of this.records)if(!active(r.task)&&!ids.has(id))this.records.delete(id)
  }
  clear(){
    for(const [id,r] of this.records)if(!active(r.task))this.records.delete(id)
    this.persist()
  }
  merge(rest:Task[]){
    const all=[...rest,...Array.from(this.records.values(),r=>r.task)].sort(before)
    let count=0
    return all.filter(t=>active(t)||++count<=60)
  }
  private add(job:Job) {
    if(!job.steps.length||job.steps.length>16||job.text.length>8*1024*1024||this.queue.size>=32)
      throw Error('请缩短工作流或减少输入后重试')
    const tools=job.steps.map(({id})=>this.tools.get(id)!)
    for(const [i,t] of tools.entries()){
      if(!t?.quick||this.disabled.includes(t.id))throw Error('工具未启用')
      if(i&&!compatible(tools[i-1],t,job.steps[i-1].options))throw Error('工作流格式不匹配，请检查第 '+(i+1)+' 步')
    }
    const task:Task={id:'quick-'+crypto.randomUUID(),name:job.name||tools[0].name,toolId:tools[0].id,inputCount:0,
      created:Date.now(),status:'queued',progress:0,logs:[],message:'等待处理',retryable:true}
    const r:Record={task,job}
    this.records.set(task.id,r)
    this.update(task)
    void this.queue.add(()=>this.run(r)).catch(e=>{
      if(active(task))this.finish(r,'error',e instanceof Error?e.message:'无法启动本地任务')
    })
    return task.id
  }
  private update(task:Task){this.send({...task,logs:[...task.logs]})}
  private finish(r:Record,status:'error'|'done'|'cancelled',error?:string){
    if(!active(r.task))return
    const task=r.task
    task.ended=Date.now()
    task.status=status
    task.message=status==='done'?'处理完成':status==='cancelled'?'已取消':'未能完成'
    task.logs.push(error??task.message)
    task.error=error
    if(status==='done'){task.progress=1;task.summary=r.result?.summary}
    r.stop=undefined
    this.update(task)
    this.persist()
  }
  private async run(r:Record) {
    const {job,task}=r
    if(!job||!active(task))return
    const worker=new Worker(new URL('./quick-worker.js',location.href),{type:'module'})
    task.status='running'
    task.started=Date.now()
    task.message='正在本机处理'
    this.update(task)
    try{
      await new Promise<void>((resolve,reject)=>{
        let timer=window.setTimeout(()=>reject(Error('本机处理超时，请减小输入后重试')),30000)
        const fail=(message:string)=>{clearTimeout(timer);reject(Error(message))}
        r.stop=()=>{clearTimeout(timer);this.finish(r,'cancelled');resolve()}
        worker.onerror=e=>{e.preventDefault();fail('无法运行轻量工具，请更新系统 WebView2')}
        worker.onmessageerror=()=>fail('结果过大，请缩小处理范围')
        worker.onmessage=({data})=>{
          clearTimeout(timer)
          if(data.type==='progress'){
            const i=data.index
            task.progress=i/job.steps.length
            task.message=(job.steps.length>1?(i+1)+' / '+job.steps.length+' · ':'')+data.label
            task.logs.push(task.message)
            this.update(task)
            const limit=job.steps[i].id==='dev.regex'?2500:30000
            timer=window.setTimeout(()=>fail('处理超时，请精简输入或表达式'),limit)
          }else if(data.type==='done'){
            r.result=data.result
            this.finish(r,'done')
            resolve()
          }else fail(data.message||'处理失败')
        }
        worker.postMessage({text:job.text,steps:job.steps})
      })
    }finally{worker.terminate()}
  }
  // Returning undefined delegates to the normal application service.
  intercept(method:string,params:any):Promise<unknown>|undefined{
    if(method==='settings'&&Array.isArray(params.disabled))this.disabled=params.disabled
    if(method==='submit'&&params.steps?.every((s:{id:string})=>this.tools.get(s.id)?.quick))
      return Promise.resolve(this.add(params))
    if(!String(params?.id).startsWith('quick-'))return
    const r=this.records.get(params.id)
    if(method==='result')return Promise.resolve(r?.result??null)
    if(method==='retry'||method==='retryInput'){
      if(!r?.job||!r.task.retryable||active(r.task))throw Error('请重新打开工具后再运行')
      if(r.job.steps.some(s=>this.disabled.includes(s.id)))throw Error('该工具已停用，请先启用')
      if(method==='retryInput')return Promise.resolve(structuredClone(r.job))
      return Promise.resolve(this.add(r.job))
    }
    if(method==='cancel'){
      if(r?.stop)r.stop()
      else if(r&&active(r.task))this.finish(r,'cancelled')
      return Promise.resolve(true)
    }
  }
}
