// Real built mobile pages, no network. The controlled native bridge supplies only
// synthetic metadata. Java's own URL, approval and HTTP tests are separate.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join} from 'node:path'

const exe=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean).map(p=>join(p,'Microsoft/Edge/Application/msedge.exe'))].find(f=>f&&existsSync(f))
const browser=await chromium.launch({executablePath:exe,headless:true})
const output='artifacts/mobile-doi'
await mkdir(output,{recursive:true})
try{
  for(const native of [true,false]){
    const html=await readFile('dist/mobile-shell/index.html')
    const context=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:360,height:720},locale:'zh-CN',colorScheme:'light'})
    const page=await context.newPage()
    const unexpected=[]
    const home='https://appassets.androidplatform.net/'
    page.on('pageerror',e=>unexpected.push(e.message))
    await page.route('**/*',route=>{
      if(route.request().url()===home)return route.fulfill({body:html,contentType:'text/html;charset=utf-8'})
      unexpected.push(route.request().url());return route.abort()
    })
    await page.addInitScript(native=>{
      window.requests=[];window.cancelled=[]
      if(native)window.SuperSlimeAndroid={
        requestDoi:(id,doi)=>{window.requests.push({id,doi});return true},
        cancelDoi:id=>{window.cancelled.push(id);return true}
      }
    },native)
    page.setDefaultTimeout(12000)
    const button=name=>page.getByRole('button',{name,exact:true}).first()
    const press=name=>button(name).click()
    await page.goto(home)
    await page.getByLabel('搜索工具',{exact:true}).fill('DOI')
    await page.locator('[data-tool="science.doi"] .entry-body').click()
    await press('示例')
    const input=page.getByLabel('输入内容',{exact:true})
    await press('检查编号')
    const out=page.locator('.result .out')
    await out.waitFor()
    assert.equal(await out.innerText(),'https://doi.org/10.1038/nphys1170')
    assert.equal(await page.evaluate(()=>window.requests.length),0)
    assert.equal(await button('查询文献').isVisible(),native)
    if(native){
      await input.fill('这是一段私人文本')
      await press('查询文献')
      await page.getByRole('alert').filter({hasText:'纯 DOI'}).waitFor()
      assert.equal(await page.evaluate(()=>window.requests.length),0)
      await input.fill('10.1234/Example')
      await press('查询文献')
      await page.waitForFunction(()=>window.requests.length===1)
      await press('取消')
      await page.waitForFunction(()=>window.cancelled.length===1)
      await press('查询文献')
      await page.waitForFunction(()=>window.requests.length===2)
      await page.evaluate(()=>{
        const send=({id,doi},title)=>window.dispatchEvent(new CustomEvent('super-slime-doi',{detail:{id,state:'ok',
          json:JSON.stringify({status:'ok',message:{DOI:doi,title:[title],author:[{name:'教学样本'}]}})}}))
        send(window.requests[0],'过期响应')
        send(window.requests[1],'题名 <b>文本</b>')
      })
      await out.waitFor()
      assert.match(await out.innerText(),/题名 <b>文本<\/b>/)
      assert.equal(await page.locator('.result table b').count(),0)
      assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('10.1234/Example')),false)
      await page.screenshot({path:join(output,'confirmed.png'),scale:'css',animations:'disabled'})
      await input.fill('10.1234/Test')
      await press('检查编号')
      await out.waitFor()
      assert.equal(await out.innerText(),'https://doi.org/10.1234/Test')
      assert.equal(await page.evaluate(()=>window.requests.length),2)
      await press('返回')
      await press('任务')
      assert.equal(await page.getByRole('button',{name:'重新执行'}).count(),0)
    }
    assert.deepEqual(unexpected,[])
    console.log(native?'native stub':'browser','DOI format, explicit lookup, no page network OK')
    await context.close()
  }
}finally{await browser.close()}
