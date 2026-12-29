// Cap idle time without penalising a connection that is still delivering bytes.
// One timer per transfer, reset in place. Always clear it on success and on error.
export async function withReadDeadline<T>(
  owner:AbortSignal,read:(signal:AbortSignal,activity:()=>void)=>Promise<T>,idle=95_000
):Promise<T>{
  owner.throwIfAborted()
  const stalled=new AbortController()
  const signal=AbortSignal.any([owner,stalled.signal])
  const timer=setTimeout(()=>stalled.abort(new Error('长时间未收到数据，请检查网络后重试')),idle)
  try{
    const result=await read(signal,()=>timer.refresh())
    signal.throwIfAborted()
    return result
  }finally{clearTimeout(timer)}
}
