type Report=(received:number,total:number)=>void
interface Pending {
  owner:AbortController
  listeners:Set<Report>
  done:Promise<void>
  last?:[number,number]
}

/** One transfer per immutable module. Each caller cancels just its own interest. */
export class PartTransfers {
  private pending=new Map<string,Pending>()
  get size(){return this.pending.size}
  async get(key:string,signal:AbortSignal,start:(stop:AbortSignal,emit:Report)=>Promise<void>,report?:Report){
    signal.throwIfAborted()
    // A rapid retry can arrive before the last cancellation has closed its file.
    let entry=this.pending.get(key)
    while(entry?.owner.signal.aborted){
      await entry.done.catch(()=>{})
      signal.throwIfAborted()
      entry=this.pending.get(key)
    }
    if(!entry){
      const owner=new AbortController()
      const current:Pending={owner,listeners:new Set(),done:Promise.resolve()}
      this.pending.set(key,current)
      current.done=Promise.resolve().then(()=>start(owner.signal,(received,total)=>{
        current.last=[received,total]
        for(const send of current.listeners)send(received,total)
      })).finally(()=>{this.pending.delete(key)})
      entry=current
    }
    const shared=entry
    return new Promise<void>((resolve,reject)=>{
      // Wrap even identical callbacks separately so cancelling one cannot evict another.
      const send:Report=(n,total)=>report?.(n,total)
      shared.listeners.add(send)
      const detach=()=>{
        shared.listeners.delete(send)
        signal.removeEventListener('abort',stop)
      }
      const stop=()=>{
        detach()
        if(!shared.listeners.size){
          // The last consumer waits for the staging file to close and be removed.
          shared.owner.abort()
        }else reject(signal.reason)
      }
      signal.addEventListener('abort',stop,{once:true})
      shared.done.then(()=>{
        detach()
        if(signal.aborted)reject(signal.reason)
        else resolve()
      },error=>{detach();reject(signal.aborted?signal.reason:error)})
      if(shared.last)send(...shared.last)
    })
  }
}
