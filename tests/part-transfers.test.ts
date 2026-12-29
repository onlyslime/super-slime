import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PartTransfers} from '../src/main/part-transfers.js'

test('两处同时使用一个组件，单独取消首个页面时保持同一请求并传递进度',async()=>{
  const pending=new PartTransfers()
  const stop=new AbortController()
  const receiving=Promise.withResolvers<void>()
  const finish=Promise.withResolvers<void>()
  let connections=0
  const begin=async(owner:AbortSignal,tick:(n:number,total:number)=>void)=>{
    connections++
    tick(7,10);receiving.resolve()
    await finish.promise
    owner.throwIfAborted()
    tick(10,10)
  }
  const seen:number[]=[]
  const first=pending.get('a',stop.signal,begin)
  await receiving.promise
  const next=pending.get('a',new AbortController().signal,begin,n=>seen.push(n))
  stop.abort()
  await assert.rejects(first,{name:'AbortError'})
  assert.deepEqual(seen,[7])
  assert.equal(pending.size,1)
  finish.resolve()
  await next
  assert.equal(connections,1)
  assert.equal(pending.size,0)
  assert.deepEqual(seen,[7,10])
})
test('全部离开才取消，立即重试会等临时文件关闭，原请求失败不影响重试',async()=>{
  const pending=new PartTransfers()
  const stop=new AbortController(),also=new AbortController()
  let closed=false,opens=0,cancels=0
  const started=Promise.withResolvers<void>()
  const release=Promise.withResolvers<void>()
  const begin=async(signal:AbortSignal)=>{
    if(++opens===2){assert.equal(closed,true);return}
    started.resolve()
    await new Promise<void>(r=>signal.addEventListener('abort',()=>{cancels++;r()},{once:true}))
    await release.promise
    closed=true
    signal.throwIfAborted()
  }
  const p1=pending.get('a',stop.signal,begin),p2=pending.get('a',also.signal,begin)
  await started.promise
  also.abort()
  await assert.rejects(p2,{name:'AbortError'})
  assert.equal(cancels,0)
  stop.abort()
  assert.equal(cancels,1)
  const p3=pending.get('a',new AbortController().signal,begin)
  assert.equal(opens,1)
  release.resolve()
  await assert.rejects(p1,{name:'AbortError'})
  await p3
  assert.equal(opens,2)
  assert.equal(pending.size,0)
})
