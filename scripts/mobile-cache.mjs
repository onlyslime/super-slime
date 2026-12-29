// Run against the built touch UI. Control transport latency without replacing
// application code, IndexedDB, the renderer, the build manifest or the fonts.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {mkdir,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {vendors} from './vendor-mobile.mjs'

const exe=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
  .filter(Boolean).map(base=>join(base,'Microsoft/Edge/Application/msedge.exe'))].find(f=>f&&existsSync(f))
if(!exe)throw Error('找不到 Edge')
const browser=await chromium.launch({executablePath:exe,headless:true})
const folder=resolve('artifacts','mobile-cache')
const home='https://appassets.androidplatform.net/index.html'
const library=Object.values(await vendors())
const katex=library.filter(asset=>asset.uses.includes('science.latex'))
assert.equal(katex.length,21)
const byUrl=new Map(library.map(a=>[a.url,a]))
const html=await readFile('dist/mobile-shell/index.html')
const calls=[],unexpected=[]
let delay=true,offline=false,release
const gate=new Promise(r=>{release=r})
const context=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:360,height:740},locale:'zh-CN',colorScheme:'light',reducedMotion:'reduce'})
const page=await context.newPage()
page.on('pageerror',e=>unexpected.push(e.message))
page.setDefaultTimeout(18000)
const button=name=>page.getByRole('button',{name,exact:true}).first()
const press=async name=>button(name).click()
const pick=async id=>{
  await page.getByLabel('搜索工具',{exact:true}).fill(id)
  const entry=page.locator('[data-tool="'+id+'"] .entry-body')
  const before=await entry.innerText()
  await entry.click()
  await page.locator('.workspace').waitFor()
  return before
}
const main=async()=>{await page.goto(home);await page.locator('.hero').waitFor()}
const shot=async key=>page.screenshot({path:join(folder,key+'.png'),animations:'disabled',scale:'css'})
const result=async()=>{
  await press('开始处理')
  await page.locator('.math-view .katex').waitFor()
  assert.equal(await page.evaluate(()=>Array.from(document.fonts).filter(f=>f.family.startsWith('KaTeX_')&&f.status==='loaded').length),20)
  // Wait for the final formula layout, including the result-panel scroll.
  await page.evaluate(async()=>{
    await document.fonts.ready
    await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)))
  })
  return page.locator('.math-view').screenshot({animations:'disabled',scale:'css'})
}
const statement=String.raw`\sum_{n=1}^{\infty}\frac{1}{n^2}=\frac{\pi^2}{6}`
const openFormula=async()=>{
  const label=await pick('science.latex')
  await page.getByLabel('输入内容',{exact:true}).fill(statement)
  return label
}
await context.route('**/*',async route=>{
  const req=route.request()
  if(req.url()===home)return route.fulfill({body:html,contentType:'text/html;charset=utf-8'})
  const a=byUrl.get(req.url())
  if(!a||offline||req.method()!=='GET'||req.postData()||req.headers().referer||req.headers().cookie){
    unexpected.push(req.url());return route.abort()
  }
  const file=join('node_modules',a.package||a.id,a.url.split('@'+a.version+'/')[1])
  calls.push(a.id)
  if(delay&&a.format==='font')await gate
  await route.fulfill({body:await readFile(file),headers:{'access-control-allow-origin':'*'},contentType:'application/octet-stream'}).catch(()=>{})
})
try{
  await mkdir(folder,{recursive:true})
  await main()
  assert.equal(calls.length,0)
  await pick('document.convert')
  await page.getByLabel('目标格式',{exact:true}).selectOption('docx')
  await button('开始处理').waitFor()
  assert.equal(calls.length,0)
  await page.getByLabel('目标格式',{exact:true}).selectOption('pdf')
  await page.waitForTimeout(200)
  assert.equal(calls.length,0,'未选择文档时不下载 PDF 组件')
  await page.locator('input[aria-label="选择本地文件"]').setInputFiles({
    name:'测试 文档.md',mimeType:'text/markdown',buffer:Buffer.from('# 离线文档')})
  await page.waitForFunction(()=>{try{return !!window.__slimeVendor('pdf-lib')}catch{return false}})
  assert.deepEqual(calls,['pdf-lib'])
  await main()
  const original=await openFormula()
  await page.waitForFunction(()=>+document.querySelector('[aria-label="正在准备"]')?.getAttribute('aria-valuenow')>0)
  await shot('preparing')
  await press('停止准备')
  await button('继续准备').waitFor()
  assert.equal(await page.getByLabel('输入内容',{exact:true}).inputValue(),statement)
  await shot('cancelled')
  delay=false
  release()
  await press('继续准备')
  const baseline=await result()
  assert.equal(calls.filter(id=>id==='katex').length,1,'已经验证的引擎不应重新下载')
  assert.equal(new Set(calls).size,22)
  await shot('formula')
  const n=calls.length
  offline=true
  await main()
  assert.equal(await openFormula(),original,'已缓存状态不能改变工具卡片')
  assert.equal(Buffer.compare(baseline,await result()),0,'离线重启后的排版发生变化')
  assert.equal(calls.length,n)
  console.log('首页与普通文档目标零请求，按需准备、保留输入、取消重试、20 款字体及离线排版逐像素对照通过')
  await main()
  // Simulate an upgrade in the same app profile. No external files or server needed.
  const storage=async action=>page.evaluate(async action=>{
    const req=indexedDB.open('super-slime',1)
    const db=await new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=fail})
    const payload=new TextEncoder().encode('old sample bytes').buffer
    const old=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',payload)),x=>x.toString(16).padStart(2,'0')).join('')
    const tx=db.transaction('library',action==='put'?'readwrite':'readonly')
    const store=tx.objectStore('library')
    if(action==='put'){
      store.put(payload,old)
      store.put('unrelated','extra-field')
      store.put('arbitrary','a'.repeat(64))
    }
    const keys=store.getAllKeys()
    await new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=fail})
    db.close()
    return {old,keys:keys.result}
  },action)
  const prior=await storage('put')
  await press('设置')
  await press('查看占用')
  const older=button('清理旧版')
  await older.waitFor()
  await shot('older')
  await press('取消')
  assert.deepEqual((await storage('check')).keys,prior.keys)
  await press('查看占用')
  await older.click()
  await older.waitFor({state:'detached'})
  assert.deepEqual((await storage('check')).keys,prior.keys.filter(k=>k!==prior.old))
  assert.equal(calls.length,n)
  console.log('旧版组件先核对占用，取消不改缓存，确认后仅删除已验证旧项')
  await press('清理 公式字体')
  await press('确认清理')
  await button('清理 公式字体').waitFor({state:'detached'})
  await button('清理 katex').waitFor()
  await button('清理 pdf-lib').waitFor()
  await main()
  offline=false
  await openFormula()
  assert.equal(Buffer.compare(baseline,await result()),0)
  assert.deepEqual(calls.slice(n).sort(),katex.filter(a=>a.format==='font').map(a=>a.id).sort())
  assert.deepEqual(unexpected,[])
  console.log('定向清理后只重新获取所需字体，保留已装引擎与 PDF 工具')
}catch(error){
  console.error('views:',(await page.locator('body').innerText()).slice(-300),calls,unexpected)
  await shot('failure')
  throw error
}finally{
  release()
  await browser.close()
}
