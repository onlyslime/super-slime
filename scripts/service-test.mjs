// Windows release acceptance. Only Node built-ins, real installed artifacts and local fixtures.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir, release as osRelease } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'

if (process.platform !== 'win32' || !process.argv[2]) {
  throw new Error('用法为 node scripts/service-test.mjs <解压后的 super-slime 根目录> [--no-engines]')
}
const root = fileURLToPath(new URL('../',import.meta.url))
const home = resolve(process.argv[2])
const main = join(home,'main')
const entry = join(main,'index.mjs')
const runtime = process.execPath
const json = async path => JSON.parse(await readFile(path,'utf8'))
const manifest = await json(join(main,'tools.json'))
const library = await json(join(main,'library.json'))
const wordPath = 'vendor/docx.cjs'
const repository = join(home,'modules')
assert.equal(manifest.development,false,'请选择正式发布包')
assert.ok(existsSync(entry) && existsSync(join(main,'worker.mjs')))
assert.deepEqual(await json(join(repository,'library.json')),library)
async function vendorFiles() {
  const expected={
    'pdf-lib':'dist/pdf-lib.min.js','@pdf-lib/fontkit':'dist/fontkit.umd.min.js',
    katex:'dist/katex.min.js','sql-formatter':'dist/sql-formatter.min.js',
    jsqr:'dist/jsQR.js',exifr:'dist/full.umd.js',
    docx:'dist/index.cjs',
  }
  const remote=Object.values(library.parts).filter(part=>part.remote)
  const fonts=remote.filter(p=>p.font)
  assert.equal(remote.length,Object.keys(expected).length+fonts.length)
  const lock=await json(join(root,'package-lock.json'))
  const files=[]
  for (const [id,subpath] of Object.entries(expected)) {
    const path='vendor/'+basename(id)+'.cjs'
    const pkg=join(root,'node_modules',id)
    const version=lock.packages['node_modules/'+id].version
    assert.equal((await json(join(pkg,'package.json'))).version,version)
    const part=library.parts[path]
    if (id==='docx') {
      assert.equal(version,'9.21.0')
      assert.equal(part.size,1119068)
      assert.equal(part.hash,'e531946b0c8c00c8451ca6978bb7aee5ae706c737299b8d28b3d2c02d491a3c1')
    }
    const url='https://cdn.jsdelivr.net/npm/'+id+'@'+version+'/'+subpath
    assert.equal(part.remote,url)
    const file=join(pkg,subpath)
    const bytes=await readFile(file)
    assert.equal(part.size,bytes.length)
    assert.equal(part.bytes,bytes.length)
    assert.equal(part.hash,sha(bytes))
    assert.equal(part.key,part.hash)
    files.push({url,file,path})
  }
  const expectedFonts=await json(join(root,'scripts/katex-fonts.json'))
  assert.equal(fonts.length,20)
  assert.equal(fonts.length,expectedFonts.length)
  for(const {file,family,weight,style,sha256} of expectedFonts){
    const item=library.parts['vendor/'+file]
    const source=join(root,'node_modules','katex','dist','fonts',file)
    const data=await readFile(source)
    assert.equal(sha(data),sha256)
    assert.deepEqual(item.font,{family,weight,style})
    assert.equal(item.remote,'https://cdn.jsdelivr.net/npm/katex@'+lock.packages['node_modules/katex'].version+'/dist/fonts/'+file)
    assert.equal(item.size,data.length)
    assert.equal(item.key,sha256)
    assert.deepEqual(Object.keys(library.initial).filter(k=>library.initial[k].includes(item.path)),['science.latex'])
    files.push({url:item.remote,file:source,path:item.path})
  }
  assert.doesNotMatch(await readFile(join(home,'web','app.css'),'utf8'),/media\/KaTeX_/)
  assert.equal((await readdir(join(home,'web'),{recursive:true})).filter(f=>basename(f).startsWith('KaTeX_')).length,0)
  return files
}
const local = resolve(root,'.cache','engines')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const providers = await vendorFiles()
const scratch = resolve(tmpdir())
const work = await mkdtemp(join(scratch,'super-slime-服务 验收-'))
const data = join(work,'应用 数据'), docs = join(work,'本地 文档'), temp = join(work,'临时 任务')
const source = join(work,'用户 原稿'), out = join(work,'导出 结果'), empty = join(work,'空白 仓库')
const badRepo = join(work,'损坏 功能仓库'), badEngine = join(work,'缺失 组件')
const audit = join(work,'进程 观察'), observer = join(work,'observe.cjs')
const stash = join(data,'features',library.revision)
const marker = 'super-slime-test-' + randomUUID()
const envName = 'SUPER_SLIME_TEST_PRIVATE'
const inside = (base,path) => {
  const rel=relative(base,path)
  return rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep)
}
const put = async (file,bytes) => {
  assert.ok(inside(work,file))
  await mkdir(dirname(file),{recursive:true})
  await writeFile(file,bytes,{flag:'wx'})
  return file
}
const label = '[super-slime ' + manifest.version + ']'
const log = (...items) => console.log(label,...items)
const step = (id,options={}) => ({id,options})
const job = (steps,extra={}) => ({steps:Array.isArray(steps)?steps:[step(steps)],files:[],text:'',folder:'',...extra})
const terminal = task => ['done','error','cancelled'].includes(task.status)
const synthetic = '第一行\r\n甲组 本地样本 2026\r\n'
const changes = [step('document.encoding',{to:'utf8bom'}),step('document.replace',{find:'甲组',replacement:'乙组'})]
const workflow = {
  id:'test-local-pipeline',name:'表格工作流',
  steps:[
    step('dev.convert',{from:'jsonl',to:'yaml'}),step('dev.convert',{from:'yaml',to:'csv'}),
    step('dev.table'),step('document.markdown'),
  ],
}
const rows = '{"编号":9007199254740993,"备注":"预算 报表"}\n{"编号":2,"备注":"中文🌱"}\n'
const expected = '| 编号 | 备注 |\n| --- | --- |\n| 9007199254740993 | 预算 报表 |\n| 2 | 中文🌱 |'

// Keep the actual app, IPC, installers and module loader. The application receives
// only the pinned, byte-checked npm files, from disk and only on first boot.
// No requests are forwarded to a network transport.
const observe = String.raw`
const { readFileSync,writeFileSync } = require('node:fs')
const { join, basename } = require('node:path')
const { randomUUID } = require('node:crypto')
const { fileURLToPath } = require('node:url')
const { subscribe } = require('node:diagnostics_channel')
const { registerHooks } = require('node:module')
function report(item) {
  writeFileSync(join(process.env.SLIME_AUDIT,randomUUID()+'.json'),JSON.stringify(item),{flag:'wx'})
}
report({pid:process.pid,parent:process.ppid})
subscribe('child_process', ({process:child}) => {
  child.once('spawn',()=>{
    const name=basename(child.spawnfile||'').toLowerCase()
    const media=['ffmpeg.exe','ffprobe.exe','whisper-cli.exe'].includes(name)
    const args=child.spawnargs||[]
    const model=args.indexOf('-m')
    report({pid:child.pid,parent:process.pid,...(media?{
      engine:name,entry:child.spawnfile,boot:process.env.SLIME_PHASE,
      version:args.includes('-version')||args.includes('--version'),
      ...(name==='whisper-cli.exe' && model>=0?{model:args[model+1]}:{})
    }:{})})
  })
  child.once('exit',code=>report({stopped:child.pid,code}))
})
const sources=JSON.parse(process.env.SLIME_SOURCES)
globalThis.fetch = async (url,options={}) => {
  const part=sources.find(item=>item.url===String(url))
  if (part && (options.method??'GET')==='GET' && options.redirect==='error' &&
      options.credentials==='omit' && options.referrerPolicy==='no-referrer') {
    options.signal?.throwIfAborted()
    report({asset:part.path})
    return new Response(readFileSync(part.file),{status:200})
  }
  report({unexpectedFetch:true})
  throw new Error('离线验收禁止联网')
}
registerHooks({ resolve(specifier,context,next) {
  const result = next(specifier,context)
  if (result.url.startsWith('file:') && /\/(?:vendor\/docx\.cjs|node_modules\/docx\/dist\/index\.[cm]js)$/.test(result.url)) {
    report({word:fileURLToPath(result.url),boot:process.env.SLIME_PHASE})
  }
  if (result.url.startsWith('file:') && /\/node_modules\/(?:sharp\/(?:lib|dist)\/index\.[cm]?js|@napi-rs\/canvas\/index\.js|pdfjs-dist\/legacy\/build\/pdf\.mjs)$/.test(result.url)) {
    report({module:fileURLToPath(result.url)})
  }
  return result
} })
`

function environment(firstBoot) {
  const win = process.env.SystemRoot ?? 'C:\\Windows'
  return {
    SystemRoot:win,WINDIR:win,OS:'Windows_NT',SystemDrive:win.slice(0,2),ComSpec:join(win,'System32','cmd.exe'),
    PATH:join(win,'System32')+';'+win,PATHEXT:'.COM;.EXE;.BAT;.CMD',PROCESSOR_ARCHITECTURE:'AMD64',
    USERPROFILE:work,HOME:work,LOCALAPPDATA:join(work,'Local'),APPDATA:join(work,'Roaming'),
    ProgramFiles:join(work,'Programs'),TEMP:temp,TMP:temp,
    NODE_OPTIONS:'--require="'+observer.replaceAll('\\','/')+'"',NODE_PATH:'',
    SUPER_SLIME_DATA:data,SUPER_SLIME_DOCUMENTS:docs,SLIME_AUDIT:audit,[envName]:marker,
    SLIME_SOURCES:JSON.stringify(firstBoot?providers:[]),
    SLIME_PHASE:firstBoot?'first':'reuse',
  }
}

class Service {
  number = 0
  pending = new Map()
  tasks = new Map()
  installs = []
  featureEvents = []
  featureTransfers = []
  signals = new EventEmitter()
  stderr = ''
  error = undefined
  constructor(firstBoot=false) {
    const child = this.child = spawn(runtime,[entry],{
      cwd:home,env:environment(firstBoot),windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],
    })
    child.on('error',e=>this.fail(e))
    child.stdin.on('error',e=>this.fail(e))
    child.stderr.setEncoding('utf8').on('data',value=>{this.stderr=(this.stderr+value).slice(-1600)})
    createInterface({ input:child.stdout,crlfDelay:Infinity }).on('line',line=>{
      try {
        const message=JSON.parse(line)
        if (message.event === 'task') {
          const task=message.data
          const previous=this.tasks.get(task.id) ?? []
          assert.ok(task.progress >= (previous.at(-1)?.progress ?? 0) && task.progress<=1,'任务进度倒退或超界')
          previous.push(task)
          this.tasks.set(task.id,previous)
          this.signals.emit('task',task)
        } else if (message.event === 'installation') this.installs.push(message.data)
        else if (message.event === 'featureProgress') {
          const {id,request,received,total,progress}=message.data
          assert.ok(manifest.tools.some(tool=>tool.id===id))
          assert.ok(typeof request==='string'&&request)
          assert.ok(total>0 && received>=0 && received<=total && progress===received/total)
          this.featureTransfers.push(message.data)
        } else if (message.event === 'features') this.featureEvents.push(message.data)
        else if(message.event === 'engineState') assert.ok(Array.isArray(message.data)&&message.data.every(e=>typeof e.id==='string'))
        else {
          const p=this.pending.get(message.id)
          assert.ok(p,'服务响应缺少对应请求 '+(message.event??message.id))
          this.pending.delete(message.id)
          clearTimeout(p.timer)
          if (message.error) p.reject(new Error(message.error))
          else p.resolve(message.result)
        }
      } catch(e) {this.fail(e)}
    })
    this.exited = new Promise(resolve=>child.once('close',(code,signal)=>{
      if (this.pending.size || !this.stopping) this.fail(new Error('服务意外退出 '+code+' '+this.stderr))
      resolve({code,signal})
    }))
  }
  fail(error) {
    this.error ??= error
    for (const p of this.pending.values()) {clearTimeout(p.timer);p.reject(this.error)}
    this.pending.clear()
    this.signals.emit('failure',this.error)
  }
  send(items) {
    if (this.error) throw this.error
    const lines=[]
    const replies=items.map(([method,params={}])=>{
      const id=String(++this.number)
      lines.push(JSON.stringify({id,method,params}))
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>this.fail(new Error('调用超时 '+method)),120_000)
        this.pending.set(id,{resolve,reject,timer})
      })
    })
    this.child.stdin.write(lines.join('\n')+'\n')
    return replies
  }
  call(method,params) {return this.send([[method,params]])[0]}
  async prepare(steps,files=[]) {
    const request=randomUUID()
    return this.call('prepare',{request,steps:typeof steps==='string'?[step(steps)]:steps,files})
  }
  async wait(id,match=terminal) {
    if (this.error) throw this.error
    const present=this.tasks.get(id)?.find(match)
    if (present) return present
    return new Promise((resolve,reject)=>{
      const done=(task,error)=>{
        clearTimeout(timer)
        this.signals.off('task',listen)
        this.signals.off('failure',failure)
        if (error) reject(error)
        else resolve(task)
      }
      const listen=task=>{if (task.id===id && match(task)) done(task)}
      const failure=error=>done(undefined,error)
      const timer=setTimeout(()=>failure(new Error('等待任务超时 '+id)),90_000)
      this.signals.on('task',listen)
      this.signals.on('failure',failure)
    })
  }
  async finish(id,status='done') {
    const task=await this.wait(id)
    assert.equal(task.status,status,task.name+' '+(task.error??task.status))
    assert.ok(task.ended && task.ended>=task.created)
    const result=await this.call('result',{id})
    if (status==='done') {
      assert.equal(task.progress,1)
      assert.ok(result)
      if (result.files?.length) {
        assert.ok(task.folder)
        for (const file of result.files) {
          assert.ok(inside(task.folder,file),'结果不在任务目录')
          assert.ok((await stat(file)).isFile())
        }
      }
    } else {assert.equal(result,null);assert.equal(task.folder,undefined)}
    return {task,result}
  }
  async run(payload,status='done') {return this.finish(await this.call('submit',payload),status)}
  async close() {
    this.stopping=true
    this.child.stdin.end()
    const timer=setTimeout(()=>{ this.fail(new Error('未正常结束服务'));this.child.kill() },15_000)
    const end=await this.exited
    clearTimeout(timer)
    if (this.error) throw this.error
    assert.deepEqual(end,{code:0,signal:null},'服务退出异常 '+this.stderr)
  }
}

async function checkLibrary() {
  assert.equal(library.platform,'windows')
  assert.equal(library.version,manifest.version)
  assert.deepEqual(Object.keys(library.initial).sort(),manifest.tools.map(t=>t.id).sort())
  for (const t of manifest.tools) {
    const parts=library.initial[t.id]
    assert.equal(parts[0],'plugins/'+t.group+'.mjs')
    for (const name of parts) assert.ok(Object.hasOwn(library.parts,name),t.id+' 未找到启动模块')
  }
  for (const [name,part] of Object.entries(library.parts)) {
    assert.equal(part.path,name)
    for (const dependency of part.imports) assert.ok(Object.hasOwn(library.parts,dependency),name+' 缺少依赖')
    assert.match(part.key,/^[0-9a-f]{64}$/)
    const path=join(repository,part.key+'.ssm')
    if (part.remote) {
      assert.ok(!existsSync(path),'不应内置远程依赖')
      continue
    }
    const archive=await readFile(path)
    assert.equal(archive.length,part.size)
    assert.equal(sha(archive),part.key)
    assert.ok(part.codec===undefined||part.codec==='br')
    assert.ok(part.bytes<=20*1024*1024)
    const decode=part.codec==='br'?brotliDecompressSync:gunzipSync
    const bytes=decode(archive,{maxOutputLength:part.bytes})
    assert.equal(bytes.length,part.bytes)
    assert.equal(sha(bytes),part.hash)
  }
  log('工具入口和依赖清单核对通过 ·',Object.keys(library.parts).length,'个分块')
}

async function checkCache(service) {
  const state=await service.call('features')
  assert.equal(state.modular,true)
  const indexed=existsSync(join(stash,'state.json')) ? await json(join(stash,'state.json')) : {}
  const files = new Set()
  const sizes = {}
  for (const [id,parts] of Object.entries(indexed)) {
    assert.ok(Object.hasOwn(library.initial,id))
    assert.equal(new Set(parts).size,parts.length)
    sizes[id]=0
    for (const part of parts) {
      assert.ok(Object.hasOwn(library.parts,part))
      files.add(part)
      sizes[id]+=library.parts[part].bytes
    }
  }
  let total=0
  for (const part of files) {
    const bytes=await readFile(join(stash,part))
    assert.equal(sha(bytes),library.parts[part].hash)
    assert.equal(bytes.length,library.parts[part].bytes)
    total+=bytes.length
  }
  const receipt=await json(join(stash,'revision.json'))
  assert.equal(receipt.owner,'super-slime')
  assert.deepEqual(receipt.parts,library.parts)
  assert.deepEqual(receipt.initial,library.initial)
  assert.equal('repository' in receipt,false)
  assert.deepEqual(state.damaged,[])
  assert.deepEqual(state.usage,sizes)
  assert.equal(state.bytes,total,'共享模块应当只计入一次总大小')
  assert.deepEqual([...state.cached].sort(),Object.keys(indexed).sort())
  const physical=(await readdir(stash,{recursive:true})).map(n=>n.replaceAll('\\','/'))
    .filter(n=>!['state.json','revision.json','chunks','plugins','vendor'].includes(n)).sort()
  assert.deepEqual(physical,[...files].sort(),'功能缓存应无残留文件')
  return state
}

async function startup(service) {
  const boot=await service.call('boot')
  assert.equal(boot.version,manifest.version)
  assert.equal(boot.root,data)
  assert.equal(boot.defaultOutput,join(docs,'super-slime'))
  assert.ok(Number(boot.runtime.split('.')[0])>=24)
  assert.equal(boot.features.modular,true)
  assert.deepEqual(boot.features,await service.call('features'))
  assert.deepEqual(boot.tools.map(t=>t.id),manifest.tools.map(t=>t.id))
  assert.equal(new Set(boot.tools.map(t=>t.id)).size,boot.tools.length)
  assert.ok(boot.tools.every(t=>!('group' in t)))
  assert.ok(boot.engines.every(e=>!e.path && !e.error),'隔离环境预期未预装外部组件')
  assert.deepEqual(boot.tasks,[])
  assert.equal(boot.settings.tray,false)
  assert.equal(boot.settings.hotkey,false)
  log('Node',boot.runtime,'·',boot.tools.length,'个工具 · 新建数据和文档目录')
  const state=await checkCache(service)
  assert.deepEqual(state.cached,[])
  assert.ok(state.local)
  assert.equal(resolve(state.source),repository)
  assert.deepEqual([...state.providers].sort(),providers.map(p=>p.url).sort())
  assert.equal(state.version,boot.version)
  const settings=await service.call('settings',{
    engineFolder:process.argv.includes('--no-engines') ? empty : local,
    workflows:[workflow],favorites:['dev.json','dev.json','invalid.tool'],
    disabled:['dev.radix'],theme:'dark',config:{'system.windows':{note:marker},'science.doi':{note:marker}},
  })
  assert.deepEqual(settings.favorites,['dev.json'])
  assert.deepEqual(settings.config,{})
  assert.deepEqual(settings.workflows,[workflow])
  await assert.rejects(service.prepare('dev.radix'),/停用/)
  await assert.rejects(service.call('submit',job('dev.radix',{text:'5'})),/停用/)
  await service.call('settings',{disabled:[]})
  await assert.rejects(service.call('settings',{workflows:[{name:'错误流程',steps:[step('system.env'),step('dev.json')]}]}),/单独运行|单独确认/)
  await assert.rejects(service.call('settings',{output:'relative'}),/本地目录/)
  await assert.rejects(service.call('submit',job([step('dev.json'),step('document.encoding')])),/格式不匹配/)
  await assert.rejects(service.call('submit',job('dev.uuid',{steps:[step('dev.uuid',{count:5001})]})),/取值|数量/)
  await assert.rejects(service.call('submit',job('dev.json',{folder:'relative'})),/本地输出/)
  await assert.rejects(service.call('submit',job([])),/步骤/)
  await assert.rejects(service.call('prepare',{request:'empty',steps:[],files:[]}),/无效/)
  await assert.rejects(service.call('features.remove',{id:'dev.json'}),/未缓存/)
  return boot
}

async function firstInstall(service) {
  const ready=await service.prepare('dev.json')
  assert.ok(ready.engines.every(e=>!e.path))
  const one=await checkCache(service)
  assert.deepEqual(one.cached,['dev.json'])
  assert.ok(one.bytes>0)
  const file=join(stash,library.initial['dev.json'][0])
  const before=await stat(file)
  await Promise.all([service.prepare('dev.json'),service.prepare('dev.convert')])
  const two=await checkCache(service)
  assert.equal(two.bytes,one.bytes)
  assert.ok(two.usage['dev.convert'] && two.usage['dev.json'])
  await service.call('features.remove',{id:'dev.json'})
  const rest=await checkCache(service)
  assert.deepEqual(rest.cached,['dev.convert'])
  assert.equal((await stat(file)).mtimeMs,before.mtimeMs)
  await service.call('features.remove',{id:'dev.convert'})
  assert.equal((await checkCache(service)).bytes,0)
  assert.ok(!existsSync(file))
  await service.call('settings',{repository:empty})
  await assert.rejects(service.prepare('dev.json'),/仓库/)
  const part=library.parts[library.initial['dev.json'][0]]
  await put(join(badRepo,part.key+'.ssm'),Buffer.alloc(part.size))
  await service.call('settings',{repository:badRepo})
  await assert.rejects(service.prepare('dev.json'),/校验/)
  assert.equal((await checkCache(service)).bytes,0)
  assert.ok(!existsSync(file))
  await service.call('settings',{repository:''})
  const request=randomUUID()
  const [loading,stopped]=service.send([
    ['prepare',{steps:[step('dev.sql')],files:[],request}],['prepare.cancel',{request}],
  ])
  await Promise.all([assert.rejects(loading,/停止|取消/),stopped])
  await checkCache(service)
  assert.ok(service.featureEvents.some(f=>f.cached.includes('dev.json')))
  log('功能仓库首次安装、共享与移除、缺包、损坏文件拦截和取消通过')
  await service.prepare('dev.json')
  const pretty=await service.run(job([step('dev.json',{indent:'0',sort:true})],{text:'{"z":"'+marker+'","a":9007199254740993}'}))
  assert.equal(pretty.result.text,'{"a":9007199254740993,"z":"'+marker+'"}')
  await service.prepare('document.diff')
  const compare=await service.run(job([step('document.diff',{other:'相同\n新增内容\n',mode:'line'})],{text:'相同\n旧内容\n'}))
  assert.deepEqual(compare.result.diff.map(part=>[part.kind,part.value]),[['same','相同\n'],['remove','旧内容\n'],['add','新增内容\n']])
  const prepared=await service.prepare(workflow.steps)
  const table=await service.run(job(workflow.steps,{name:workflow.name,text:rows}))
  assert.equal(table.result.markdown,expected)
  assert.equal(table.result.text,expected)
  assert.ok(table.task.logs.some(line=>line.includes('第 4 / 4 步')))
  const measured=await checkCache(service)
  assert.ok(measured.bytes>prepared.features.bytes,'工作流首次使用时应继续加载按格式选择的分块')
  const environment=await service.run(job([step('system.env',{filter:envName})]))
  assert.equal(environment.result.table.rows.length,1)
  assert.equal(environment.result.table.rows[0][2],'已隐藏')
  assert.ok(!JSON.stringify(environment.result).includes(marker))
  const invalid=await service.run(job('dev.json',{text:'{"data":"'+marker+'",}'}),'error')
  assert.match(invalid.task.error,/JSON/)
  log('开发工具、动态分块、四步工作流、环境变量遮盖和错误输入通过')
}

async function checkFiles(service) {
  const a=await put(join(source,'甲 目录','报告 01.txt'),synthetic)
  const b=await put(join(source,'乙 目录','报告 01.txt'),synthetic)
  const broken=await put(join(source,'截断 编码.txt'),Buffer.from([0xff,0xfe,0x41]))
  const descriptions=await service.call('describe',{files:[a,source]})
  assert.equal(descriptions[0].name,basename(a))
  assert.equal(descriptions[0].size,Buffer.byteLength(synthetic))
  assert.equal(descriptions[1].folder,true)
  assert.equal(await service.call('readText',{path:a}),synthetic)
  await assert.rejects(service.call('describe',{files:['relative.txt']}),/本地/)
  await assert.rejects(service.call('readText',{path:broken}))
  const exported=await Promise.all(Array.from({length:8},(_,i)=>service.call('exportText',{ext:'csv',text:'项目\n第 '+(i+1)+' 行'})))
  assert.equal(new Set(exported).size,exported.length)

  for (const [i,file] of exported.entries()) {
    assert.equal(dirname(file),join(docs,'super-slime'))
    assert.equal(await readFile(file,'utf8'),'\ufeff项目\n第 '+(i+1)+' 行')
  }
  await service.call('settings',{output:out})
  const sentinel=await put(join(out,'保留 原件.txt'),synthetic)
  const first=await service.run(job('document.encoding',{files:[a,broken]}),'error')
  assert.match(first.task.error,/编码/)
  assert.deepEqual(await readdir(out),[basename(sentinel)],'部分失败时不应发布第一份文件')
  assert.deepEqual(await readFile(broken),Buffer.from([0xff,0xfe,0x41]))
  await service.prepare(changes,[a,b])
  const batch=await service.run(job(changes,{files:[a,b],name:'批量 / 转码'}))
  assert.equal(dirname(batch.task.folder),out)
  assert.equal(new Set(batch.result.files).size,2)
  assert.equal((await readdir(batch.task.folder)).length,2)
  for (const file of batch.result.files) {
    assert.equal(await readFile(file,'utf8'),'\ufeff'+synthetic.replace('甲组','乙组'))
  }
  const digest=sha(Buffer.from(synthetic))
  const verify=await service.run(job([step('file.hash',{expected:digest+'\n'+digest})],{files:[a,b]}))
  assert.equal(verify.result.table.rows.length,2)
  assert.ok(verify.result.table.rows.every(row=>row[2]===digest && row[3]==='一致'))
  for (const file of [a,b,sentinel]) assert.equal(await readFile(file,'utf8'),synthetic)
  const missing=join(source,marker+'.txt')
  const failed=await service.run(job('document.encoding',{files:[missing],folder:source}),'error')
  assert.ok(failed.task.error.includes(marker))
  const originalJob=await service.call('retryInput',{id:failed.task.id})
  assert.deepEqual(originalJob.files,[missing])
  assert.equal(originalJob.folder,source)
  await assert.rejects(service.call('describe',{files:[missing]}),/找不到/)
  const [placeholder]=await service.call('describe',{files:[missing],includeMissing:true})
  assert.equal(placeholder.path,missing)
  assert.equal(placeholder.missing,true)
  const original=await put(missing,'补齐输入后重试')
  const retried=await service.finish(await service.call('retry',{id:failed.task.id}))
  assert.notEqual(retried.task.id,failed.task.id)
  assert.equal(dirname(retried.task.folder),source,'使用与原件相同的父目录时应创建独立结果目录')
  assert.notEqual(retried.result.files[0],original)
  for (const path of [original,...retried.result.files]) assert.equal(await readFile(path,'utf8'),'补齐输入后重试')
  log('文件描述、导出、失败回滚、同名批量输出、摘要和失败重试通过')
  return {a,b,sentinel,failed:failed.task.id}
}

async function queue(service,{a}) {
  const before=(await readdir(out)).sort()
  const blocking=job([step('document.replace',{find:'甲组',replacement:'队列'})],{files:Array(320).fill(a)})
  const parallel=job('file.hash',{files:Array(220).fill(a)})
  const pending=job('dev.json',{text:'{"ready":true}'})
  const [x,y,z,removed]=service.send([
    ['submit',blocking],['submit',parallel],['submit',pending],['features.remove',{id:'dev.json'}],
  ])
  const [one,two,three]=await Promise.all([x,y,z,assert.rejects(removed,/等待|进行|执行/)])
  assert.equal(service.tasks.get(three).at(-1).status,'queued')
  await service.call('cancel',{id:three})
  const cancelled=await service.finish(three,'cancelled')
  assert.equal(cancelled.task.started,undefined)
  const retry=await service.call('retry',{id:three})
  await service.wait(one,t=>t.message==='正在处理'||terminal(t))
  assert.ok(!terminal(service.tasks.get(one).at(-1)),'应当在第一个 worker 正在执行时取消')
  await service.call('cancel',{id:one})
  await service.finish(one,'cancelled')
  const second=await service.finish(two)
  assert.equal(second.result.table.rows.length,220)
  assert.deepEqual(JSON.parse((await service.finish(retry)).result.text),{ready:true})
  assert.deepEqual((await readdir(out)).sort(),before,'取消任务不应留下输出或暂存文件夹')
  assert.equal((await service.call('list')).filter(t=>!terminal(t)).length,0)
  log('双任务并行、队列取消、运行中取消、重试和暂存目录释放通过')
}

async function vendorTools(service,reuse=false) {
  const offset=service.featureTransfers.length
  await service.prepare('dev.sql')
  const progress=service.featureTransfers.slice(offset)
  if(progress.length){
    assert.ok(progress.every(t=>t.id==='dev.sql' && t.request===progress[0].request))
    assert.equal(progress[0].received,0)
    assert.equal(progress.at(-1).progress,1)
  }
  const sql=await service.run(job('dev.sql',{text:"select city from reports where city='杭州';"}))
  assert.match(sql.result.text,/SELECT\s+city\s+FROM/)
  assert.ok(sql.result.text.includes("'杭州'"))
  await service.prepare('science.calculator')
  const math=await service.run(job('science.calculator',{text:'sqrt(3^2+4^2)\n5!'}))
  assert.equal(math.result.text,'5\n120')
  await service.prepare('science.unit')
  assert.equal((await service.run(job('science.unit',{text:'2.5'}))).result.text,'250')
  const fonts=providers.filter(f=>f.path.endsWith('.woff2'))
  const fontCalls=async()=>(await observed()).filter(e=>e.asset?.endsWith('.woff2')).length
  if(fonts.length)assert.equal(await fontCalls(),reuse?fonts.length:0)
  const start=service.featureTransfers.length
  await service.prepare('science.latex')
  if(fonts.length){
    const progress=service.featureTransfers.slice(start)
    assert.ok(progress.length>1&&progress.at(-1).progress===1)
    assert.ok(progress.every((t,i)=>!i||progress[i-1].progress<=t.progress))
    const data=await service.call('formula.fonts')
    assert.equal(data.length,20)
    assert.equal(await fontCalls(),20,'累计请求恰好 20 份且断网复用')
    assert.deepEqual(data.map(p=>sha(Buffer.from(p.data,'base64'))).sort(),fonts.map(f=>library.parts[f.path].hash).sort())
    log('仅公式工具取得专用字体，20 份字节已校验，准备进度单调递增')
  }
  assert.equal((await service.run(job('science.latex',{text:'$$\\frac{1}{3}$$'}))).result.latex,'\\frac{1}{3}')
}

async function artifacts(service) {
  const title='验收 样本'
  const markdown=await put(join(source,title+'.md'),'# OFFLINE REPORT\n\nFRESH COPY 12345\n')
  const pdfJob=job([step('document.convert',{target:'pdf',images:false})],{files:[markdown]})
  await service.prepare(pdfJob.steps,pdfJob.files)
  const pdf=(await service.run(pdfJob)).result.files[0]
  assert.equal((await readFile(pdf)).subarray(0,5).toString(),'%PDF-')
  await service.prepare('pdf.info',[pdf])
  const info=(await service.run(job('pdf.info',{files:[pdf]}))).result
  const values=Object.fromEntries(info.table.rows.map(([,key,value])=>[key,value]))
  assert.equal(values['页数'],'1')
  assert.equal(values['标题'],title)
  await service.prepare('pdf.watermark',[pdf])
  const marked=await service.run(job([step('pdf.watermark',{watermark:'Café 2026'})],{files:[pdf]}))
  assert.ok((await stat(marked.result.files[0])).size>(await stat(pdf)).size)
  const qrText='本地 离线验收 2026'
  await service.prepare('image.qrcode')
  const created=await service.run(job('image.qrcode',{text:qrText}))
  const qr=created.result.files[0]
  const bytes=await readFile(qr)
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(bytes.readUInt32BE(16),512)
  assert.equal(bytes.readUInt32BE(20),512)
  assert.equal(created.result.image,'data:image/png;base64,'+bytes.toString('base64'))
  const copies=await Promise.all(Array.from({length:5},()=>service.call('exportImage',{data:created.result.image,folder:out})))
  assert.equal(new Set(copies).size,copies.length)
  for (const copy of copies) assert.deepEqual(await readFile(copy),bytes)
  await assert.rejects(service.call('exportImage',{data:'data:image/png;base64,AA==',folder:out}),/格式/)
  const missing=await service.run(job('image.scan',{files:[qr]}),'error')
  assert.match(missing.task.error,/缺少组件 sharp/)
  const exif=await service.run(job('image.exif',{files:[qr]}),'error')
  assert.match(exif.task.error,/缺少组件 sharp/)
  log('真实 Markdown 转 PDF、页数标题回读、二维码 PNG、图像导出和缺组件提示通过')
  return {markdown,pdf,qr,qrText}
}

async function observed() {
  return Promise.all((await readdir(audit)).map(name=>json(join(audit,name))))
}

async function wordDocument(service,previous) {
  const contents='# 中文 报告\n\nLOCAL WORD 1386 & 字节回读\n'
  const input=previous?.input ?? await put(join(source,'中文 Word 样本.md'),contents)
  const phase=previous?'reuse':'first'
  const loading=events=>events.filter(e=>e.word && e.boot===phase)
  if (!previous) {
    const html=job([step('document.convert',{target:'html',images:false})],{files:[input]})
    await service.prepare(html.steps,html.files)
    const report=(await service.run(html)).result.files[0]
    assert.match(await readFile(report,'utf8'),/LOCAL WORD 1386/)
    await service.prepare('document.extract',[report])
    const plain=(await service.run(job('document.extract',{files:[report]}))).result.files[0]
    assert.match(await readFile(plain,'utf8'),/字节回读/)
    assert.ok(!existsSync(join(stash,wordPath)), '非 Word 工具提前缓存了 docx')
    assert.ok(!(await observed()).some(e=>e.word || e.asset===wordPath),'非 Word 工具提前请求或载入了 docx')
  } else assert.equal(loading(await observed()).length,0,'重启后非 Word 工具载入了 docx')
  const payload=job([step('document.convert',{target:'docx',images:false})],{files:[input]})
  await service.prepare(payload.steps,payload.files)
  const result=(await service.run(payload)).result
  assert.equal(result.files.length,1)
  const file=result.files[0]
  assert.match(file,/\.docx$/i)
  const bytes=await readFile(file)
  assert.equal(bytes.subarray(0,4).toString('hex'),'504b0304')
  for (const member of ['[Content_Types].xml','word/document.xml','_rels/.rels']) assert.ok(bytes.includes(member))
  if (previous) {
    assert.notEqual(file,previous.file)
    assert.equal(await fileHash(previous.file),previous.hash)
  }
  const loads=loading(await observed())
  await service.prepare('document.extract',[file])
  const extracted=(await service.run(job('document.extract',{files:[file]}))).result
  assert.equal(extracted.files.length,1)
  const text=await readFile(extracted.files[0],'utf8')
  assert.match(text,/中文 报告\s+LOCAL WORD 1386 & 字节回读/)
  assert.equal(await readFile(input,'utf8'),contents)
  const events=await observed()
  assert.equal(events.filter(e=>e.asset===wordPath).length,1,'仅首次导出 Word 时获取一次核心')
  assert.equal(loading(events).length,loads.length,'仅提取文本时不应加载 docx 导出核心')
  assert.ok(loads.length>0 && loads.every(e=>e.word===join(stash,wordPath)),'未使用本轮功能缓存中的 docx')
  const used=await json(join(stash,'state.json'))
  assert.deepEqual(Object.keys(used).filter(id=>used[id].includes(wordPath)),['document.convert'])
  log(previous?'重启复用':'首次导出','· DOCX 归档和正文回读通过 · 仅导出 Word 时按需加载 docx')
  return {input,file,hash:sha(bytes)}
}

function verifiedEngine(entries,id) {
  const engine=entries.find(e=>e.id===id)
  assert.ok(engine?.managed && engine.source==='managed' && !engine.error,id+' 未正确启用')
  assert.equal(engine.packageVersion,engine.available)
  assert.ok(inside(join(data,'engines',engine.packageId),engine.path))
  assert.ok(existsSync(engine.path))
  return engine
}

const mediaPins={
  ffmpeg:['9.1','ffmpeg-9.1-essentials_build.7z',36671021,'835b9a733445ba7a56a37a26cf7bde84e2f3ce7da2a8ec984276bb2abb1b922c'],
  whisper:['1.9.6','whisper-bin-x64.zip',9168428,'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'],
  'whisper-model':['tiny','ggml-tiny.bin',77691713,'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21'],
}
async function fileHash(path) {
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
const runFile=promisify(execFile)
async function fixtureCommand(file,args,extra={}) {
  const result=await runFile(file,args,{
    env:{...environment(false),...extra},cwd:work,windowsHide:true,shell:false,timeout:60_000,
    maxBuffer:4*1024*1024,encoding:'buffer',
  })
  return result.stdout
}

async function makeSpeech() {
  // Use an installed offline voice only. No media is fetched or recorded.
  const wav=join(work,'朗读 合成.wav')
  assert.ok(!existsSync(wav))
  const script=[
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'try {',
    "$voices = $s.GetInstalledVoices() | Where-Object { $_.Enabled }",
    "$voice = $voices | Where-Object { $_.VoiceInfo.Culture.Name -like 'en-*' } | Select-Object -First 1",
    "$words = 'Hello everyone. Today is a beautiful day. This is a test of the local speech recognition system.'",
    "if (!$voice) {",
    "$voice = $voices | Where-Object { $_.VoiceInfo.Culture.Name -eq 'zh-CN' } | Select-Object -First 1",
    "$words = '大家好，今天天气很好。欢迎使用本地语音识别工具。我们现在开始测试，今天是星期一。'",
    '}',
    'if ($voice) {',
    '$s.SelectVoice($voice.VoiceInfo.Name)',
    '$s.SetOutputToWaveFile($env:SLIME_VOICE_FILE)',
    '$s.Speak($words)',
    '$voice.VoiceInfo.Culture.Name',
    '}',
    '} finally { $s.Dispose() }',
  ].join('\n')
  const powershell=join(environment(false).SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  if (!existsSync(powershell)) return
  const result=await fixtureCommand(powershell,['-NoProfile','-NonInteractive','-Command',script],{SLIME_VOICE_FILE:wav})
  const language=result.toString('ascii').trim().split('-')[0].toLowerCase()
  if (!language && !existsSync(wav)) return
  assert.ok(['en','zh'].includes(language),'语音合成未返回支持的语言')
  assert.equal((await readFile(wav)).subarray(0,4).toString(),'RIFF')
  return {wav,language}
}

async function mediaEngines(entries,ids) {
  for (const id of ids) {
    const [version,name,size,digest]=mediaPins[id]
    const record=await json(join(data,'engines',id,'super-slime-component.json'))
    const engine=verifiedEngine(entries,id)
    assert.equal(record.version,version)
    assert.equal(engine.available,version)
    assert.equal(engine.hasUpdate,false)
    assert.equal(engine.packageSize,size)
    assert.equal(record.assets.length,1)
    assert.equal(basename(new URL(record.assets[0].url).pathname),name)
    assert.equal(record.assets[0].sha256,digest)
    assert.equal(record.assets[0].size,size)
    if (id==='whisper-model') {
      assert.equal(engine.version,name)
      assert.equal((await stat(engine.path)).size,size)
      assert.equal(await fileHash(engine.path),digest)
    } else if (id==='whisper') {
      assert.equal(basename(engine.path),'whisper-cli.exe')
      // Some whisper-cli releases respond to --version with just help. Verify
      // the actual CLI and library against the approved ZIP independently.
      assert.equal(await fileHash(engine.path),'5d6dfed3346283b7deda6059540903c9fcffb438bdb9691dbbef8703215e74ab')
      assert.equal(await fileHash(join(dirname(engine.path),'whisper.dll')),'9b97c86cc0980bf630c673916b2ab7a3f8f591bc8ed59361210d21d111b61e79')
      assert.match(engine.version,/^1\.9\.6(?:\D|$)|^可用$/)
    } else {
      const probe=verifiedEngine(entries,'ffprobe')
      assert.equal(probe.packageId,'ffmpeg')
      assert.equal(dirname(probe.path),dirname(engine.path))
      for (const exe of [engine,probe]) {
        assert.equal(basename(exe.path),exe.id+'.exe')
        assert.match(exe.version,/^9\.1(?:\D|$)/)
      }
    }
  }
}

async function speechVideo(service,voice,ffmpeg) {
  const video=join(work,'视频 朗读.mp4')
  const quiet=['-v','error','-nostdin','-xerror']
  await fixtureCommand(ffmpeg,[...quiet,'-n','-f','lavfi','-i','color=gray:s=128x96:r=12',
    '-i',voice.wav,'-map','0:v:0','-map','1:a:0','-c:v','libx264','-threads','1','-c:a','aac','-shortest',video])
  const hash=await fileHash(video)
  await service.prepare('video.info',[video])
  const info=await service.run(job('video.info',{files:[video]}))
  const streams=info.result.table.rows
  assert.equal(streams.length,2)
  assert.ok(streams.some(r=>r[3]==='h264' && /128 × 96/.test(r[4])))
  assert.ok(streams.some(r=>r[3]==='aac'))
  await fixtureCommand(ffmpeg,[...quiet,'-i',video,'-map','0:v:0','-f','null','-'])
  // Mirror the shipped preset. Run its first step separately to decode and
  // compare the WAV, since workflow intermediates are deliberately transient.
  const app=await readFile(join(home,'web','app.js'),'utf8')
  assert.ok(app.includes('"video.audio","audio.transcribe"'),'缺少内置视频转字幕预设')
  const preset=(id,options)=>{
    const fields=manifest.tools.find(t=>t.id===id).fields
    const defaults=Object.fromEntries(fields.filter(f=>f.default!==undefined).map(f=>[f.key,f.default]))
    return step(id,{...defaults,...options})
  }
  const flow={id:'test-local-subtitles',name:'视频转字幕',steps:[
    preset('video.audio',{format:'wav',sampleRate:'16000',mono:true}),
    preset('audio.transcribe',{format:'srt'}),
  ]}
  await service.prepare([flow.steps[0]],[video])
  const audio=await service.run(job([flow.steps[0]],{files:[video]}))
  assert.equal(audio.result.files.length,1)
  const wav=audio.result.files[0]
  assert.match(wav,/\.wav$/i)
  const details=await service.run(job('audio.info',{files:[wav]}))
  assert.equal(details.result.table.rows.length,1)
  assert.equal(details.result.table.rows[0][3],'pcm_s16le')
  assert.match(details.result.table.rows[0][4],/16000 Hz · 1 声道/)
  const decode=path=>fixtureCommand(ffmpeg,[...quiet,'-i',path,'-map','0:a:0','-vn','-ar','16000',
    '-ac','1','-c:a','pcm_s16le','-f','s16le','pipe:1'])
  const raw=await decode(wav)
  assert.equal(sha(raw),sha(await decode(video)),'提取的音频与视频解码得到的语音不同')
  const seconds=raw.length/32000
  assert.ok(seconds>2 && seconds<30 && !(raw.length%2))
  let peak=0
  for(let i=0;i<raw.length;i+=2) peak=Math.max(peak,Math.abs(raw.readInt16LE(i)))
  assert.ok(peak>100,'合成音轨意外静音')
  assert.equal(await fileHash(video),hash)
  log('FFmpeg/FFprobe 9.1 · H.264/AAC 视频完整解码 ·',seconds.toFixed(2),'秒 · 16 kHz 单声道 PCM 逐字节一致')
  return {flow,video,hash,seconds,language:voice.language}
}

async function verifySpeech(service,{flow,video,hash,seconds,language}) {
  const {result,task}=await service.run(job(flow.steps,{name:flow.name,files:[video]}))
  for (const i of [1,2]) assert.ok(task.logs.some(line=>line.includes('第 '+i+' / 2 步')))
  assert.equal(result.files.length,1)
  assert.match(result.files[0],/\.srt$/i)
  const text=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(result.files[0])).trim().replaceAll('\r\n','\n')
  const cues=text.split(/\n\s*\n/)
  const ms=t=>{const [h,m,s,f]=t.split(/[:,]/).map(Number);return ((h*60+m)*60+s)*1000+f}
  let end=0
  for(const [i,cue] of cues.entries()){
    const match=/^(\d+)\n(\d\d:[0-5]\d:[0-5]\d,\d{3}) --> (\d\d:[0-5]\d:[0-5]\d,\d{3})\n([\s\S]+)$/.exec(cue)
    assert.ok(match && +match[1]===i+1 && match[4].trim(),'SRT 序号、时间轴或字幕内容无效')
    assert.ok(ms(match[2])>=end && ms(match[3])>ms(match[2]),'SRT 时间轴倒退')
    end=ms(match[3])
  }
  assert.ok(end<=seconds*1000+1500,'字幕结束位置超出音轨')
  assert.match(text,language==='en'?/beautiful day|speech recognition|hello everyone/i:/大家好|今天天[气氣]|星期一/)
  assert.equal(await fileHash(video),hash)
  log('视频转字幕 · Whisper 1.9.6 + tiny 本地识别 ·',language,cues.length,'段，时间轴和口语内容通过')
}

async function optional(service,boot,media) {
  const {markdown,pdf,qr,qrText}=media
  const installed=new Map()
  const available=id=>{
    const spec=boot.engines.find(e=>e.id===id)
    const names=spec?.sources?.map(url=>basename(new URL(url).pathname)) ?? []
    return !process.argv.includes('--no-engines') && names.length && names.every(n=>existsSync(join(local,n)))
  }
  const automatic=async (ids,tool,files,parallel=false)=>{
    const before=service.installs.length
    const calls=[service.prepare(tool,files)]
    if (parallel) calls.push(service.prepare(tool,files))
    const results=await Promise.all(calls)
    if(Array.isArray(tool)&&tool[0].id==='file.rename'){
      assert.equal(service.installs.length,before,'有待确认格式的工作流不提前安装引擎')
      const {task,result}=await service.run(job(tool,{files}))
      assert.match(await readFile(result.files[0],'utf8'),/FRESH COPY 12345/)
      assert.ok(task.logs.some(l=>l.includes('第 1 / 2 步'))&&task.logs.some(l=>l.includes('第 2 / 2 步')))
      results[0]=await service.call('boot')
    }
    const events=service.installs.slice(before)
    for (const id of ids) {
      for (const result of results) verifiedEngine(result.engines,id)
      const updates=events.filter(e=>e?.id===id)
      assert.ok(updates.length>1 && updates.every((e,i)=>e.request && e.progress>=0 && e.progress<=1 &&
        (!i || e.progress>=updates[i-1].progress)),id+' 缺少按需安装进度')
      assert.equal(updates.filter(e=>e.progress===1).length,1,id+' 应只安装一次')
      const meta=join(data,'engines',id,'super-slime-component.json')
      const record=await json(meta)
      assert.equal(record.owner,'super-slime')
      assert.equal(record.id,id)
      installed.set(id,record.installedAt)
    }
  }
  if (available('sharp')) {
    await automatic(['sharp'],'image.scan',[qr],true)
    const scanned=await service.run(job('image.scan',{files:[qr]}))
    assert.equal(scanned.result.text,qrText)
    const exif=await service.run(job('image.exif',{files:[qr]}))
    assert.ok(exif.result.table.rows.some(row=>row[1]==='显示尺寸'&&row[2]==='512 × 512 px'))
    const pipeline=[step('image.resize',{width:256,height:256}),step('image.convert',{format:'png'})]
    const resized=await service.run(job(pipeline,{files:[qr]}))
    const bytes=await readFile(resized.result.files[0])
    assert.equal(bytes.readUInt32BE(16),256)
    assert.equal(bytes.readUInt32BE(20),256)
    assert.equal((await readFile(qr)).readUInt32BE(16),512)
    if (available('u2netp') && Number(osRelease().split('.')[2]) >= 22000) {
      const original=join(source,'圆形 主体.svg')
      await put(original,'<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="#aecfee"/><circle cx="240" cy="180" r="120" fill="#df301a"/><circle cx="218" cy="140" r="32" fill="#ffbdae"/></svg>')
      await service.prepare('image.svg',[original])
      const picture=await service.run(job([step('image.svg',{width:480,format:'png'})],{files:[original]}))
      await automatic(['u2netp'],'image.cutout',picture.result.files,true)
      const mask=await service.run(job('image.cutout',{files:picture.result.files}))
      const png=await readFile(mask.result.files[0])
      assert.equal(png.readUInt32BE(16),480)
      assert.equal(png.readUInt32BE(20),360)
      assert.equal(png[25],6,'抠图结果需要保留透明通道')
      assert.match(mask.result.image,/^data:image\/webp;base64,/)
    }
  }
  const later=[step('file.rename'),step('document.extract')]
  const wrong=await put(join(source,'错误文件 伪装.pdf'),'test copy without pdf data')
  const sent=service.installs.length
  await service.prepare(later,[wrong])
  const badInput=await service.run(job(later,{files:[wrong]}),'error')
  assert.match(badInput.task.error,/第 2 \/ 2 步.*文件头/)
  assert.equal(service.installs.length,sent,'错误中间文件无需下载 PDF 库')
  const asHtml=[step('document.convert',{target:'html',images:false}),step('document.extract')]
  await service.prepare(asHtml,[markdown])
  const direct=await service.run(job(asHtml,{files:[markdown]}))
  assert.match(await readFile(direct.result.files[0],'utf8'),/FRESH COPY 12345/)
  assert.equal(service.installs.length,sent,'仅处理 HTML 时没有获取 PDF 读取器')
  if (available('pdfjs') && available('canvas')) {
    await automatic(['pdfjs','canvas'],later,[pdf])
    log('跨步骤准备通过 · HTML 与无效 PDF 均未取件。重命名有效 PDF 后才准备读取组件。')
    await service.prepare('pdf.text',[pdf])
    const extracted=await service.run(job('pdf.text',{files:[pdf]}))
    assert.match(await readFile(extracted.result.files[0],'utf8'),/FRESH COPY 12345/)
    const rendered=await service.run(job([step('pdf.toImages',{format:'png',dpi:96})],{files:[pdf]}))
    const image=await readFile(rendered.result.files[0])
    assert.equal(image.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.ok(image.readUInt32BE(16)>700 && image.readUInt32BE(20)>1000)
    if (available('tesseract')) {
      await automatic(['tesseract'],'pdf.ocr',[pdf])
      const ocr=await service.run(job([step('pdf.ocr',{language:'eng',psm:'6',dpi:200})],{files:[pdf]}))
      assert.match(await readFile(ocr.result.files[0],'utf8'),/FRESH\s+COPY\s+12345/i)
    }
  }
  if (available('pandoc')) {
    await automatic(['pandoc'],'document.pandoc',[markdown])
    const converted=await service.run(job([step('document.pandoc',{target:'txt'})],{files:[markdown]}))
    assert.match(await readFile(converted.result.files[0],'utf8'),/FRESH COPY 12345/)
  }
  for (const [id,tool,query] of [
    ['fd','file.search','报告 01'],['rg','file.grep','甲组 本地样本'],
  ]) {
    const payload=job([step(tool,{query,engine:'local'})],{files:[source]})
    const fallback=await service.run(payload)
    assert.equal(fallback.result.table.rows.length,2)
    if (!available(id)) continue
    const engine=boot.engines.find(e=>e.id===id)
    const name=basename(new URL(engine.sources[0]).pathname)
    await put(join(badEngine,name),'incomplete test archive')
    await assert.rejects(service.call('engine.install',{id,local:badEngine}),/长度|校验/)
    assert.ok(!existsSync(join(data,'engines',id)))
    payload.steps[0].options.engine='cli'
    await automatic([id],payload.steps,payload.files)
    if (id==='fd') {
      await service.call('engine.remove',{id})
      const ready=verifiedEngine(await service.call('engine.install',{id,local}),id)
      assert.ok(ready.size>0 && ready.version)
      const record=await json(join(data,'engines',id,'super-slime-component.json'))
      installed.set(id,record.installedAt)
    }
    const cli=await service.run(payload)
    const ordered=rows=>[...rows].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b),'zh-CN'))
    assert.deepEqual(ordered(cli.result.table.rows),ordered(fallback.result.table.rows))
    assert.match(cli.result.summary,id==='fd'?/fd/:/ripgrep|rg/)
  }
  if (available('ffmpeg')) {
    const voice=await makeSpeech()
    if (voice) {
      // audio.info declares FFprobe alone. Its package is shared with FFmpeg.
      await automatic(['ffmpeg'],'audio.info',[voice.wav],true)
      const engines=await service.call('engines')
      await mediaEngines(engines,['ffmpeg'])
      const video=await speechVideo(service,voice,verifiedEngine(engines,'ffmpeg').path)
      if (available('whisper') && available('whisper-model')) {
        const ids=['whisper','whisper-model']
        const saved=await service.call('settings',{workflows:[workflow,video.flow]})
        assert.deepEqual(saved.workflows,[workflow,video.flow])
        await automatic(ids,video.flow.steps,[video.video],true)
        await mediaEngines(await service.call('engines'),ids)
        await verifySpeech(service,video)
        media.speech=video
      }
    } else log('跳过语音样本 · 未发现系统 PowerShell 或可用的英语、普通话离线语音')
  }
  if (installed.size) {
    const detected=await service.call('engines')
    for (const id of installed.keys()) assert.ok(verifiedEngine(detected,id).size>0)
    log('本地组件安装、版本、实际处理和输出核验通过 ·',Array.from(installed.keys()).join(', '))
  }
  const skipped=['sharp','u2netp','canvas','pdfjs','tesseract','pandoc','fd','rg',...Object.keys(mediaPins)].filter(id=>!installed.has(id))
  if (skipped.length) log('跳过可选组件 · 已禁用或缺少缓存、测试条件',skipped.join(', '))
  return installed
}

async function privateHistory(failed) {
  const history=await json(join(data,'history.json'))
  assert.ok(history.length && history.length<=60)
  assert.ok(history.every(t=>t.retryable===false && t.logs.length===0 && !t.message &&
    !('summary' in t) && !('text' in t) && !('files' in t) && !('options' in t) && terminal(t)))
  const prior=history.find(t=>t.id===failed)
  assert.ok(prior?.error && prior.status==='error')
  for (const name of ['history.json','settings.json']) {
    assert.ok(!(await readFile(join(data,name),'utf8')).includes(marker),name+' 写入了合成的私有输入')
  }
  assert.ok(!(await readdir(data)).some(name=>name.endsWith('.tmp')))
  assert.deepEqual(await readdir(temp),[],'任务临时目录未释放')
  return history
}

async function reuse(service,history,measured,installed,{qr,qrText,pdf,speech,word}) {
  const boot=await service.call('boot')
  assert.deepEqual(boot.tasks,history)
  assert.equal(boot.settings.theme,'dark')
  assert.deepEqual(boot.settings.workflows,speech?[workflow,speech.flow]:[workflow])
  assert.deepEqual(boot.settings.favorites,['dev.json'])
  assert.equal(boot.settings.engineFolder,empty)
  assert.equal(boot.features.source,empty)
  assert.deepEqual(boot.features.usage,measured.usage)
  assert.equal(boot.features.bytes,measured.bytes)
  assert.equal(await service.call('result',{id:history[0].id}),null)
  await assert.rejects(service.call('retry',{id:history[0].id}),/确认|打开/)
  await assert.rejects(service.call('retryInput',{id:history[0].id}),/确认|打开/)
  await vendorTools(service,true)
  const marked=await service.run(job([step('pdf.watermark',{watermark:'Café 2026'})],{files:[pdf]}))
  const info=await service.run(job('pdf.info',{files:marked.result.files}))
  assert.ok(info.result.table.rows.some(([,key,value])=>key==='页数'&&value==='1'))
  await service.prepare(boot.settings.workflows[0].steps)
  const result=await service.run(job(boot.settings.workflows[0].steps,{text:rows}))
  assert.equal(result.result.markdown,expected)
  for (const [id,time] of installed) {
    verifiedEngine(boot.engines,id)
    assert.equal((await json(join(data,'engines',id,'super-slime-component.json'))).installedAt,time)
  }
  if (installed.has('sharp')) {
    await service.prepare('image.scan',[qr])
    const read=await service.run(job('image.scan',{files:[qr]}))
    assert.equal(read.result.text,qrText)
    const image=await service.run(job('image.exif',{files:[qr]}))
    assert.ok(image.result.table.rows.some(row=>row[1]==='显示尺寸'&&row[2]==='512 × 512 px'))
  }
  if (installed.has('u2netp')) await service.prepare('image.cutout',[qr])
  if (installed.has('pdfjs')) {
    await service.prepare('pdf.text',[pdf])
    const text=await service.run(job('pdf.text',{files:[pdf]}))
    assert.match(await readFile(text.result.files[0],'utf8'),/FRESH COPY 12345/)
  }
  if (speech) {
    const flow=boot.settings.workflows[1]
    await service.prepare(flow.steps,[speech.video])
    await mediaEngines(await service.call('engines'),Object.keys(mediaPins))
    await verifySpeech(service,{...speech,flow})
  }
  await wordDocument(service,word)
  assert.equal(service.installs.length,0,'重启后不应再次安装')
  assert.deepEqual((await checkCache(service)).usage,measured.usage)
  await service.call('features.remove',{id:'dev.json'})
  const remaining=await checkCache(service)
  assert.ok(remaining.cached.includes('dev.convert') && !remaining.cached.includes('dev.json'))
  const again=await service.run(job(workflow.steps,{text:rows}))
  assert.equal(again.result.markdown,expected)
  // dev.json and dev.convert share the same entry even with an unavailable repository.
  const shared=await service.prepare('dev.json')
  assert.ok(shared.features.cached.includes('dev.json'))
  await service.call('features.remove',{id:'document.convert'})
  const state=await checkCache(service)
  assert.ok(!state.cached.includes('document.convert') && state.cached.includes('document.extract'))
  assert.ok(!existsSync(join(stash,wordPath)),'移除文档转换后仍保留专用 Word 核心')
  const extracted=await service.run(job('document.extract',{files:[word.file]}))
  assert.match(await readFile(extracted.result.files[0],'utf8'),/LOCAL WORD 1386 & 字节回读/)
  assert.ok(!existsSync(join(stash,wordPath)))
  log('清理 Word 导出缓存后，仍可离线提取已生成文档的文字')
  for (const id of installed.keys()) {
    const removed=await service.call('engine.remove',{id})
    assert.ok(!removed.find(e=>e.id===id)?.path)
    if (id==='ffmpeg') assert.ok(!removed.find(e=>e.id==='ffprobe')?.path)
    assert.ok(!existsSync(join(data,'engines',id)))
  }
  await assert.rejects(service.call('engine.remove',{id:'fd'}),/卸载/)
  assert.deepEqual(await service.call('clear'),[])
  assert.deepEqual(await json(join(data,'history.json')),[])
  log('重启断开仓库、工作流、共享缓存和历史脱敏通过'+(installed.size?' · 已卸载本次安装的组件':''))
}

async function verifyProcesses(installed) {
  const events=await observed()
  assert.ok(!events.some(e=>e.unexpectedFetch),'验收中出现意外网络请求')
  const pids=[...new Set(events.map(e=>e.pid).filter(Boolean))]
  assert.ok(pids.length>=10,'子进程观察未启用')
  function running(pid) {
    try {process.kill(pid,0);return true}
    catch(e) {if (e.code==='ESRCH') return false;throw e}
  }
  // A busy Windows host can recycle a PID after we receive its exit event.
  const stopped=new Set(events.map(e=>e.stopped).filter(Boolean))
  const remaining=pids.filter(pid=>!stopped.has(pid))
  for (let n=0;n<30 && remaining.some(running);n++) await delay(100)
  assert.equal(remaining.filter(running).length,0,'存在未退出的应用子进程')
  if (installed.has('whisper')) {
    const used=events.filter(e=>e.engine && !e.version)
    const good=new Set(events.filter(e=>e.code===0).map(e=>e.stopped))
    for (const phase of ['first','reuse']) {
      for (const exe of ['ffmpeg.exe','ffprobe.exe','whisper-cli.exe']) {
        const calls=used.filter(e=>e.boot===phase && e.engine===exe)
        assert.ok(calls.length,phase+' 没有实际使用 '+exe)
        for (const call of calls) {
          assert.ok(inside(join(data,'engines',exe==='whisper-cli.exe'?'whisper':'ffmpeg'),call.entry))
          if (exe==='whisper-cli.exe') assert.equal(call.model,join(data,'engines','whisper-model','ggml-tiny.bin'))
          assert.ok(good.has(call.pid),exe+' 未正常退出')
        }
      }
    }
    log('首次与重启后均从托管目录调用 FFmpeg、FFprobe、Whisper CLI 和 tiny 模型，相关工具进程均正常退出')
  }
  const assets=events.map(e=>e.asset).filter(Boolean)
  assert.deepEqual(assets.sort(),providers.map(p=>p.path).sort(),'每份远程依赖应只请求一次')
  const loaded=[...new Set(events.map(e=>e.module).filter(Boolean))]
  const external=loaded.filter(path=>!inside(join(data,'engines'),path))
  log('观察到',pids.length,'个进程均已退出，托管库',loaded.length-external.length,'个，本地 npm 响应',assets.length,'次，外部请求 0 次')
  assert.ok(!external.length,'误用了外部 node_modules '+external.join('、'))
  for (const id of ['sharp','canvas','pdfjs']) {
    if (installed.has(id)) assert.ok(loaded.some(file=>inside(join(data,'engines',id),file)),id+' 未观察到托管库加载')
  }
}

async function suite() {
  await checkLibrary()
  for (const path of [data,docs,temp,source,out,empty,audit]) await mkdir(path,{recursive:true})
  await put(observer,observe)
  const first=new Service(true)
  let checked,media,installed,measured
  try {
    const boot=await startup(first)
    await firstInstall(first)
    await vendorTools(first)
    checked=await checkFiles(first)
    await queue(first,checked)
    media=await artifacts(first)
    installed=await optional(first,boot,media)
    media.word=await wordDocument(first)
    measured=await checkCache(first)
    assert.deepEqual(await readdir(empty),[])
    await first.call('settings',{repository:empty,engineFolder:empty})
  } finally {await first.close()}
  const history=await privateHistory(checked.failed)
  const second=new Service()
  try {
    await reuse(second,history,measured,installed,media)
    // Closing stdin must stop an in-flight file operation and dispose its staging area.
    const id=await second.call('submit',job(changes,{files:Array(240).fill(checked.a)}))
    await second.wait(id,t=>t.message.includes('第 1 / 2 步')||terminal(t))
    assert.ok(!terminal(second.tasks.get(id).at(-1)))
  } finally {await second.close()}
  assert.ok([...second.tasks.values()].some(events=>events.at(-1).status==='cancelled'))
  for (const path of [checked.a,checked.b,checked.sentinel]) assert.equal(await readFile(path,'utf8'),synthetic)
  assert.ok(!(await readdir(out)).some(n=>n.startsWith('.super-slime-')))
  assert.deepEqual(await readdir(temp),[])
  await verifyProcesses(installed)
}

let ok=false
try {
  await suite()
  ok=true
  log('本地服务验收通过')
} finally {
  if (ok) {
    assert.equal(dirname(resolve(work)),scratch)
    assert.ok(basename(work).startsWith('super-slime-服务 验收-'))
    await rm(work,{recursive:true,force:true,maxRetries:4,retryDelay:300})
  } else console.error(label,'保留失败用例',work)
}
