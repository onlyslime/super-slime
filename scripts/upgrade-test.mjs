// Before upgrading a workspace, compare the existing install with a freshly
// built ZIP. Also accepts two explicit inputs. Never reuse a real Data folder.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,readdir,stat,writeFile} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {unzipSync} from 'fflate'
import {closure} from '../src/shared/modules.ts'

const root=fileURLToPath(new URL('../',import.meta.url))
const args=process.argv.slice(2)
assert.ok(process.platform==='win32'&&[0,2].includes(args.length),'用法为 node scripts/upgrade-test.mjs [旧 ZIP 或目录  新 ZIP 或目录]')
const sources=args.length?args:['super-slime','super-slime.zip'].map(name=>join(root,'release',name))
const area=join(root,'artifacts','upgrade-check')
await mkdir(area,{recursive:true})
const work=await mkdtemp(join(area,'跨版本 验收-'))
console.log('隔离目录',work)
const data=join(work,'用户 文件','Data'),docs=join(work,'我的 文档'),output=join(work,'输出 副本'),offline=join(work,'断开 仓库')
const observer=join(work,'observe.cjs'),tmp=join(work,'临时 文件')
for(const dir of [data,docs,output,offline,tmp])await mkdir(dir,{recursive:true})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const write=async(path,bytes)=>{
  await mkdir(dirname(path),{recursive:true})
  await writeFile(path,bytes,{flag:'wx'})
}
const step=(id,options={})=>({id,options})
const workflow={id:randomUUID(),name:'整理 月报',steps:[step('dev.table',{separator:';'}),step('document.markdown')]}
const tools=['dev.sql','science.latex',...workflow.steps.map(s=>s.id)]
const settings={theme:'dark',scene:'ink',layout:'list',zoom:1.1,output,workflows:[workflow],
  favorites:['science.latex','dev.table','dev.sql'],disabled:['dev.regex'],recent:['dev.sql'],
  config:{'dev.lines':{order:'desc',unique:true}}}
const csv='月份;项目\n七月;研发 🌱\n八月;出行'
const expected='| 月份 | 项目 |\n| --- | --- |\n| 七月 | 研发 🌱 |\n| 八月 | 出行 |'

// Copy only the released service files, never an existing Data, runtime or user profile.
const serviceFile=/^main\/(?:[a-z]+\.json|(?:chunks\/)?[\w.-]+\.mjs)$/
const moduleFile=/^modules\/[a-f0-9]{64}\.ssm$/
async function load(input,label){
  let path=resolve(input),zip,archiveHash
  assert.ok(!path.startsWith('\\\\'),'请使用本机 ZIP 或目录')
  if((await stat(path)).isDirectory()){
    if(existsSync(join(path,'super-slime','checksums.json')))path=join(path,'super-slime')
    if(!existsSync(join(path,'checksums.json'))){
      const matches=(await readdir(path)).filter(f=>f==='super-slime.zip'||f.endsWith('-windows-x64-online.zip'))
      assert.equal(matches.length,1,'目录下应有 checksums.json 或单个 super-slime ZIP')
      path=join(path,matches[0])
    }
  }
  if((await stat(path)).isFile()){
    const raw=await readFile(path), sums=join(dirname(path),'SHA256SUMS.txt')
    archiveHash=sha(raw)
    if(existsSync(path+'.sha256')){
      assert.equal((await readFile(path+'.sha256','utf8')).trimEnd(),archiveHash+'  '+basename(path),basename(path)+' 摘要不匹配')
    }else if(existsSync(sums)){
      const line=(await readFile(sums,'utf8')).split(/\r?\n/).find(s=>s.slice(66)===basename(path))
      if(line)assert.equal(archiveHash,line.slice(0,64),basename(path)+' 摘要不匹配')
    }
    zip=unzipSync(raw,{filter:entry=>{
      const key=entry.name.replace(/^super-slime\//,'')
      return entry.originalSize<=20*1024*1024&&(key==='checksums.json'||serviceFile.test(key)||moduleFile.test(key))
    }})
  }
  const read=async name=>zip?Buffer.from(zip['super-slime/'+name]??zip[name]??[]):readFile(join(path,name))
  const checks=JSON.parse(await read('checksums.json'))
  assert.equal(checks.kind,'online','请选择 super-slime 的 Windows 程序目录或压缩包')
  const home=join(work,label+' 程序'),repo=join(work,label+' 仓库')
  await mkdir(repo)
  for(const [file,hash] of Object.entries(checks.files))if(serviceFile.test(file)){
    const bytes=await read(file)
    assert.equal(sha(bytes),hash,file)
    await write(join(home,file),bytes)
  }
  const lib=JSON.parse(await readFile(join(home,'main','library.json')))
  assert.equal(lib.platform,'windows')
  assert.equal(lib.version,checks.version)
  assert.match(lib.revision,/^[0-9a-f]{20}$/)
  const names=closure(lib,tools.flatMap(id=>lib.initial[id]))
  const parts=names.map(name=>{
    const p=lib.parts[name]
    assert.equal(p.path,name)
    assert.match(name,/^(plugins|chunks|vendor)\/[\w.-]+\.(?:mjs|cjs|woff2)$/)
    assert.match(p.key,/^[0-9a-f]{64}$/)
    return p
  })
  return {home,repo,lib,read,parts,archiveHash,cache:join(data,'features',lib.revision)}
}
const previous=await load(sources[0],'旧版'),current=await load(sources[1],'新版')
assert.notEqual(previous.lib.version,current.lib.version,'请分别指定更新前、更新后的两个构建')
const same=part=>previous.parts.some(p=>p.path===part.path&&p.hash===part.hash&&p.bytes===part.bytes)
const shared=current.parts.filter(same),changed=current.parts.filter(p=>!same(p))
assert.ok(shared.some(p=>p.remote),'两个版本没有相同的按需资源，不能验证离线复用')
const separate=previous.lib.revision!==current.lib.revision

// Feed only the exact pinned upstream bytes. The new repository deliberately
// contains no unchanged part, so it cannot conceal failed cross-version reuse.
async function provision(app,parts){
  for(const part of parts){
    const name=part.key+'.ssm'
    if(existsSync(join(app.repo,name)))continue
    let bytes
    if(part.remote){
      const source=part.font?'katex/dist/fonts/'+basename(part.path):
        {'vendor/katex.cjs':'katex/dist/katex.min.js','vendor/sql-formatter.cjs':'sql-formatter/dist/sql-formatter.min.js'}[part.path]
      assert.ok(source,'缺少本地测试资源 '+part.path)
      bytes=await readFile(join(root,'node_modules',source))
    }else bytes=await app.read('modules/'+name)
    assert.equal(sha(bytes),part.key,'请核对发行包及本地 npm 固定版本 '+part.path)
    await write(join(app.repo,name),bytes)
  }
}
await provision(previous,previous.parts)
await provision(current,changed)
console.log('清单',previous.lib.revision,'→',current.lib.revision,'相同',shared.length,'差异',changed.map(p=>p.path))

// NODE_OPTIONS also covers the service's forked workers. Fail on any fetch or
// accidental fallback to the developer's node_modules, even if a tool recovers.
await write(observer,String.raw`
const {appendFileSync}=require('node:fs')
const {subscribe}=require('node:diagnostics_channel')
const {fileURLToPath}=require('node:url')
const report=item=>appendFileSync(process.env.AUDIT,JSON.stringify(item)+'\n')
globalThis.fetch=async()=>{report({network:true});throw Error('离线验收禁止联网')}
subscribe('child_process',({process:p})=>{
  p.once('spawn',()=>report({start:p.pid}))
  p.once('exit',code=>report({exit:p.pid,code}))
})
require('node:module').registerHooks({resolve(name,ctx,next){
  const value=next(name,ctx)
  if(value.url.startsWith('file:')){
    const file=fileURLToPath(value.url)
    if(!file.startsWith(process.env.TEST_ROOT+'\\')){report({outside:true});throw Error('模块来源超出隔离目录')}
    if(file.endsWith('.cjs'))report({file})
  }
  return value
}})
`)
const sessions=[]
async function session(app,phase,test){
  const windows=process.env.SystemRoot,audit=join(work,phase+'.jsonl')
  const child=spawn(process.execPath,[join(app.home,'main','index.mjs')],{
    cwd:app.home,windowsHide:true,env:{
      SystemRoot:windows,WINDIR:windows,PATH:join(windows,'System32'),USERPROFILE:work,HOME:work,
      LOCALAPPDATA:join(work,'本地'),APPDATA:join(work,'漫游'),ProgramFiles:join(work,'程序'),TMP:tmp,TEMP:tmp,
      SUPER_SLIME_DATA:data,SUPER_SLIME_DOCUMENTS:docs,TEST_ROOT:work,AUDIT:audit,
      NODE_OPTIONS:'--require="'+observer.replaceAll('\\','/')+'"',NODE_PATH:'',
    }
  })
  const finished=new Promise(resolve=>child.once('close',code=>resolve(code)))
  const timeout=setTimeout(()=>child.kill(),90000)
  let stderr=''
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr=(stderr+chunk).slice(-1200)})
  const lines=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
  const done=new Map()
  async function receive(){
    const {value}=await lines.next()
    assert.ok(value,'服务提前退出 '+stderr)
    const msg=JSON.parse(value)
    if(msg.event==='task'&&['done','error','cancelled'].includes(msg.data.status))done.set(msg.data.id,msg.data)
    return msg
  }
  async function call(method,params={}){
    const id=randomUUID()
    child.stdin.write(JSON.stringify({id,method,params})+'\n')
    for(;;){
      const reply=await receive()
      if(reply.event)continue
      assert.equal(reply.id,id)
      if(reply.error)throw Error(reply.error)
      return reply.result
    }
  }
  const prepare=steps=>call('prepare',{steps,files:[],request:randomUUID()})
  async function run(steps,text,name){
    await prepare(steps)
    const id=await call('submit',{steps,text,files:[],name})
    while(!done.has(id))await receive()
    assert.equal(done.get(id).status,'done',done.get(id).error)
    return call('result',{id})
  }
  try{
    const boot=await call('boot')
    assert.equal(boot.root,data)
    assert.equal(boot.version,app.lib.version)
    await test({call,prepare,run,boot})
  }finally{
    child.stdin.end()
    const code=await finished
    clearTimeout(timeout)
    assert.equal(code,0,stderr)
  }
  const events=(await readFile(audit,'utf8')).trim().split('\n').map(JSON.parse)
  assert.ok(!events.some(e=>e.network||e.outside),'意外访问网络或开发依赖')
  const pids=events.filter(e=>e.start).map(e=>e.start)
  assert.ok(pids.length&&pids.every(pid=>events.some(e=>e.exit===pid&&e.code===0)),'子进程未正常退出')
  for(const name of ['sql-formatter','katex'])assert.ok(events.some(e=>e.file===join(app.cache,'vendor',name+'.cjs')),'未使用缓存 '+name)
  sessions.push({phase,version:app.lib.version,workers:pids.length})
  console.log(phase,app.lib.version,'服务和',pids.length,'个工作进程正常退出')
}

async function snapshot(app){
  const files={}
  for(const p of app.parts){
    const path=join(app.cache,p.path)
    const s=await stat(path,{bigint:true})
    assert.equal(s.nlink,1n,'不同版本不得通过硬链接共享可变文件')
    assert.equal(sha(await readFile(path)),p.hash,p.path+' 缓存内容错误')
    files[p.path]=[s.ino,s.mtimeNs]
  }
  files.state=sha(await readFile(join(app.cache,'state.json')))
  return files
}
async function formula({run,call},app){
  const value=await run([step('science.latex')],'$$\\frac{1}{3}$$')
  assert.equal(value.latex,'\\frac{1}{3}')
  const fonts=await call('formula.fonts')
  assert.deepEqual(fonts.map(f=>sha(Buffer.from(f.data,'base64'))).sort(),app.parts.filter(p=>p.font).map(p=>p.hash).sort())
}
async function exercise(api,app,prepared=false){
  const {call,run}=api
  await assert.rejects(api.prepare([step('dev.regex')]),/已停用|已禁用/)
  if(!prepared)await formula(api,app)
  const sql=await run([step('dev.sql')],"select city from reports where city='杭州';")
  assert.match(sql.text,/SELECT\s+city\s+FROM/)
  assert.ok(sql.text.includes("'杭州'"))
  const {name,steps}=(await call('boot')).settings.workflows[0]
  assert.equal((await run(steps,csv,name)).markdown,expected)
  const state=await call('features')
  assert.ok(tools.every(id=>state.cached.includes(id)))
  assert.deepEqual(state.damaged??[],[])
  assert.equal(state.bytes,app.parts.reduce((sum,p)=>sum+p.bytes,0))
}
function checkProfile({boot}){
  for(const [key,value] of Object.entries({...settings,repository:offline}))assert.deepEqual(boot.settings[key],value,key+' 升级后变化')
  assert.equal(boot.features.source,offline)
  assert.ok(boot.tasks.some(t=>t.name===workflow.name&&t.status==='done'&&!t.retryable))
}
let saved
await session(previous,'01 旧版首次',async api=>{
  assert.deepEqual(api.boot.features.cached,[])
  await api.call('settings',{...settings,repository:previous.repo})
  await exercise(api,previous)
  saved=await api.call('exportText',{ext:'md',text:expected})
  assert.equal(dirname(saved),output)
  await api.call('settings',{repository:offline})
})
const oldFiles=await snapshot(previous)
await session(current,'02 升级',async api=>{
  checkProfile(api)
  const review=await api.call('features.previous')
  assert.equal(review.count,separate?previous.parts.length:0)
  assert.equal(review.unknown,0)
  const intact=closure(current.lib,current.lib.initial['science.latex']).every(name=>same(current.lib.parts[name]))
  if(intact)await formula(api,current)
  // An old adapter at the same path but with a different digest is not usable.
  const adapter=current.lib.parts[current.lib.initial['dev.sql'][0]]
  if(!same(adapter)&&!adapter.remote){
    await assert.rejects(api.prepare([step('dev.sql')]),/仓库|功能文件/)
    assert.ok(!(await api.call('features')).cached.includes('dev.sql'))
  }
  await api.call('settings',{repository:current.repo})
  await exercise(api,current,intact)
  await api.call('settings',{repository:offline})
})
const newFiles=await snapshot(current)
assert.deepEqual(await snapshot(previous),oldFiles,'升级修改了旧版缓存')
if(separate)for(const p of shared)assert.notEqual(oldFiles[p.path][0],newFiles[p.path][0])
for(const [app,phase] of [[previous,'03 旧版回退'],[current,'04 新版重启']]){
  await session(app,phase,async api=>{
    checkProfile(api)
    assert.ok(tools.every(id=>api.boot.features.cached.includes(id)))
    await exercise(api,app)
  })
  assert.deepEqual(await snapshot(previous),oldFiles)
  assert.deepEqual(await snapshot(current),newFiles)
}
assert.deepEqual(await readdir(offline),[])
assert.equal(await readFile(saved,'utf8'),expected)
assert.doesNotMatch(await readFile(join(data,'history.json'),'utf8'),/研发 🌱|杭州|select city/)
const result={from:previous.lib.version,to:current.lib.version,separate,tools,shared:shared.length,
  reusedBytes:shared.reduce((sum,p)=>sum+p.bytes,0),changed:changed.map(p=>p.path)}
const releases=[previous,current].map(app=>({version:app.lib.version,revision:app.lib.revision,sha256:app.archiveHash}))
await write(join(work,'result.json'),JSON.stringify({...result,releases,sessions},null,2))
console.log('跨版本离线验收通过',result)
