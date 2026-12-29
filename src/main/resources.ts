import {cpus,freemem,totalmem} from 'node:os'

function counters() {
  const processors=cpus()
  let idle=0,total=0
  for(const {times:t} of processors){
    idle+=t.idle;total+=t.idle+t.user+t.nice+t.sys+t.irq
  }
  return {idle,total,model:processors[0]?.model||'未知型号',cores:processors.length}
}
export function sampler() {
  let previous=counters()
  return ()=>{
    const current=counters(),delta=current.total-previous.total
    const raw=delta>0?100*(1-(current.idle-previous.idle)/delta):0
    previous=current
    return {cpu:Math.max(0,Math.min(100,Math.round(raw))),free:freemem(),total:totalmem(),model:current.model,cores:current.cores}
  }
}
