/**
 * Run after preparing the Android build tools and APK:
 *   node android/tests/apk-pdf-reader.mjs          (signed APK entry)
 *   node android/tests/apk-pdf-reader.mjs --dist   (pre-packaging entry)
 *   node android/tests/apk-pdf-reader.mjs --jvm-only
 * Real Chromium, real AOSP picker intents and the real Java Base64 writer.
 * The Activity, picker UI and document provider are not emulated.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { degrees, PDFDocument, rgb } from 'pdf-lib'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { vendors } from '../../scripts/vendor-mobile.mjs'

const tests = await realpath(fileURLToPath(new URL('.', import.meta.url)))
const root = resolve(tests, '../..')
process.chdir(root)
const origin = 'https://appassets.androidplatform.net/'
const staged = process.argv.includes('--dist')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const loadJson = async file => JSON.parse(await readFile(file,'utf8'))
const edge = [
  process.env.SUPER_SLIME_TEST_BROWSER,
  join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles || 'C:/Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
].find(path=>path && existsSync(path))
assert.ok(edge, 'Set SUPER_SLIME_TEST_BROWSER to a Chromium executable.')
const jdkVersion = (await loadJson('android/corretto.lock.json')).version
const bin = [join(root,'.cache/android/corretto-' + jdkVersion,'bin'), join(process.env.JAVA_HOME || '', 'bin')]
  .find(folder=>existsSync(join(folder,'javac.exe')) && existsSync(join(folder,'java.exe')))
assert.ok(bin, 'Use a local JDK or the cached portable Corretto toolchain.')
const aosp = resolve('.cache/android/tools/android-all.jar')
const expected = (await loadJson('android/tools.lock.json')).find(v=>v.file==='android-all.jar')
assert.equal(sha(await readFile(aosp)), expected.sha256, 'Android framework jar does not match the project lock.')
const parts = new Map()
for (const unit of Object.values(await vendors()).filter(item=>item.uses.includes('pdf.text'))) {
  const path = unit.url.split('@' + unit.version + '/')[1]
  const body = await readFile(join('node_modules', unit.package, path))
  assert.equal(sha(body),unit.hash)
  parts.set(unit.url,{unit,body})
}
assert.equal(parts.size,2)
const temp = await mkdtemp(join(tests,'.reader-'))
const env = {...process.env, TMP:temp, TEMP:temp, TMPDIR:temp}
const command = (name,args,input)=>execFileSync(join(bin,name+'.exe'),args,{
  env, input, windowsHide:true, timeout:35000, maxBuffer:10*1024**2,
})
const java = (args=[],input) => command('java',[
  '-Xmx160m','-Dfile.encoding=UTF-8','-cp',temp+delimiter+aosp,'app.superslime.toolbox.PdfBridgeProbe',...args,
],input)
const compile = () => {
  const source = resolve('android/src/app/superslime/toolbox')
  const profile = join(temp,'BuildProfile.java')
  writeFileSync(profile, 'package app.superslime.toolbox; final class BuildProfile {'+
    'static final String[] ORIGINS = {}; static final String[] URLS = {}; }')
  const cases=['BridgePolicyTest','AndroidBoundaryTest','PackSourceTest','StagedSaveTest']
  command('javac',['-J-Dfile.encoding=UTF-8','-encoding','UTF-8','-proc:none','--release','8','-Xlint:-options',
    '-classpath',aosp,'-d',temp,profile,resolve('android/shell/PackSource.java'),resolve('android/shell/DoiSource.java'),
    ...readdirSync(source).filter(file=>file.endsWith('.java')).map(file=>join(source,file)),
    ...[...cases,'PdfBridgeProbe'].map(id=>join(tests,id+'.java'))])
  for (const name of cases) {
    const out = command('java',[name==='StagedSaveTest'?'-Xmx32m':'-Xmx384m','-Dfile.encoding=UTF-8',
      '-cp',temp+delimiter+aosp,'app.superslime.toolbox.'+name,
      name==='AndroidBoundaryTest'?join(temp,'messages.json'):temp])
    console.log(out.toString('utf8').trim())
  }
  const result = JSON.parse(java().toString('utf8'))
  assert.equal(result.bytes,32*1024**2)
  console.log('AOSP picker, JVM 32 MiB write, size limit, interruption and provider failure passed. Largest write',result.largestWrite)
  return result
}
async function entry() {
  if (staged) return readFile('dist/mobile-shell/index.html')
  const apk = await readFile('release/super-slime.apk')
  const meta = await loadJson('.cache/android/report.json')
  assert.equal(meta.file,'super-slime.apk')
  assert.equal(meta.applicationId,'app.superslime.toolbox.shell')
  assert.equal(sha(apk),meta.apkSha256)
  const content = unzipSync(apk,{filter:f=>f.name==='assets/index.html' || f.name==='classes.dex'})
  const dex = Buffer.from(content['classes.dex'])
  for (const symbol of ['beginSave','appendSave','finishSave','abortSave','saveBase64','StagedSave']) {
    assert.ok(dex.includes(symbol),'Missing '+symbol+' in APK DEX')
  }
  const bytes = Buffer.from(content['assets/index.html'])
  assert.equal(sha(bytes),meta.entrySha256)
  assert.deepEqual(meta.permissions, ['android.permission.INTERNET'])
  for (const url of parts.keys()) assert.ok(meta.allowedPackUrls.includes(url),'Missing PDF component in APK')
  return bytes
}
async function fixture(revision, image=false) {
  const pdf = await PDFDocument.create()
  const sample = image && await pdf.embedPng(await sharp(randomBytes(600*600*3),
    {raw:{width:600,height:600,channels:3}}).png().toBuffer())
  for(let i=0;i<2;i++) {
    const page = pdf.addPage([324,468])
    page.setRotation(degrees(90*i))
    page.drawText(i===0?revision:'LAST PAGE',{x:28,y:380,size:24})
    if (sample && i===1) page.drawImage(sample,{x:12,y:50,width:300,height:300})
    page.drawRectangle({x:32,y:210,width:72,height:45,color:rgb(0,0,1)})
  }
  return {name:'中文 资料 '+revision+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())}
}
async function verify(browser, events) {
  const html = await entry()
  assert.ok(html.includes('pdf.toImages') && html.includes('pdf.compare') && html.includes('pdf.text'),'Stale entry')
  const docs = [await fixture('ORIGINAL'),await fixture('REVISED')]
  const blocked = [], errors = [], calls = []
  let created=0, closed=0, downloads=true
  const context = await browser.newContext({
    locale:'zh-CN', offline:true, viewport:{width:390,height:844}, isMobile:true,
    hasTouch:true, deviceScaleFactor:2, serviceWorkers:'block',
  })
  await context.route('**/*',async route=>{
    const req = route.request(), url=req.url()
    if (url===origin && req.isNavigationRequest()) return route.fulfill({body:html,contentType:'text/html; charset=UTF-8'})
    const part = parts.get(url)
    if (downloads && part && req.method()==='GET' && req.postData()===null && !req.headers().cookie && !req.headers().referer) {
      calls.push(part.unit.id)
      return route.fulfill({
        status:200,contentType:'application/octet-stream',body:part.body,headers:{
          'Access-Control-Allow-Origin':origin.slice(0,-1),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
          'Content-Security-Policy':"default-src 'none'; sandbox",'Content-Disposition':'attachment',
        },
      })
    }
    blocked.push(url)
    return route.abort('internetdisconnected')
  })
  await context.addInitScript(()=>{
    window.saved=[]
    let open
    window.SuperSlimeAndroid={
      saveBase64(name,mime,base64){window.saved.push({name,mime,base64});return true},
      beginSave(name,mime,size) {
        if (open || size>32*1024**2) return ''
        open={name,mime,size,parts:[],id:crypto.randomUUID()}
        return open.id
      },
      appendSave(id,part) {
        if (id!==open?.id || part.length>262144) return false
        open.parts.push(part)
        return true
      },
      finishSave(id) {
        if (id!==open?.id) return false
        window.saved.push(open)
        open=undefined
        return true
      },
      abortSave(id) {
        if (id!==open?.id) return false
        open=undefined
        return true
      },
    }
    document.addEventListener('securitypolicyviolation',e=>console.error('CSP',e.effectiveDirective))
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', e=>errors.push(e.message))
  page.on('console', m=>{if (m.type()==='error') errors.push(m.text())})
  page.on('worker', worker=>{ created++; worker.on('close',()=>closed++) })
  const launch = async ()=>{
    await page.goto(origin)
    await page.locator('.hero').waitFor()
    await page.waitForFunction(()=>typeof window.superSlimeBack==='function')
    assert.equal(await page.evaluate(events.ready),true)
    assert.equal(await page.evaluate(events.back),false)
  }
  const select = async (tool, input)=>{
    await page.getByLabel('搜索工具',{exact:true}).fill(tool)
    await page.locator('[data-tool="'+tool+'"] .entry-body').click()
    const chooser = page.locator('.workspace input[type=file]')
    assert.equal(await chooser.getAttribute('multiple'),'')
    await chooser.setInputFiles(input)
    await page.locator('.picked .file-item').last().waitFor()
  }
  const submit = async ()=>{
    await page.getByRole('button',{name:'开始处理',exact:true}).click()
    await page.locator('.result').waitFor()
    assert.equal(page.url(),origin)
    assert.equal(await page.evaluate(()=>window.document.documentElement.scrollWidth <= window.innerWidth+1),true)
  }
  const save = async (button, mime, cancel=false)=>{
    const count=await page.evaluate(()=>window.saved.length)
    await button.click()
    await page.waitForFunction(n=>window.saved.length>n,count)
    const info=await page.evaluate(()=>window.saved.at(-1))
    assert.equal(info.mime,mime)
    let bytes
    if (mime==='image/png') {
      assert.ok(info.size>512*1024 && info.parts?.length>=3, 'PNG must use the chunked native bridge')
      assert.equal(info.parts.length,Math.ceil(info.size/(192*1024)))
      assert.ok(info.parts.slice(0,-1).every(part=>part.length===262144))
      bytes=java([info.name,info.mime,temp,String(info.size)],info.parts.join('\n'))
      assert.equal(bytes.length,info.size)
      assert.ok(bytes.equals(Buffer.concat(info.parts.map(part=>Buffer.from(part,'base64')))))
      console.log('Java staged PNG',info.size,'bytes',info.parts.length,'chunks')
    } else {
      bytes=java([info.name,info.mime],info.base64)
      assert.ok(bytes.equals(Buffer.from(info.base64,'base64')))
    }
    await page.evaluate(cancel?events.cancel:events.save)
    await page.getByRole('status').filter({hasText:cancel?'已取消':'已保存副本'}).waitFor()
    return bytes
  }
  const home = async ()=>{
    assert.equal(await page.evaluate(events.back),true)
    await page.locator('.workspace').waitFor({state:'detached'})
    await page.waitForFunction(()=>document.querySelector('input[aria-label="搜索工具"]')?.value)
    assert.equal(await page.evaluate(events.back),true)
    await page.locator('.hero').waitFor()
    assert.equal(await page.evaluate(events.back),false)
  }
  try {
    await launch()
    assert.equal(calls.length,0)
    await select('pdf.text',[docs[0]])
    await page.getByLabel('页码范围',{exact:true}).fill('末页,1')
    await page.getByLabel('保留分页符',{exact:true}).check()
    await submit()
    const output=page.locator('.result .download').first()
    const bytes = await save(output,'text/plain',true)
    assert.deepEqual(bytes,await save(output,'text/plain'))
    assert.match(bytes.toString('utf8'),/LAST PAGE\n\f\nORIGINAL/)
    assert.deepEqual(calls.sort(),['pdfjs-main','pdfjs-worker'])
    downloads=false
    await home()
    await select('pdf.compare',docs)
    await submit()
    assert.match(await page.locator('.diff .remove').innerText(),/ORIGINAL/)
    assert.match(await page.locator('.diff .add').innerText(),/REVISED/)
    const diff = (await save(page.getByLabel('保存文本',{exact:true}),'text/plain')).toString('utf8')
    assert.match(diff,/- ORIGINAL/)
    assert.match(diff,/\+ REVISED/)
    await home()
    // Full page recreation clears in-memory modules while preserving IndexedDB.
    await launch()
    await select('pdf.toImages',[await fixture('IMAGES',true)])
    await page.getByLabel('页码范围',{exact:true}).fill('2')
    await page.getByLabel('渲染精度 (DPI)',{exact:true}).fill('144')
    await submit()
    const png = await save(page.locator('.result .download').first(),'image/png')
    const {data,info} = await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true})
    assert.deepEqual([info.width,info.height],[936,648])
    let blue=0
    for(let p=0;p<data.length;p+=3) if(data[p]<30 && data[p+1]<30 && data[p+2]>220)blue++
    assert.ok(blue>11500)
    await home()
    await Promise.all(page.workers().map(worker=>worker.waitForEvent('close',{timeout:5000})))
    assert.equal(created,3)
    assert.equal(closed,created)
    assert.deepEqual(errors,[])
    assert.deepEqual(blocked,[])
    assert.equal(calls.length,2)
    console.log(staged?'dist':'APK',sha(html),{created,closed,localResponses:calls.length,externalRequests:blocked.length})
  } catch(error) {
    console.error({calls,blocked,errors,created,closed},await page.locator('body').innerText().then(s=>s.slice(-280)))
    throw error
  } finally {await context.close()}
}

let browser
try {
  const events=compile()
  if (!process.argv.includes('--jvm-only')) {
    browser=await chromium.launch({
      executablePath:edge,headless:true,env,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'],
    })
    await verify(browser,events)
  }
} finally {
  await browser?.close()
  const checked=await realpath(temp)
  if(dirname(checked)===tests && basename(checked).startsWith('.reader-') && checked===temp) {
    await rm(checked,{recursive:true,force:false,maxRetries:2})
  }
}
