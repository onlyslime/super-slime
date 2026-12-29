/** Offline React + Edge. Only the Android share API and system chooser use fixtures. */
import assert from 'node:assert/strict'
import {after, before, test} from 'node:test'
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

const edge = [process.env.SUPER_SLIME_TEST_EDGE, ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles,
  process.env.LOCALAPPDATA].filter(Boolean).map(dir => join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))]
  .find(exe => exe && existsSync(exe))
const base = 'https://appassets.androidplatform.net/'
const errors = []
let browser, ui
before(async () => {
  assert.ok(edge)
  ui = await build({
    entryPoints: ['mobile/app.tsx'], bundle: true, minify: true, charset: 'utf8', write: false, outdir: '.cache/share-work/ui',
    target: 'chrome120', platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    loader: {'.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.svg': 'dataurl', '.png': 'dataurl'},
    plugins: [{name:'test-registry', setup(b) {
      b.onResolve({filter:/^super-slime:mobile-/}, arg => ({path:arg.path, namespace:'registry'}))
      b.onLoad({namespace:'registry', filter:/.*/}, arg => ({resolveDir:process.cwd(), contents:arg.path.endsWith('index')
        ? 'export const assets={},builtinReader=null,version="test"'
        : `import folder from './mobile/plugins/folder.ts'
           import files from './mobile/plugins/files.ts'
           import desk from './mobile/plugins/desk.ts'
           import {search} from './mobile/plugins/files/organize.ts'
           import {Fingerprint, FileChartColumn, FolderSearch, FolderTree, ChartPie, Archive, Files, FilePenLine, FileCode2} from 'lucide-react'
           const list = [search,...folder,...files,...desk.filter(t=>t.id==='dev.convert')]
           export const tokens = Object.fromEntries(list.map(t=>[t.id,[]]))
           export const icons = {Fingerprint, FileChartColumn, FolderSearch, FolderTree, ChartPie, Archive, Files, FilePenLine, FileCode2}
           export default list`}))
    }}],
  })
  browser = await chromium.launch({executablePath:edge,headless:true,args:['--disable-background-networking']})
  console.log('Offline Android share UI',browser.version())
})
after(async () => {
  try { assert.deepEqual(errors,[]) } finally { await browser?.close() }
})
async function client(t, {native=true, width=360, dark=false}={}) {
  const context = await browser.newContext({
    viewport:{width,height:width===320?640:740}, deviceScaleFactor:2, isMobile:true, hasTouch:true,
    colorScheme:dark?'dark':'light', locale:'zh-CN', permissions:[], offline:true, serviceWorkers:'block',
  })
  const page=await context.newPage()
  t.after(async()=>{
    try {
      if(!page.isClosed())assert.deepEqual(await page.evaluate(()=>window.webRequests),[])
    } finally { await context.close() }
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('download',()=>errors.push('unexpected download'))
  await context.route(/^https?:/,async route=>{
    const url=route.request().url()
    if(url===base)return route.fulfill({
      contentType:'text/html;charset=utf-8',
      headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:"},
      body:'<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>',
    })
    for(const name of ['app.css','app.js'])if(url===base+name){
      const file=ui.outputFiles.find(f=>f.path.endsWith(name))
      return route.fulfill({contentType:name==='app.js'?'text/javascript;charset=utf-8':'text/css;charset=utf-8',body:Buffer.from(file.contents)})
    }
    errors.push(url)
    return route.abort()
  })
  await page.addInitScript(native=>{
    window.answers=[];window.reads=[];window.folders=[];window.webRequests=[]
    window.send=(id,count,state='offer')=>dispatchEvent(new CustomEvent('super-slime-share',{detail:{id,count,state}}))
    const original=File.prototype.arrayBuffer
    File.prototype.arrayBuffer=function(){window.reads.push(this.name);return original.call(this)}
    window.fetch=(...args)=>{window.webRequests.push(String(args[0]));throw Error('网络请求')}
    if(native)window.SuperSlimeAndroid={
      resolveShare(id,answer){window.answers.push([id,answer]);return !window.deny},
      startFolderScan(id){window.folders.push(id);return true},
      cancelFolderScan(){return true},
    }
  },native)
  await page.goto(base,{waitUntil:'domcontentloaded',timeout:20000})
  await page.waitForFunction(()=>typeof window.superSlimeBack==='function')
  await page.locator('.hero').waitFor()
  return page
}
const id1='cafefeed-ced0-4a71-83db-f476b47d6890',id2='c0000002-40bb-4ee6-a12c-68618fdf394b'
const emit=(page,count=1,id=id1,state='offer')=>page.evaluate(([id,n,state])=>window.send(id,n,state),[id,count,state])
const primary=page=>page.getByRole('button',{name:'接收并匹配'})
const sample=(name='测试 样本.txt',data='本机测试')=>({name,mimeType:'text/plain',buffer:Buffer.from(data)})
async function approved(page,id=id1) {
  const selection=page.waitForEvent('filechooser')
  await primary(page).tap()
  const chooser=await selection
  assert.equal(chooser.isMultiple(),true)
  assert.equal(await chooser.element().getAttribute('accept'),'application/x-super-slime-share-'+id)
  return chooser
}
async function screenshot(page,name) {
  const report=await page.evaluate(()=>{
    const action=document.querySelector('.share-actions .primary')
    return [innerWidth,document.documentElement.scrollWidth,action.getBoundingClientRect().height,
      action.scrollWidth<=action.clientWidth+1,action.getBoundingClientRect().bottom<=innerHeight]
  })
  await page.waitForFunction(()=>document.querySelector('.share-offer').getBoundingClientRect().top>=0)
  assert.equal(report[0],report[1])
  assert.ok(report[2]>=44 && report[3] && report[4])
  if(process.env.SUPER_SLIME_SHARE_CAPTURES==='1')await page.screenshot({path:'.cache/share-work/'+name+'.png',animations:'disabled'})
}

test('Android 分享注册不增加权限，冷启动与新 Intent 通过同一受控入口，原生只检查元数据',()=>{
  const manifest=readFileSync('android/AndroidManifest.xml','utf8')
  assert.match(manifest,/android:launchMode="singleTask"/)
  assert.match(manifest,/action\.SEND"/);assert.match(manifest,/action\.SEND_MULTIPLE"/)
  assert.deepEqual([...manifest.matchAll(/<uses-permission\b[^>]*android:name="([^"]+)"/g)].map(m=>m[1]),['android.permission.INTERNET'])
  assert.doesNotMatch(manifest,/android:scheme=|android:mimeType="(?:\*|application|text)\/\*"/)
  const shareFilter = manifest.match(/<intent-filter>[\s\S]*?<\/intent-filter>/g).find(s=>s.includes('action.SEND"'))
  assert.match(shareFilter,/action\.SEND_MULTIPLE"/)
  for(const type of ['application/jsonl','application/x-ndjson','text/plain'])assert.ok(shareFilter.includes('android:mimeType="'+type+'"'))
  const code=readFileSync('android/src/app/superslime/toolbox/MainActivity.java','utf8')
  assert.match(code,/onNewIntent\(Intent incoming\)[\s\S]*?receiveShare\(incoming\)/)
  assert.match(code,/state == null [\s\S]*?receiveShare\(launch\)/)
  assert.match(code,/checkUriPermission\([\s\S]*?FLAG_GRANT_READ_URI_PERMISSION/)
  const intake=code.slice(code.indexOf('protected void onNewIntent'),code.indexOf('private static final class PendingFile'))
  assert.doesNotMatch(intake,/takePersistable|openInputStream|openFileDescriptor|loadUrl|startActivity|EXTRA_TEXT/)
  assert.match(intake,/resolver\.query\(/)
  assert.match(intake,/ShareIntent\.fileType\(resolver\.getType\(uri\)\)/)
})

test('分享 JSON Lines 与首页手选采用同一识别规则，点开转换器才读取原文',async t=>{
  const records=[{城市:'北京',值:1},{城市:'杭州',值:2}]
  const source=records.map(row=>JSON.stringify(row)).join('\n')
  for(const [name,mimeType] of [['测试 1.JsOnL','application/jsonl'],['数据 2.ndjson','application/x-ndjson'],['日志 3.NDJSON','text/plain']]){
    const page=await client(t)
    await emit(page)
    const chooser=await approved(page)
    const file={...sample(name,source),mimeType}
    await chooser.setFiles([file])
    const converter=page.locator('[data-tool="dev.convert"] .entry-body')
    await converter.waitFor()
    const manual=await client(t)
    const pick=manual.waitForEvent('filechooser')
    await manual.locator('.hero').tap()
    await (await pick).setFiles([file])
    await manual.locator('[data-tool="dev.convert"]').waitFor()
    const matches=p=>p.locator('[data-tool]').evaluateAll(nodes=>nodes.map(n=>n.dataset.tool))
    assert.deepEqual(await matches(page),await matches(manual))
    assert.deepEqual(await manual.evaluate(()=>window.reads),[])
    assert.deepEqual(await page.evaluate(()=>window.reads),[])
    await converter.tap()
    assert.equal(await page.getByLabel('输入内容').inputValue(),source)
    assert.equal(await page.getByLabel('输入格式').inputValue(),'jsonl')
    assert.equal(await page.getByLabel('输出格式').inputValue(),'json')
    await page.locator('.action-footer .primary').tap()
    const result=await page.locator('.output .out').innerText()
    assert.deepEqual(JSON.parse(result),records)
    assert.deepEqual(await page.evaluate(()=>window.reads),[name])
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/测试 1|数据 2|日志 3|北京|杭州/)
  }
})

test('分享确认仅匹配工具，明确执行时才读取单份或多份文件，保留中文与空格', async t=>{
  const page=await client(t,{width:320})
  await page.locator('.content').evaluate(el=>el.scrollTop=el.scrollHeight)
  await emit(page,2)
  await primary(page).waitFor()
  await screenshot(page,'incoming-small')
  assert.match(await page.locator('.share-offer').innerText(),/收到 2 份文件/)
  await emit(page,1,id2)
  await emit(page,1,id2,'invalid')
  assert.deepEqual(await page.evaluate(()=>[window.answers,window.reads]),[[],[]])
  const chooser=await approved(page)
  await chooser.setFiles([sample(),sample('另一份 文件.txt','second')])
  await page.getByRole('heading',{name:'匹配工具'}).waitFor()
  assert.match(await page.locator('.file-summary').innerText(),/测试 样本\.txt[\s\S]*2 项/)
  assert.deepEqual(await page.evaluate(()=>[window.answers,window.reads]),[[[id1,true]],[]])
  await page.locator('[data-tool="file.hash"] .entry-body').tap()
  assert.equal(await page.locator('.file-item').count(),2)
  assert.deepEqual(await page.evaluate(()=>window.reads),[])
  await page.locator('.action-footer .primary').tap()
  await page.locator('.output table').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.reads),['测试 样本.txt','另一份 文件.txt'])
  assert.equal(await page.locator('.output tbody tr').count(),2)
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(localStorage)),/样本|另一份|cafefeed|content:/)
})

test('深色首页拒绝与改为手选不会复用分享通道，普通选择和分享依次可用', async t=>{
  const page=await client(t,{dark:true})
  await emit(page)
  await primary(page).waitFor()
  await screenshot(page,'incoming-dark')
  await page.getByLabel('忽略分享').tap()
  await page.locator('.hero').waitFor()
  await emit(page,2,id2)
  const choice=page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'手动选择'}).tap()
  const ordinary=await choice
  assert.equal(await ordinary.element().getAttribute('accept'),null)
  await ordinary.setFiles([sample('手选.txt')])
  await page.getByRole('heading',{name:'匹配工具'}).waitFor()
  assert.match(await page.locator('.file-summary').innerText(),/手选/)
  await emit(page)
  await page.locator('.toast').waitFor()
  assert.match(await page.locator('.file-summary').innerText(),/手选/)
  assert.deepEqual(await page.evaluate(()=>window.answers),[[id1,false],[id2,false]])
  await page.getByLabel('返回').tap()
  const approvedFile=await approved(page)
  await approvedFile.setFiles([sample('单件.txt')])
  await page.getByRole('heading',{name:'匹配工具'}).waitFor()
  assert.match(await page.locator('.file-summary').innerText(),/单件/)
})

test('普通网页缺少原生能力时忽略外部事件，不影响已有文件选择',async t=>{
  const page=await client(t,{native:false})
  await emit(page)
  assert.equal(await page.locator('.share-offer').count(),0)
  const selection=page.waitForEvent('filechooser')
  await page.locator('.hero').tap()
  await (await selection).setFiles([sample('网页.txt')])
  await page.getByRole('heading',{name:'匹配工具'}).waitFor()
  assert.match(await page.locator('.file-summary').innerText(),/网页/)
})

test('不会覆盖搜索、输入或工作流草稿，用户回首页后才看到确认入口',async t=>{
  const page=await client(t)
  const search=page.getByLabel('搜索工具')
  await search.fill('system.clipboard')
  await emit(page)
  assert.equal(await search.inputValue(),'system.clipboard')
  await page.locator('[data-tool="system.clipboard"] .entry-body').tap()
  const text=page.getByLabel('输入内容')
  await text.fill('私密 草稿不丢失')
  await emit(page,1,id1,'timeout')
  await emit(page,2,id2)
  assert.equal(await text.inputValue(),'私密 草稿不丢失')
  assert.equal(await page.locator('.share-offer').count(),0)
  await page.getByLabel('返回').tap()
  await search.fill('')
  await page.getByLabel('忽略分享').tap()
  await page.locator('.dock button').getByText('工作流').tap()
  await page.getByRole('button',{name:'新建工作流'}).tap()
  await page.getByLabel('工作流名称').fill('自己编辑的流程')
  await emit(page)
  assert.equal(await page.getByLabel('工作流名称').inputValue(),'自己编辑的流程')
  assert.deepEqual(await page.evaluate(()=>window.answers),[[id2,false]])
  await page.getByLabel('返回').tap()
  await page.locator('.dock button').getByText('首页').tap()
  await primary(page).waitFor()
})

test('任务运行时禁止接收，任务取消后可继续，分享不会打断原任务',async t=>{
  const page=await client(t)
  await page.getByLabel('搜索工具').fill('file.tree')
  await page.locator('[data-tool="file.tree"] .entry-body').tap()
  await page.locator('.action-footer .primary').tap()
  await page.waitForFunction(()=>window.folders.length===1)
  await emit(page)
  await page.getByLabel('返回').tap()
  await page.getByLabel('搜索工具').fill('')
  await primary(page).waitFor()
  assert.equal(await primary(page).isDisabled(),true)
  assert.deepEqual(await page.evaluate(()=>window.answers),[])
  await page.locator('.dock button').filter({hasText:'任务'}).tap()
  await page.locator('.job-progress button').tap()
  await page.locator('.dock button').getByText('首页').tap()
  await primary(page).waitFor()
  assert.equal(await primary(page).isEnabled(),true)
})

test('过期、无授权、格式错误、数量不符和取消后迟到的选择不会进入工具页',async t=>{
  const page=await client(t)
  for(const n of [0,33,1.2,'1']) await emit(page,n)
  await emit(page,1,'file:///private.txt')
  assert.equal(await page.locator('.share-offer').count(),0)
  for(const reason of ['invalid','size','timeout','busy','cancelled']) {
    await emit(page)
    await primary(page).waitFor()
    await emit(page,1,id1,reason)
    await page.locator('.hero').waitFor()
  }
  await page.evaluate(()=>window.deny=true)
  await emit(page)
  await primary(page).tap()
  await page.locator('.hero').waitFor()
  await page.evaluate(()=>window.deny=false)
  for(const [n,...names] of [[2,'缺一.txt'],[1,'拒收.exe'],[1,'.jsonl'],[1,'数据.jsonlines'],[1,'脚本.js'],
      [2,'日志.ndjson','错误.jsonl.apk'],[2,'正常.jsonl','错误.ndjson.cmd']]){
    await emit(page,n)
    const chooser=await approved(page)
    await chooser.setFiles(names.map(name=>sample(name)))
    await page.locator('.hero').waitFor()
    assert.equal(await page.getByRole('heading',{name:'匹配工具'}).count(),0)
  }
  await emit(page)
  const late=await approved(page)
  await page.getByLabel('取消接收').tap()
  await page.locator('.hero').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.answers.at(-1)),[id1,false])
  // Explicitly deliver a stale change to the detached chooser.
  await late.element().evaluate(node=>node.dispatchEvent(new Event('change',{bubbles:true})))
  assert.equal(await page.getByRole('heading',{name:'匹配工具'}).count(),0)
  assert.deepEqual(await page.evaluate(()=>window.reads),[])
})
