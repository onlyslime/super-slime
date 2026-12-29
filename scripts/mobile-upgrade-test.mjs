// node scripts/mobile-upgrade-test.mjs <previous.apk> [release/super-slime.apk]
// Requires the existing Android build tools, installed npm packages and Edge.
// No install, signing keys, live downloads, injected profile or modified APK code.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright-core'
import jdk from '../android/corretto.lock.json' with {type:'json'}

const root = fileURLToPath(new URL('../', import.meta.url))
const work = join(root, 'artifacts', 'android-upgrade')
const currentApk = join(root, 'release', 'super-slime.apk')
// Old packages are never copied back into the current release directory.
const previousApk = [join(work, 'previous.apk'),
  join(root, 'artifacts/previous-deliveries/android/super-slime-android-shell.apk')].find(file => existsSync(file))
const [from = previousApk, to = currentApk] = process.argv.slice(2)
assert.ok(from && existsSync(from), '请提供本地保存的上一份 APK 路径，或将其放在 artifacts/android-upgrade/previous.apk')
assert.ok(existsSync(to), '请先生成 release/super-slime.apk 或传入待验证的新 APK 路径')
await mkdir(work, {recursive:true})
const run = await mkdtemp(join(work, 'run-'))
const profile = join(run, 'profile')
const env = {...process.env, TEMP:run, TMP:run, TMPDIR:run}
const tools = join(root, '.cache/android/tools')
const java = [join(root, '.cache/android/corretto-'+jdk.version, 'bin/java.exe'),
  process.env.JAVA_HOME && join(process.env.JAVA_HOME, 'bin/java.exe')].find(p => p && existsSync(p))
const edge = [process.env.SUPER_SLIME_TEST_EDGE, process.env.SUPER_SLIME_TEST_BROWSER,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(dir => join(dir, 'Microsoft/Edge/Application/msedge.exe'))].find(p => p && existsSync(p))
assert.ok(edge, '请通过 SUPER_SLIME_TEST_EDGE 指定 Edge')
assert.ok(java && existsSync(join(tools,'SignTool.class')) && existsSync(join(tools,'aapt2.exe')), '需要本项目已有 Android 构建环境')
const invoke = (file,args) => execFileSync(file,args,{env, windowsHide:true, encoding:'utf8', cwd:run})
const hash = b => createHash('sha256').update(b).digest('hex')
const origin = 'https://appassets.androidplatform.net/'
const prefKey = 'super-slime.profile.v1'
const flowName = '升级验证 · 二维码存档'
const marker = '本地升级测试 1530'
const sql = 'SELECT city, COUNT(*) AS n FROM districts WHERE population > 23 GROUP BY city;'
const sources = {'sql-formatter':'dist/sql-formatter.min.js', jsqr:'dist/jsQR.js'}

async function readApk(path) {
  const file = resolve(path)
  const signature = invoke(java, ['-Dfile.encoding=UTF-8', '-cp', tools+delimiter+join(tools,'apksig.jar'), 'SignTool', 'verify', file])
  assert.match(signature, /APK_VERIFIED_V1_V2_V3/)
  const certificate = signature.match(/APK_CERTIFICATE_SHA256=([a-f0-9]{64})/)?.[1]
  assert.ok(certificate)
  const metadata = invoke(join(tools,'aapt2.exe'), ['dump','badging',file])
  const [,app,code,version] = metadata.match(/package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/) || []
  assert.equal(app,'app.superslime.toolbox.shell')
  const bytes = await readFile(file)
  const contents = unzipSync(bytes, {filter:f => ['assets/index.html','classes.dex'].includes(f.name) && f.originalSize <= 24*1024**2})
  const html = Buffer.from(contents['assets/index.html'])
  const dex = Buffer.from(contents['classes.dex'])
  // Read the pins from each signed package, so a changed asset is never
  // mistaken for an offline cache hit or replaced with today's library.
  const assets = {}
  const lines = html.toString().split('\n')
  for (const [id,entry] of Object.entries(sources)) {
    const line = lines.find(l => l.startsWith('- ['+id+' ') && l.includes(' · SHA-256 '))
    const [,v,url,digest] = line?.match(/^\- \[\S+ ([\w.-]+)\]\(([^)]+)\) · SHA-256 ([\da-f]{64})/) || []
    assert.equal(url,'https://cdn.jsdelivr.net/npm/'+id+'@'+v+'/'+entry, '无法识别包内组件 '+id)
    assert.ok(dex.includes(url), '原生允许列表缺少 '+id)
    const frozen = join(work,digest+'.js')
    const body = await readFile(existsSync(frozen) ? frozen : join(root,'node_modules',id,entry))
    assert.equal(hash(body),digest,'请将该版本原始组件放入 '+frozen)
    assets[id] = {url,digest,body}
  }
  return {html,assets,meta:{app,version,code:Number(code),certificate,apkSha256:hash(bytes),htmlSha256:hash(html)}}
}

// Read actual IndexedDB bytes. Never prime the library, write profile values or
// provide an in-memory vendor object across the two independent Edge launches.
async function inventory(page) {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some(x=>x.name==='super-slime')) return {}
    const read = r => new Promise((ok,fail) => {
      r.onsuccess=()=>ok(r.result)
      r.onerror=()=>fail(r.error)
    })
    const db = await read(indexedDB.open('super-slime'))
    try {
      const store = db.transaction('library').objectStore('library')
      const [keys,values] = await Promise.all([read(store.getAllKeys()),read(store.getAll())])
      const result = {}
      for (const [i,key] of keys.entries()) {
        const b = values[i] instanceof Blob ? await values[i].arrayBuffer() : values[i]
        const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',b))
        if (Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('') !== key) throw Error('组件哈希不匹配')
        result[key]=b.byteLength
      }
      return result
    } finally { db.close() }
  })
}

async function exercise({html,assets,meta}, old) {
  const before = old?.library ?? {}
  const calls = [], errors = []
  let allowed
  const context = await chromium.launchPersistentContext(profile, {
    executablePath:edge,headless:true,env,viewport:{width:375,height:800},locale:'zh-CN',isMobile:true,
    hasTouch:true,colorScheme:'light',serviceWorkers:'block',offline:true,
    args:['--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync','--disable-component-update'],
  })
  const page = context.pages()[0]
  try {
    page.setDefaultTimeout(12000)
    page.on('pageerror', e=>errors.push(e.name))
    await context.route('**/*', async route=>{
      const req=route.request(), url=req.url(), headers=req.headers()
      if(url===origin && req.method()==='GET' && req.isNavigationRequest())
        return route.fulfill({contentType:'text/html;charset=utf-8',body:html,headers:{'cache-control':'no-store'}})
      if(!allowed || url!==assets[allowed].url || req.method()!=='GET' || req.postData()!==null || headers.cookie || headers.referer) {
        errors.push('出现额外请求或意外携带数据')
        return route.abort('internetdisconnected')
      }
      const id=allowed
      allowed=undefined
      calls.push(id)
      return route.fulfill({body:assets[id].body,contentType:'application/octet-stream',
        headers:{'Access-Control-Allow-Origin':origin.slice(0,-1),'Cache-Control':'no-store'}})
    })
    await context.addInitScript(()=>{
      window.SuperSlimeAndroid={saveBase64(name,type,body){
        window.saved={name,type,body}
        queueMicrotask(()=>window.dispatchEvent(new CustomEvent('super-slime-save',{detail:{ok:true}})))
        return true
      }}
    })
    const press=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first().click()
    const prefs=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),prefKey)
    const home=async()=>{await page.goto(origin);await page.locator('.hero').waitFor()}
    const field=name=>page.getByLabel(name,{exact:true})
    const open=async (tool,id)=>{
      await field('搜索工具').fill(tool)
      allowed=before[assets[id].digest] ? undefined : id
      await page.locator('[data-tool="'+tool+'"] .entry-body').click()
      await page.locator('.workspace').waitFor()
    }
    await home()
    if (old && resolve(to) === currentApk) {
      const logo = page.getByRole('button',{name:'选择文件',exact:true})
      await logo.locator('img').waitFor()
      assert.equal(await logo.innerText(),'')
      assert.equal(await field('搜索工具').getAttribute('placeholder'),null)
      assert.equal(await page.locator('[data-tool]').count(),0,'升级后首页不应展开目录或推荐')
      assert.deepEqual(await page.locator('.dock button').allInnerTexts(),['首页','工具','工作流','任务'])
    }
    assert.deepEqual(await inventory(page),before)
    if(old) assert.deepEqual(await prefs(),old.prefs,'升级启动更改了偏好记录')
    await press('设置')
    await page.getByText('v'+meta.version+' · ',{exact:false}).waitFor()
    if(!old){await press('深色');await press('墨黑')}
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
    assert.equal(await page.locator('html').getAttribute('data-palette'),'ink')
    await press(/工具管理/)
    await field('搜索工具').fill('image.compress')
    const hide=page.getByRole('checkbox',{name:'图片压缩',exact:true})
    if(!old) await hide.uncheck()
    await hide.waitFor()
    assert.equal(await hide.isChecked(),false)
    await home()
    await press('工作流')
    if(!old){
      await press('二维码生成并打包')
      await field('工作流名称').fill(flowName)
      await press('保存')
    }
    await page.locator('.flow').filter({hasText:flowName}).getByRole('button',{name:'使用工作流'}).click()
    await field('输入内容').fill(marker)
    await press('运行工作流')
    await page.locator('.output .download').click()
    await page.waitForFunction(()=>!!window.saved)
    const result=await page.evaluate(()=>window.saved)
    assert.match(result.name,/\.zip$/i)
    const files=unzipSync(Buffer.from(result.body,'base64'))
    const names=Object.keys(files)
    assert.equal(names.length,1)
    assert.match(names[0],/\.png$/i)
    assert.deepEqual(calls,[])
    await home()
    await open('dev.sql','sql-formatter')
    if(!old){
      await press('收藏')
      await field('关键字').selectOption('lower')
      await field('方言').selectOption('sqlite')
      await press('保存为默认参数')
    }
    await page.getByRole('button',{name:'取消收藏',exact:true}).waitFor()
    assert.equal(await field('关键字').inputValue(),'lower')
    assert.equal(await field('方言').inputValue(),'sqlite')
    await field('输入内容').fill(sql)
    await press('开始处理')
    const formatted=(await page.locator('.out').innerText()).replace(/\s+/g,' ').trim()
    assert.match(formatted,/^select city, .* from districts where population > 23 group by city;/)
    if(old) assert.equal(formatted,old.formatted)
    await home()
    await open('image.scan','jsqr')
    await field('选择本地文件').setInputFiles({name:'验证 中文二维码.png',mimeType:'image/png',buffer:Buffer.from(files[names[0]])})
    await press('开始处理')
    assert.equal((await page.locator('.out').innerText()).trim(),marker)
    const expected=Object.entries(assets).filter(([,a])=>!before[a.digest]).map(([id])=>id)
    assert.deepEqual(calls,expected,'仅允许获取尚未缓存的精确版本')
    const library=await inventory(page)
    assert.deepEqual(library,{...before,...Object.fromEntries(Object.values(assets).map(a=>[a.digest,a.body.length]))})
    const settings=await prefs()
    assert.deepEqual(settings.favorites,['dev.sql'])
    assert.deepEqual(settings.hidden,['image.compress'])
    assert.deepEqual(settings.recent,['image.scan','dev.sql'])
    assert.deepEqual(settings.flows[0].steps.map(s=>s.id),['image.qrcode','file.zip'])
    assert.ok(!JSON.stringify(settings).includes(marker)&&!JSON.stringify(settings).includes(sql))
    if(old) assert.deepEqual(settings,old.prefs)
    assert.deepEqual(errors,[])
    const report={...meta,library,requests:calls,downloadBytes:calls.reduce((sum,id)=>sum+assets[id].body.length,0)}
    console.log(meta.version, '组件请求', calls, '下载字节',report.downloadBytes)
    return {report,library,prefs:settings,formatted}
  } catch(error) {
    console.error('升级检查中断',meta.version,calls,errors,run)
    await page.screenshot({path:join(run,'failure.png')}).catch(()=>{})
    throw error
  } finally { await context.close() }
}

const previous=await readApk(from), current=await readApk(to)
assert.equal(previous.meta.certificate,current.meta.certificate,'APK 签名证书不同')
assert.ok(previous.meta.code<current.meta.code,'新版 versionCode 必须递增')
assert.notEqual(previous.meta.htmlSha256,current.meta.htmlSha256)
const first=await exercise(previous)
const second=await exercise(current,first)
const report=join(run,'report.json')
await writeFile(report,JSON.stringify({from:first.report,to:second.report},null,2))
console.log('签名、包名、升级缓存、偏好、工作流和两项按需工具通过',report)
