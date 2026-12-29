import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {join,resolve,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {writeFile,mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {test,type TestContext} from 'node:test'
import {brotliCompressSync,gzipSync} from 'node:zlib'
import {Features,checkRepository} from '../src/main/features.js'
import {closure,type Library,type Part} from '../src/shared/modules.js'
import {dependencies} from '../src/shared/dependencies.js'
import type {Tool} from '../src/shared/plugin.js'

const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
const signal=()=>new AbortController().signal
async function suite(t:TestContext){
  const dir=await mkdtemp(join(tmpdir(),'super-slime 功能缓存 '))
  const base=join(dir,'main')
  const data=join(dir,'本地 数据')
  await mkdir(base)
  const lib:Library={version:'1.2.3',platform:'windows',revision:sha(Buffer.from('test')).slice(0,20),
    parts:{},initial:{'test.a':['plugins/a.mjs'],'test.b':['plugins/b.mjs']}}
  const pack=new Map<string,Buffer>()
  function add(path:string,imports:string[]=[]){
    const body=Buffer.from('export default '+JSON.stringify(path)+'\n')
    const legacy=path==='chunks/shared.mjs'
    const raw=legacy?gzipSync(body):brotliCompressSync(body)
    const part:Part={path,codec:legacy?undefined:'br',bytes:body.length,hash:sha(body),size:raw.length,key:sha(raw),imports}
    lib.parts[path]=part
    pack.set('/'+part.key+'.ssm',raw)
    return part
  }
  const common=add('chunks/shared.mjs')
  const dynamic=add('chunks/optional.mjs')
  const a=add('plugins/a.mjs',[common.path])
  const b=add('plugins/b.mjs',[common.path])
  const manifest=()=>writeFile(join(base,'library.json'),JSON.stringify(lib))
  await manifest()
  const trace:string[]=[]
  const state={corrupt:false,wait:false,status:0,disconnect:false}
  const server=createServer((req,res)=>{
    const path=req.url!
    trace.push(path)
    assert.equal(req.method,'GET')
    assert.equal(req.headers.referer,undefined)
    assert.equal(req.headers.cookie,undefined)
    if(state.wait)return
    if(state.status){const code=state.status;state.status=0;res.writeHead(code).end();return}
    if(state.disconnect){state.disconnect=false;req.socket.destroy();return}
    const file=pack.get(path)
    if(!file)return res.writeHead(404).end()
    const response=Buffer.from(file)
    if(state.corrupt)response[2]^=1
    res.end(response)
  })
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok))
  const address=server.address()
  assert.ok(address&&typeof address==='object')
  const url='http://127.0.0.1:'+address.port+'/'
  const source=()=>url
  const start=()=>new Features(base,data,source)
  const close=async()=>{
    if(server.listening)await new Promise<void>((ok,fail)=>{
      server.close(e=>e?fail(e):ok())
      server.closeAllConnections()
    })
  }
  t.after(async()=>{
    await close()
    if(dirname(dir)===resolve(tmpdir())&&dir.startsWith(join(tmpdir(),'super-slime 功能缓存 ')))await rm(dir,{recursive:true,force:true,maxRetries:4})
  })
  return {start,state,lib,manifest,data,base,dir,trace,pack,a,b,common,dynamic,close}
}
test('目录无网络，第一次选择只传摘要，复开及共享依赖去重，关闭服务后缓存继续工作',async t=>{
  const {start,trace,a,b,common,dynamic,close}=await suite(t)
  const f=start()
  assert.equal(f.state().bytes,0)
  assert.deepEqual(trace,[])
  const file=await f.ensure('test.a',signal())
  assert.match(await readFile(file,'utf8'),/a\.mjs/)
  assert.deepEqual(trace,['/'+a.key+'.ssm','/'+common.key+'.ssm'])
  await Promise.all([f.ensure('test.a',signal()),f.ensure('test.b',signal()),f.ensure('test.b',signal())])
  assert.equal(trace.length,3)
  assert.equal(f.state().bytes,a.bytes+b.bytes+common.bytes)
  await f.ensure('test.a',signal(),dynamic.path)
  assert.equal(trace.length,4)
  await close()
  const restarted=start()
  await restarted.ensure('test.a',signal())
  await restarted.ensure('test.b',signal())
  await restarted.ensure('test.a',signal(),dynamic.path)
  assert.equal(trace.length,4)
  const next=await restarted.remove('test.a')
  assert.deepEqual(next.cached,['test.b'])
  assert.equal(next.bytes,b.bytes+common.bytes)
  assert.deepEqual(await readdir(join(restarted.root,'chunks')),['shared.mjs'])
  assert.equal((await restarted.remove('test.b')).bytes,0)
})
test('文件损坏拒绝启用，修复后只获取不匹配内容',async t=>{
  const {start,state,trace}=await suite(t)
  const f=start()
  state.corrupt=true
  await assert.rejects(f.ensure('test.a',signal()),/校验失败/)
  assert.equal(f.state().bytes,0)
  assert.deepEqual(await readdir(join(f.root,'plugins')),[])
  state.corrupt=false
  const a=await f.ensure('test.a',signal())
  const data=await readFile(a)
  const bad=Buffer.from(data)
  bad[0]^=1
  await writeFile(a,bad)
  const calls=trace.length
  await start().ensure('test.a',signal())
  assert.equal(trace.length,calls+1)
  assert.deepEqual(await readFile(a),data)
})
test('中断下载无残留，错误输入与未列入清单的模块不触发网络',async t=>{
  const {start,state,trace}=await suite(t)
  const f=start()
  await assert.rejects(f.ensure('toString',signal()))
  await assert.rejects(f.ensure('test.a',signal(),'../../unknown'))
  assert.equal(trace.length,0)
  state.wait=true
  const c=new AbortController()
  const active=f.ensure('test.b',c.signal)
  setTimeout(()=>c.abort(),120)
  await assert.rejects(active,e=>e instanceof Error&&e.name==='AbortError')
  assert.equal(f.inFlight.size,0)
  assert.deepEqual(await readdir(join(f.root,'plugins')),[])
  state.wait=false
  await f.ensure('test.b',signal())
  assert.deepEqual(f.state().cached,['test.b'])
})
test('固定发行文件支持本地离线补充，路径、长度、远程来源均受清单限制',async t=>{
  const {lib,data,base,manifest,dir,pack,start,trace}=await suite(t)
  const local=join(dir,'离线 副本')
  await mkdir(local)
  for(const [path,bytes]of pack)await writeFile(join(local,path.slice(1)),bytes)
  const contents=Buffer.from('module.exports = 123\n')
  const vendor:Part={path:'vendor/mathjs.cjs',key:sha(contents),hash:sha(contents),size:contents.length,bytes:contents.length,imports:[],remote:'https://cdn.jsdelivr.net/npm/mathjs@15.3.0/lib/browser/math.js'}
  lib.parts[vendor.path]=vendor
  lib.parts['plugins/a.mjs'].imports.push(vendor.path)
  await manifest()
  await writeFile(join(local,vendor.key+'.ssm'),contents)
  const f=new Features(base,data,()=>local)
  await f.ensure('test.a',signal())
  assert.deepEqual(await readFile(join(f.root,vendor.path)),contents)
  assert.deepEqual(trace,[])
  await rm(join(local,vendor.key+'.ssm'))
  lib.revision=sha(Buffer.from('updated adapters')).slice(0,20)
  await manifest()
  const updated=new Features(base,data,()=>local)
  assert.notEqual(f.root,updated.root)
  await updated.ensure('test.a',signal())
  assert.deepEqual(await readFile(join(updated.root,vendor.path)),contents)
  assert.deepEqual(trace,[])
  assert.deepEqual(closure(lib,lib.initial['test.a']),['plugins/a.mjs','chunks/shared.mjs','vendor/mathjs.cjs'])
  for(const bad of ['https://example.org/npm/a@0.0.1/dist/test.js','https://cdn.jsdelivr.net/npm/a@0.0.1/../../test.js','http://cdn.jsdelivr.net/npm/test@1.2.3/dist/a.js']){
    vendor.remote=bad;await manifest();assert.throws(start,/路径无效/)
  }
  delete lib.parts[vendor.path]
  lib.parts['../file.mjs']={...vendor,path:'../file.mjs',remote:undefined}
  await manifest();assert.throws(start,/路径无效/)
})
test('仓库选择只接受本地目录、HTTPS 及本机回环测试地址',()=>{
  for(const bad of ['../relative','http://example.net/a/','file:///tmp/test','https://site:pass@example.org/','https://site/a?secret=1','https://site/#abc'])assert.throws(()=>checkRepository(bad))
  assert.equal(checkRepository('https://example.org/release'),'https://example.org/release/')
  assert.equal(checkRepository(resolve('测试 目录')),resolve('测试 目录'))
  assert.equal(checkRepository(''),'')
})
test('文件搜索仅在显式选择外部引擎时准备 fd 和 rg',()=>{
  for(const [id,engine] of [['file.search','fd'],['file.grep','rg']]){
    const tool={id,category:'file'} as Tool
    for(const mode of ['auto','local'])assert.deepEqual(dependencies(tool,{engine:mode}),[])
    assert.deepEqual(dependencies(tool,{engine:'cli'}),[engine])
  }
})

test('Brotli 兼容旧 Gzip，拒绝未知编码与解压超限，不写入未验证的模块',async t=>{
  const {lib,manifest,start,a,common,trace}=await suite(t)
  assert.equal(a.codec,'br')
  assert.equal(common.codec,undefined)
  Object.assign(a,{codec:'unknown'})
  await manifest()
  assert.throws(start,/压缩格式/)
  assert.equal(trace.length,0)
  a.codec='br'
  a.bytes--
  await manifest()
  const app=start()
  await assert.rejects(app.ensure('test.a',signal()))
  assert.deepEqual(await readdir(join(app.root,'plugins')),[])
  a.bytes++
  await manifest()
  const good=start()
  await good.ensure('test.a',signal())
  assert.deepEqual(good.state().cached,['test.a'])
})

test('瞬时故障只重试一次，404 和取消不会产生额外的下载',async t=>{
  const {start,state,trace,a,b,common}=await suite(t)
  const f=start()
  state.status=404
  await assert.rejects(f.ensure('test.a',signal()),/获取失败/)
  assert.deepEqual(trace,['/'+a.key+'.ssm'])
  state.disconnect=true
  await f.ensure('test.a',signal())
  assert.equal(trace.filter(s=>s.includes(a.key)).length,3)
  assert.equal(trace.filter(s=>s.includes(common.key)).length,1)
  state.status=503
  const stop=new AbortController()
  const cancelled=f.ensure('test.b',stop.signal)
  setTimeout(()=>stop.abort(),140)
  await assert.rejects(cancelled,e=>e instanceof Error&&e.name==='AbortError')
  assert.equal(trace.filter(s=>s.includes(b.key)).length,1)
  state.status=502
  await f.ensure('test.b',signal())
  assert.equal(trace.filter(s=>s.includes(b.key)).length,3)
})

test('更新后仍可离线复用相同内容，旧版本同名不同内容的文件不会执行',async t=>{
  const {start,lib,manifest,base,data,trace,close}=await suite(t)
  const old=start()
  await old.ensure('test.a',signal())
  const bad=await old.ensure('test.b',signal())
  const raw=await readFile(bad)
  raw[0]^=1
  await writeFile(bad,raw)
  const count=trace.length
  await close()
  lib.revision='ab'.repeat(10)
  lib.version='1.3.0'
  await manifest()
  const next=new Features(base,data,()=>'')
  const path=await next.ensure('test.a',signal())
  assert.notEqual(old.root,next.root)
  assert.match(await readFile(path,'utf8'),/plugins\/a.mjs/)
  await assert.rejects(next.ensure('test.b',signal()),/缺少工具文件/)
  assert.deepEqual(next.state().cached,['test.a'])
  assert.equal(trace.length,count)
})
test('已完成的部分模块可见、可清理、可断点复用，尚未完整时不算就绪',async t=>{
  const {a,common,pack,start,trace}=await suite(t)
  const key='/'+common.key+'.ssm'
  const original=pack.get(key)!
  pack.delete(key)
  const app=start()
  await assert.rejects(app.ensure('test.a',signal()),/获取失败/)
  assert.deepEqual(app.state().cached,[])
  assert.equal(app.state().bytes,a.bytes)
  const second=start()
  assert.equal(second.state().usage['test.a'],a.bytes)
  assert.deepEqual(second.state().cached,[])
  const before=trace.length
  pack.set(key,original)
  await second.ensure('test.a',signal())
  assert.deepEqual(trace.slice(before),[key])
  assert.deepEqual(second.state().cached,['test.a'])
  await second.remove('test.a')
  pack.delete(key)
  await assert.rejects(second.ensure('test.a',signal()))
  assert.equal((await second.remove('test.a')).bytes,0)
  assert.deepEqual(await readdir(join(second.root,'plugins')),[])
})

test('同长损坏从两个工具的已就绪状态撤销，断网再检仍不可用，单次修复恢复共享引用',async t=>{
  const {start,lib,common,base,data,trace,a,b}=await suite(t)
  const f=start()
  await f.ensure('test.a',signal())
  await f.ensure('test.b',signal())
  assert.equal(f.state().cached.length,2)
  const path=join(f.root,common.path)
  const original=await readFile(path)
  const changed=Buffer.from(original)
  changed[0]^=1
  await writeFile(path,changed)
  const cold=new Features(base,data,()=>'')
  for(const version of [f,cold]){
    assert.deepEqual(version.state().cached,[])
    assert.deepEqual(version.state().damaged,['test.a','test.b'])
    assert.equal(version.state().bytes,a.bytes+b.bytes)
  }
  await assert.rejects(cold.ensure('test.a',signal()),/缺少工具文件/)
  assert.deepEqual(cold.state().cached,[])
  assert.deepEqual(await readFile(path),changed)
  const count=trace.length
  await f.ensure('test.b',signal())
  assert.equal(trace.length,count+1)
  assert.deepEqual(f.state().cached,['test.a','test.b'])
  assert.deepEqual(f.state().damaged,[])
  assert.equal(f.state().bytes,a.bytes+b.bytes+common.bytes)
  assert.deepEqual(await readFile(path),original)
  assert.ok(Object.hasOwn(lib.parts,common.path))
})
test('核对先前版本的实际文件，确认只影响快照中的完好副本。无仓库时仍保留本版',async t=>{
  const {start,lib,manifest,common,a,b,base,data,trace}=await suite(t)
  const version=async()=>{
    lib.revision=sha(Buffer.from(JSON.stringify({parts:lib.parts,initial:lib.initial}))).slice(0,20)
    await manifest()
  }
  await version()
  const first=start()
  await first.ensure('test.a',signal())
  await first.ensure('test.b',signal())
  const oldB=join(first.root,b.path)
  const custom=join(first.root,'plugins','说明 文档.txt')
  const oldA=join(first.root,a.path)
  await writeFile(custom,'用户自己的笔记')
  assert.equal(JSON.parse(await readFile(join(first.root,'revision.json'),'utf8')).owner,'super-slime')
  const saved=await readFile(oldB)
  delete lib.parts[b.path]
  delete lib.initial['test.b']
  await version()
  const app=new Features(base,data,()=>'')
  assert.notEqual(app.root,first.root)
  const files=app.earlier!
  await assert.rejects(files.clear('unapproved'),/重新查看/)
  const count=trace.length
  const report=await files.review()
  assert.equal(report.count,3)
  assert.equal(report.bytes,a.bytes+b.bytes+common.bytes)
  assert.equal(report.versions,1)
  assert.equal(app.state().bytes,0)
  const superseded=await files.review()
  await assert.rejects(files.clear(report.token),/重新查看/)
  await app.ensure('test.a',signal())
  assert.equal(app.state().bytes,a.bytes+common.bytes)
  const alt=Buffer.alloc(b.bytes,1)
  await writeFile(oldB,alt)
  assert.deepEqual(await files.clear(superseded.token),{count:2,bytes:a.bytes+common.bytes,skipped:1})
  await assert.rejects(files.clear(superseded.token),/重新查看/)
  await assert.rejects(readFile(oldA),/ENOENT/)
  assert.deepEqual(await readFile(oldB),alt)
  assert.equal(await readFile(custom,'utf8'),'用户自己的笔记')
  assert.equal((await files.review()).count,0)
  await app.ensure('test.a',signal())
  assert.deepEqual(app.state().cached,['test.a'])
  await writeFile(oldB,saved)
  assert.equal((await files.review()).count,1)
  assert.equal(trace.length,count)
})
test('旧版没有收据只核对当前库可验证的内容，保留无关项、多链接文件与损坏的收据',async t=>{
  const {start,lib,manifest,common,a,dir}=await suite(t)
  const {link}=await import('node:fs/promises')
  const old=start()
  await old.ensure('test.a',signal())
  const oldA=join(old.root,a.path)
  await link(oldA,join(dir,'用户 文件.mjs'))
  const extra=join(old.root,'chunks','other.mjs')
  await writeFile(extra,'untracked')
  const state=join(old.root,'state.json')
  const json=JSON.parse(await readFile(state,'utf8'))
  json['test.a'].push('chunks/other.mjs','../main/library.json','plugins/../history.json')
  await writeFile(state,JSON.stringify(json))
  lib.revision=sha(Buffer.from('other version')).slice(0,20)
  await manifest()
  const app=start()
  const previous=app.earlier!
  const list=await previous.review()
  assert.equal(list.count,1)
  assert.equal(list.bytes,common.bytes)
  assert.ok(list.unknown>=1)
  await writeFile(join(old.root,'revision.json'),JSON.stringify({owner:'super-slime',schema:1,parts:lib.parts,initial:lib.initial}))
  assert.equal((await previous.review()).count,0)
  await assert.rejects(previous.clear(list.token),/重新查看/)
  assert.equal(await readFile(extra,'utf8'),'untracked')
  assert.match(await readFile(oldA,'utf8'),/a\.mjs/)
})
