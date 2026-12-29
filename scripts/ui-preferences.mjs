// Transfer only the documented subset, on the cold Windows host and Android page.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {favorites,navigate,scene} from './ui-catalog.mjs'

const press=(page,name)=>page.getByRole('button',{name,exact:true}).first().click()
const choose=(page,file)=>page.getByLabel('选择偏好 JSON').setInputFiles(file)
const result=page=>page.locator('.pref-transfer-note')
const review=page=>page.getByRole('group',{name:'核对偏好'})
const confirm=page=>press(page,'应用偏好')
const checkWidth=async page=>assert.deepEqual(await page.locator('.pref-transfer, .pref-review, body').evaluateAll(rows=>
  rows.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[])

async function android({file,shots,output}){
  const edge=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir=>join(dir,'Microsoft/Edge/Application/msedge.exe'))].find(f=>f&&existsSync(f))
  const browser=await chromium.launch({executablePath:edge,headless:true})
  const context=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:320,height:640},locale:'zh-CN',colorScheme:'light',acceptDownloads:true})
  const unexpected=[]
  const home='https://appassets.androidplatform.net/'
  const html=await readFile('dist/mobile-shell/index.html')
  await context.route('**/*',route=>{
    if(route.request().url()===home)return route.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    unexpected.push(route.request().url());return route.abort()
  })
  const page=await context.newPage()
  page.on('pageerror',e=>unexpected.push(e.message))
  const profile=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('super-slime.profile.v1')))
  const shot=name=>page.screenshot({path:join(shots,'pref-'+name+'.png'),scale:'css',animations:'disabled'})
  page.setDefaultTimeout(8000)
  try{
    await page.goto(home)
    await page.evaluate(()=>localStorage.setItem('super-slime.profile.v1',JSON.stringify({
      theme:'dark',palette:'ink',defaults:{},flows:[],recent:['pdf.split'],hidden:['pdf.merge'],favorites:['pdf.split']
    })))
    await page.reload()
    await press(page,'设置')
    const before=await profile()
    await choose(page,file)
    const panel=review(page)
    await panel.waitFor()
    assert.match(await panel.innerText(),/加入 1 个收藏/)
    assert.match(await panel.innerText(),/跳过 2 个/)
    assert.match(await panel.innerText(),/JSON 格式化/)
    assert.equal(await panel.getByRole('checkbox').nth(1).isChecked(),false)
    assert.equal(await panel.getByRole('checkbox').nth(1).evaluate(el=>getComputedStyle(el,'::before').content),'none')
    await checkWidth(page)
    await shot('phone-review')
    await press(page,'取消')
    assert.deepEqual(await profile(),before)
    await choose(page,file)
    await confirm(page)
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('super-slime.profile.v1')).favorites.includes('dev.json'))
    const now=await profile()
    assert.deepEqual(now,{...before,favorites:['pdf.split','dev.json']})
    await page.reload()
    await press(page,'设置')
    const got=page.waitForEvent('download')
    await press(page,'导出偏好')
    await (await got).saveAs(output)
    const saved=JSON.parse(await readFile(output,'utf8'))
    assert.deepEqual(saved,{kind:'super-slime/preferences',version:1,platform:'android',theme:'dark',palette:'ink',favorites:now.favorites})
    assert.deepEqual(unexpected,[])
    await checkWidth(page)
  }catch(e){await shot('phone-failure');throw e}
  finally{await context.close();await browser.close()}
}

export async function exercisePreferences({page,shot,shots,q,rpc,data}){
  const boot=async()=>{const {result,error}=await rpc('boot');assert.ifError(error);assert.equal(result.runtime,'');return result.settings}
  const before=await boot()
  await q.fill('')
  const shown=['pdf.merge','system.env','dev.json']
  await favorites(page,shown)
  await navigate(page,'设置')
  await press(page,'导出偏好')
  await result(page).getByText(/已保存/).waitFor()
  const dest=join(data,'中文 偏好输出')
  const files=(await readdir(dest)).filter(f=>f.endsWith('.json'))
  assert.equal(files.length,1)
  const file=join(dest,files[0])
  const content=await readFile(file,'utf8')
  assert.deepEqual(JSON.parse(content),{
    kind:'super-slime/preferences',version:1,platform:'windows',theme:'light',palette:'classic',
    favorites:['pdf.merge','system.env','dev.json']
  })
  await shot('pref-saved')
  const output=join(data,'来自手机 深色.json')
  await android({file,shots,output})
  const extra=join(data,'无效 选项.json')
  await writeFile(extra,JSON.stringify({...JSON.parse(content),tray:true}),{flag:'wx'})
  await choose(page,extra)
  await page.locator('.pref-transfer [role=alert]').waitFor()
  assert.deepEqual(await boot(),before)
  await choose(page,output)
  await review(page).waitFor()
  await page.keyboard.press('Escape')
  await review(page).waitFor({state:'hidden'})
  assert.deepEqual(await boot(),before)
  await choose(page,output)
  const panel=review(page)
  await panel.waitFor()
  assert.match(await panel.innerText(),/加入 1 个收藏/)
  assert.match(await panel.innerText(),/已收藏 1 个/)
  await panel.getByRole('checkbox').nth(1).check()
  await checkWidth(page)
  await shot('pref-review')
  const cdp=await page.context().newCDPSession(page)
  try{
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:730,height:490,deviceScaleFactor:2,mobile:false})
    await panel.scrollIntoViewIfNeeded()
    await checkWidth(page)
    await shot('pref-narrow')
  }finally{
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await cdp.detach()
  }
  await confirm(page)
  await result(page).getByText(/已应用/).waitFor()
  const after=await boot()
  assert.deepEqual(after,{...before,theme:'dark',scene:'ink',favorites:[...before.favorites,'pdf.split']})
  assert.equal(await readFile(file,'utf8'),content)
  await choose(page,output)
  await panel.waitFor()
  assert.equal(await panel.getByRole('button',{name:'应用偏好'}).isDisabled(),true)
  await shot('pref-repeat')
  await press(page,'取消')
  await favorites(page,[...shown,'pdf.split'])
  await page.getByTitle('切换浅色模式').click()
  await scene(page,'咖褐')
  console.log('偏好导出 → 320px 手机取消、合并、重载与导出 → Windows 核对与去重，全程未启动处理服务')
}
