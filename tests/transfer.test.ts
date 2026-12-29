import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,stat,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {download} from '../src/main/installer.js'
import {withReadDeadline} from '../src/main/transfer.js'

const block=1024*1024
const payload=Buffer.alloc(2*block+37,33)
for(let i=0;i<payload.length;i+=37)payload[i]=i%251
const asset={url:'https://unit.invalid/kit.7z',sha256:createHash('sha256').update(payload).digest('hex'),size:payload.length}

async function local(t:TestContext) {
  const dir=await mkdtemp(join(tmpdir(),'super-slime 网络样本 '))
  const file=join(dir,'连续 进度.part')
  t.after(async()=>{
    assert.equal(dirname(dir),resolve(tmpdir()))
    await unlink(file).catch(()=>{})
    await rmdir(dir)
  })
  const calls:number[]=[]
  const state={full:false,broken:false,short:false}
  t.mock.method(globalThis,'fetch',async(input:string,options:RequestInit)=>{
    assert.equal(input,asset.url)
    assert.equal(options.credentials,'omit')
    assert.equal(options.referrerPolicy,'no-referrer')
    const headers=new Headers(options.headers)
    assert.equal(headers.get('accept-encoding'),'identity')
    const pos=headers.get('Range')?.match(/^bytes=(\d+)-(\d+)$/)
    assert.ok(pos)
    const from=Number(pos[1]),to=Number(pos[2])
    calls.push(from)
    assert.equal(to,Math.min(payload.length-1,from+block-1))
    const bytes=Buffer.from(state.full?payload:payload.subarray(from,to+1))
    if(state.broken)bytes[1]^=17
    const response=new Response(bytes,{
      status:state.full?200:206,
      headers:state.full?{'content-length':String(bytes.length)}:{
        'content-range':'bytes '+(state.short?from+1:from)+'-'+to+'/'+payload.length,
        'content-length':String(bytes.length)
      }
    })
    Object.defineProperty(response,'url',{value:asset.url})
    return response
  })
  return {file,calls,state}
}
test('组件按字节续传，用户取消后保留完整进度，重开只请求剩余部分',async t=>{
  const {file,calls}=await local(t)
  const c=new AbortController()
  await assert.rejects(download(asset,file,c.signal,n=>{if(n>=block)c.abort()}),/abort/i)
  assert.equal((await stat(file)).size,block)
  const done:number[]=[]
  await download(asset,file,new AbortController().signal,n=>done.push(n))
  assert.deepEqual(calls,[0,block,2*block])
  assert.equal(done.at(-1),payload.length)
  assert.ok((await readFile(file)).equals(payload))
  await download(asset,file,new AbortController().signal,()=>assert.fail('重复下载'))
  assert.equal(calls.length,3)
})
test('服务器忽略 Range，重用这次 HTTP 200 响应，不能重复拼接',async t=>{
  const {file,calls,state}=await local(t)
  await writeFile(file,payload.subarray(0,block+183))
  state.full=true
  await download(asset,file,new AbortController().signal,()=>{})
  assert.deepEqual(calls,[block+183])
  assert.ok((await readFile(file)).equals(payload))
})
test('分段边界异常保留旧片段，恢复正确响应后可继续',async t=>{
  const {file,calls,state}=await local(t)
  await writeFile(file,payload.subarray(0,55))
  state.short=true
  const c=new AbortController()
  const pending=download(asset,file,c.signal,()=>assert.fail('错误分段写入'))
  while(!calls.length)await wait(5)
  c.abort()
  await assert.rejects(pending,/abort/i)
  assert.equal((await stat(file)).size,55)
  state.short=false
  await download(asset,file,new AbortController().signal,()=>{})
  assert.deepEqual(calls.slice(0,2),[55,55])
  assert.ok((await readFile(file)).equals(payload))
})
test('上游字节损坏阻止安装，重试用干净文件',async t=>{
  const {file,state}=await local(t)
  state.broken=true
  await assert.rejects(download(asset,file,new AbortController().signal,()=>{}),/校验值/)
  await assert.rejects(stat(file),{code:'ENOENT'})
  state.broken=false
  await download(asset,file,new AbortController().signal,()=>{})
  assert.ok((await readFile(file)).equals(payload))
})
test('慢连接的读取时限以最近收到数据的时间为准，停滞可终止',async()=>{
  const c=new AbortController()
  const received=await withReadDeadline(c.signal,async(active,touch)=>{
    for(let i=0;i<8;i++){await wait(40);active.throwIfAborted();touch()}
    return 8
  },250)
  assert.equal(received,8)
  await assert.rejects(withReadDeadline(c.signal,async(active)=>{
    await new Promise<void>(ok=>active.addEventListener('abort',()=>ok(),{once:true}))
  },25),/未收到数据/)
  assert.ok(!c.signal.aborted)
})
