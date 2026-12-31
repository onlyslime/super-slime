import { chromium } from 'playwright-core'
import {compose,exerciseNoTransfer,startFileTool} from './ui-input.mjs'
import {assertHome,components,exerciseCatalog,navigate,scene} from './ui-catalog.mjs'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const exe=resolve(process.argv[2]||'dist/super-slime.exe')
const label=process.argv[3]||'dev'
const shots=resolve('artifacts',label)
await mkdir(shots,{recursive:true})
const bare=process.argv.includes('--bare')
const again=process.argv.includes('--reopen')
const cold=process.argv.includes('--cold')
const data=bare?resolve(process.env.SUPER_SLIME_RUNTIME_TEST_DATA):cold&&again?resolve(process.env.SUPER_SLIME_COLD_DATA):await mkdtemp(join(shots,'桌面 实测-'))
if(cold){
  if(again)assert.equal(await readFile(join(data,'cold.fixture'),'utf8'),'isolated test')
  else await writeFile(join(data,'cold.fixture'),'isolated test',{flag:'wx'})
  console.log('Cold data',data)
}
const full=process.argv.includes('--full')
const exchange=process.argv.includes('--exchange')
const preferences=process.argv.includes('--preferences')
if(preferences)await writeFile(join(data,'settings.json'),JSON.stringify({
  output:join(data,'中文 偏好输出'),favorites:['pdf.merge','system.env','dev.json','image.resize'],
  disabled:['image.resize'],recent:['pdf.split'],theme:'light'
}),{flag:'wx'})
if(full||exchange)await writeFile(join(data,'settings.json'),JSON.stringify({output:join(data,'中文 输出'),engineFolder:resolve('.cache/engines')}))
const format=process.argv.includes('--profile')?(process.argv.includes('--broken')?'broken':process.argv.includes('--utf16')?'utf16':'utf8'):null
const seed=format?await (await import('./ui-profile.mjs')).profileSeed(data,format):null
const server=createServer()
await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const port=server.address().port
await new Promise(ok=>server.close(ok))
const env={...process.env,SUPER_SLIME_DATA:data,SUPER_SLIME_TEST_WINDOW:'hidden',WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding'}
if(bare)env.SUPER_SLIME_TEST_NO_NODE='1'
const start=Date.now()
const app=spawn(exe,[],{cwd:dirname(exe),env,stdio:'ignore',windowsHide:true})
const exited=new Promise(ok=>app.once('exit',ok))
console.log('Launching',exe,app.pid)
let page,client,err=[]
async function shot(name) {
  await page.waitForTimeout(360)
  await page.screenshot({path:join(shots,name+'.png'),animations:'disabled',scale:'css',timeout:10000})
}
try {
  const url='http://127.0.0.1:'+port
  let fail
  for(let i=0;i<100;i++){
    if(app.exitCode!=null)break
    try {
      const status=await fetch(url+'/json/list',{signal:AbortSignal.timeout(700)})
      const list=await status.json()
      if(list.some(t=>t.url==='https://super-slime.local/index.html')){
        client=await chromium.connectOverCDP(url,{timeout:12000})
        break
      }
    }catch(e){fail=e}
    await wait(250)
  }
  if(!client) throw new Error('WebView2 not ready '+(fail?.message??''))
  for(let i=0;i<40&&!page;i++){
    const pages=client.contexts().flatMap(c=>c.pages())
    page=pages.find(p=>p.url().includes('super-slime.local/'))
    if(!page&&i%10===0) console.log('Connected pages',pages.map(p=>p.url()),await (await fetch(url+'/json/list')).json().then(list=>list.map(t=>[t.type,t.url])))
    if(!page)await wait(300)
  }
  if(!page)throw new Error('桌面页面未加载')
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>{err.push(e.message);console.error(e)})
  page.on('console',m=>{if(m.type()==='error')console.warn('console',m.text().slice(0,450))})
  await assertHome(page)
  console.log('Ready in',Date.now()-start,'ms',await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,document.title]))
  const rpc=async(method,params={})=>page.evaluate(({method,params})=>new Promise((ok,fail)=>{
    const id='check-'+crypto.randomUUID()
    const cb=e=>{
      if(e.data.id!==id)return
      window.chrome.webview.removeEventListener('message',cb)
      ok(e.data)
    }
    window.chrome.webview.addEventListener('message',cb)
    window.chrome.webview.postMessage({id,method,params})
  }),{method,params})
  if(seed)await (await import('./ui-profile.mjs')).profileCheck({page,shot,data,seed,rpc})
  // Settle an initial system appearance change in the isolated WebView. Clicking
  // a title checked in a different renderer frame can race Windows startup.
  await page.emulateMedia({colorScheme:'light'})
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  await page.evaluate(()=>document.querySelector('button[title="切换浅色模式"]')?.click())
  await page.getByTitle('切换深色模式').waitFor()
  const responsive=process.argv.includes('--layouts')?(await import('./ui-layouts.mjs')).layouts:async()=>{}
  if(cold)await (await import('./ui-cold.mjs')).footprint(app,'home',false)
  await shot('home')
  await responsive(page,shot,'home')
  if(full||process.argv.includes('--layouts')||process.argv.includes('--catalog')){
    await exerciseCatalog({page,rpc,shot,responsive})
  }
  await scene(page,'墨黑')
  await shot('ink')
  await page.getByTitle('切换深色模式').click()
  await shot('ink-dark')
  await page.getByTitle('切换浅色模式').click()
  await scene(page,'咖褐')
  const q=page.getByLabel('全局搜索')
  await q.fill('tupianyasuo')
  await page.locator('[data-tool="image.compress"]').waitFor()
  assert.equal(await page.locator('.tool-card.selected').getAttribute('data-tool'),'image.compress')
  assert.deepEqual(await page.locator('.tool-card').evaluateAll(nodes=>nodes.map(n=>n.dataset.tool)),['image.compress'])
  await shot('search')
  if(process.argv.includes('--textdrop'))await (await import('./ui-text-input.mjs')).exerciseTextDrop({page,data,shot,rpc})
  if(process.argv.includes('--workflow-editor'))await (await import('./ui-workflow-editor.mjs')).exerciseWorkflowEditor({page,shot,rpc})
  if(process.argv.includes('--task-edit'))await (await import('./ui-task-edit.mjs')).exerciseTaskEdit({page,shot,rpc})
  if(process.argv.includes('--large')){
    await (await import('./ui-large.mjs')).largeText({page,shot,shots,q,rpc,data})
  }
  if(preferences)await (await import('./ui-preferences.mjs')).exercisePreferences({page,shot,shots,q,rpc,data})
  if(exchange){
    const {exerciseExchange}=await import('./ui-exchange.mjs')
    await exerciseExchange({page,rpc,shot,data,shots})
  }
  if(process.argv.includes('--maintenance')){
    const {maintenance}=await import('./ui-maintenance.mjs')
    await maintenance({page,rpc,shot,data,exe})
  }
  if(process.argv.includes('--preparation')){
    const {exercisePreparation}=await import('./ui-preparation.mjs')
    await exercisePreparation({page,rpc,q,shot})
  }
  if(bare){
    const {result:boot}=await rpc('boot')
    assert.equal(boot.tools.length,JSON.parse(await readFile(join(dirname(exe),'main','tools.json'),'utf8')).tools.length)
    if(!again){
      assert.equal(boot.runtime,'')
      assert.ok(!existsSync(join(data,'runtime')),'启动时不应获取运行时')
      assert.equal((await rpc('describe',{files:[join(data,'验证 文本.txt')]})).result[0].size,5)
      assert.equal((await rpc('settings',{favorites:['dev.json']})).result.favorites[0],'dev.json')
      assert.ok(!existsSync(join(data,'runtime')),'更改偏好与选择文件不触发下载')
      await exerciseNoTransfer({page,q,shot,rpc,data,boot})
      console.log('只打开目录、切换外观、选择文件及收藏时，未加载后台运行环境')
    }else{
      assert.equal(boot.runtime,'')
      assert.equal(boot.availableRuntime,'24.24.0')
      assert.ok(boot.settings.favorites.includes('dev.json'))
      console.log('重启后识别本机运行环境，保留原收藏，尚未启动服务')
    }
  }
  if(bare&&!again){
    const {exerciseQuick}=await import('./quick-test.mjs')
    await exerciseQuick({page,q,rpc,boot:(await rpc('boot')).result,data,shot})
    await startFileTool({page,q,data})
  }
  if(bare&&!again&&!process.argv.includes('--live')){
    const alert=page.locator('.alert')
    await alert.waitFor()
    assert.match(await alert.innerText(),/压缩包校验失败/)
    await shot('invalid-runtime')
    const zip=JSON.parse(await readFile('host/runtime.json')).name+(process.argv.includes('--7z')?'.7z':'.zip')
    await copyFile(resolve('.cache/engines',zip),join(data,'离线 缓存',zip))
    const request='test-cancel'
    const started=rpc('prepare',{request,steps:[{id:'file.hash',options:{}}],files:[]})
    await rpc('prepare.cancel',{request})
    const failed=await started
    assert.match(failed.error,/准备已停止/)
    // A stale cancellation must not interrupt the next or a concurrent caller.
    const parallel=rpc('prepare',{request:'stale-duplicate',steps:[{id:'file.hash',options:{}}],files:[]})
    const survivor=rpc('prepare',{request:'keep-active',steps:[{id:'file.hash',options:{}}],files:[]})
    await rpc('prepare.cancel',{request:'unknown-closed'})
    await rpc('prepare.cancel',{request:'stale-duplicate'})
    assert.match((await parallel).error,/准备已停止/)
    await page.getByRole('button',{name:'重试',exact:true}).click()
    const ok=await survivor
    assert.ifError(ok.error)
    assert.ok(ok.result.features.cached.includes('file.hash'))
    console.log('拒绝损坏的运行环境，取消、并行准备、过期取消及重试通过')
  }
  if(bare&&!again){
    const until=Date.now()+920000
    while(!(await rpc('boot')).result.runtime && Date.now()<until){
      await wait(160)
      if(await page.locator('.alert').isVisible())throw Error(await page.locator('.alert').innerText())
    }
    assert.equal((await rpc('boot')).result.runtime,'24.24.0')
    await page.locator('.work-input .actions .primary:enabled').waitFor()
  }
  await q.fill('JSON')
  await page.locator('[data-tool="dev.json"] .tool-link').click()
  await page.getByText('示例',{exact:true}).click()
  if(bare){
    await page.locator('.work-input .primary:enabled,.alert').first().waitFor({timeout:920000})
    if(await page.locator('.alert').isVisible())throw Error(await page.locator('.alert').innerText())
  }
  const beforeComposition=(await rpc('list')).result.length
  await compose(page.getByLabel('输入内容',{exact:true}),true)
  await page.waitForTimeout(170)
  assert.equal((await rpc('list')).result.length,beforeComposition,'中文输入中的 Ctrl+Enter 不运行任务')
  await page.getByRole('button',{name:/开始处理/}).click({timeout:90000})
  await page.locator('.result-text').waitFor()
  assert.equal(JSON.parse(await page.locator('.result-text').innerText()).name,'super-slime')
  await shot('json')
  await responsive(page,shot,'json')
  if(process.argv.includes('--finder'))await (await import('./ui-finder.mjs')).exerciseFinder({page,shot,rpc,q})
  if(cold)await (await import('./ui-cold.mjs')).exerciseCold({app,page,rpc,q,data,again})
  if(process.argv.includes('--activation')||full){
    const {exerciseActivation}=await import('./ui-activation.mjs')
    await exerciseActivation({page,shot,exe,env,data,rpc})
  }
  if(bare&&again){
    assert.equal((await rpc('boot')).result.runtime,'')
    const reused=await rpc('prepare',{request:'reuse',steps:[{id:'file.hash',options:{}}],files:[]})
    assert.ifError(reused.error)
    assert.ok(reused.result.features.cached.includes('file.hash'))
  }
  if(bare)assert.equal((await rpc('boot')).result.runtime,'24.24.0')
  async function testTool(id,query,expectation,shotName){
    await q.fill(query)
    await page.locator('[data-tool="'+id+'"] .tool-link').click()
    await page.getByText('示例',{exact:true}).click()
    await page.getByRole('button',{name:/开始处理/}).click({timeout:90000})
    await page.locator(expectation).first().waitFor({timeout:22000})
    await shot(shotName)
  }
  if(await page.evaluate(()=>document.title.includes('super-slime'))&&process.argv.includes('--science')){
    await testTool('science.latex','公式','.math-preview .katex','formula')
    assert.equal(await page.evaluate(async()=>{
      await document.fonts.ready
      const faces=[...document.fonts].filter(f=>f.family.startsWith('KaTeX_'))
      await Promise.all(faces.map(f=>f.load()))
      return faces.filter(f=>f.status==='loaded').length
    }),20,'公式排版需要完整可用的字体')
    await testTool('science.plot','绘图','.plot canvas','plot')
    const png=await page.locator('.plot canvas').first().evaluate(c=>c.toDataURL())
    const saved=await page.evaluate(({data,png})=>new Promise((ok,fail)=>{
      const callback=e=>{
        if(e.data.id!=='test-chart')return
        window.chrome.webview.removeEventListener('message',callback)
        e.data.error?fail(e.data.error):ok(e.data.result)
      }
      window.chrome.webview.addEventListener('message',callback)
      window.chrome.webview.postMessage({id:'test-chart',method:'exportImage',params:{folder:data,data:png}})
    }),{data,png})
    const {default:sharp}=await import('sharp')
    const stats=await sharp(saved).stats()
    assert.ok(stats.channels[0].stdev>4,'预览不可为空')
    console.log('LaTeX, plot, PNG round-trip OK')
  }
  if(full){
    const {exercise}=await import('./ui-journey.mjs')
    await exercise({page,data,shot,rpc,q})
    if(process.argv.includes('--file-order'))await (await import('./ui-file-order.mjs')).exerciseFileOrder({page,data,shot,rpc})
  }
  await page.getByTitle('切换深色模式').click()
  await navigate(page,'首页')
  await assertHome(page)
  await shot('dark')
  await page.getByTitle('切换浅色模式').click()
  for(const [name,id] of [['工作流','workflows'],['任务','tasks'],['组件','components'],['设置','settings']]){
    if(id==='components')await components(page)
    else await navigate(page,name)
    await page.getByRole('heading',{name,exact:true}).waitFor()
    await shot(id)
    if(id==='settings'||id==='components')await responsive(page,shot,id)
    if(id==='components'){
      await page.getByRole('button',{name:'返回设置',exact:true}).click()
      await page.getByRole('heading',{name:'设置',exact:true}).waitFor()
    }
  }
  assert.deepEqual(err,[])
  console.log('UI smoke OK')
} catch(e) {
  if(page){
    console.error(await page.evaluate(()=>document.body.innerText.slice(-550)).catch(()=>null))
    await shot('failure').catch(()=>{})
  }
  if(existsSync(join(data,'host.log')))console.error((await readFile(join(data,'host.log'),'utf8')).slice(-1200))
  console.error(e)
  process.exitCode=1
} finally {
  if(page)await page.evaluate(()=>window.chrome.webview.postMessage({id:'test-exit',method:'native.window',params:{action:'exit'}})).catch(()=>{})
  await client?.close().catch(()=>{})
  await Promise.race([exited,wait(2400)])
  if(app.exitCode===null){app.kill();await exited}
  console.log('Host exited',app.exitCode)
}
