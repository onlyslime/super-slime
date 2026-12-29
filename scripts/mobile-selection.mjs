import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {existsSync} from 'node:fs'
import {mkdir,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {PDFDocument} from 'pdf-lib'
import {vendors} from './vendor-mobile.mjs'

const bin=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
  .filter(Boolean).map(root=>join(root,'Microsoft/Edge/Application/msedge.exe'))].find(path=>path&&existsSync(path))
assert(bin)
const browser=await chromium.launch({executablePath:bin,headless:true})
const source=await readFile('dist/mobile-shell/index.html')
const origin='https://appassets.androidplatform.net/index.html'
const shots='artifacts/mobile-selection'
await mkdir(shots,{recursive:true})
const ids=new Map(Object.values(await vendors()).map(a=>[a.url,a.id]))
const doc=await PDFDocument.create()
doc.addPage([320,400])
const pdf={name:'中文 资料.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())}
try{
  for(const width of [320,360,430]){
    const height=width===320?640:width===360?740:844
    const page=await browser.newPage({viewport:{width,height},locale:'zh-CN',isMobile:true,hasTouch:true,colorScheme:'light'})
    const calls=[],errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(16000)
    await page.route('**/*',route=>{
      const url=route.request().url()
      if(url===origin)return route.fulfill({body:source,contentType:'text/html;charset=utf-8'})
      calls.push(ids.get(url)??'额外请求')
      return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'},body:'Unavailable'})
    })
    const shot=async name=>{
      await page.waitForTimeout(120)
      await page.screenshot({path:join(shots,name+'-'+width+'.png'),scale:'css',animations:'disabled'})
      const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('body,.frame,.titlebar,.workspace-commands,.action-footer,.panel,.file-item,.picked,.line,.content,.entry'))
          .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.scrollWidth,el.clientWidth]))
      assert.deepEqual(overflow,[],name)
    }
    const go=async key=>{
      await page.goto(origin)
      await page.locator('.hero').waitFor()
      await page.getByLabel('搜索工具',{exact:true}).fill(key)
      const entry=page.locator('[data-tool="'+key+'"]')
      assert.match(await entry.locator('button[aria-pressed]').getAttribute('aria-label'),/^收藏 .+/)
      await entry.locator('.entry-body').click()
      await page.locator('.workspace').waitFor()
    }
    const pick=items=>page.locator('[aria-label="选择本地文件"]').setInputFiles(items)
    try{
      await page.goto(origin)
      const picker=page.getByLabel('选择待处理文件',{exact:true})
      await picker.waitFor({state:'attached'})
      if(width===360){
        const check=async records=>{
          await picker.evaluate((input,records)=>{
            const transfer=new DataTransfer()
            for(const [name,bytes] of records)transfer.items.add(new File([new Uint8Array(bytes)],name))
            input.files=transfer.files
            input.dispatchEvent(new Event('change',{bubbles:true}))
          },records)
          await page.locator('.file-summary').waitFor()
          return page.locator('.entry[data-tool]').evaluateAll(nodes=>nodes.map(n=>n.dataset.tool))
        }
        const large=await check([['中文 大文件.pdf',20*1024**2]])
        assert(!large.includes('pdf.ocr')&&large.includes('pdf.text'))
        const compare=await check([['甲.txt',1_200_000],['乙.txt',1_200_000]])
        assert(!compare.includes('document.diff'))
        assert.deepEqual(calls,[])
        console.log('移动端匹配时已过滤单份与合计超限的候选，未下载组件')
      }
      await go('dev.json')
      const input=page.getByLabel('输入内容',{exact:true})
      const text='{"测试":"保留输入"}'
      await input.fill(text)
      assert.equal(await page.evaluate(()=>window.superSlimeBack()),true)
      assert.equal(await input.inputValue(),text)
      assert.ok(await input.evaluate(n=>document.activeElement!==n))
      await input.focus()
      await page.keyboard.press('Escape')
      assert.equal(await input.inputValue(),text)
      await page.keyboard.press('Escape')
      await page.locator('.workspace').waitFor({state:'detached'})
      for(const key of ['image.cutout','image.scan','image.exif','audio.transcribe','video.transcribe','video.convert','pdf.text','pdf.ocr']){
        await go(key)
        await pick({name:'不能处理.txt',mimeType:'text/plain',buffer:Buffer.from('oops')})
        await page.getByText(/不支持的文件格式/).waitFor()
        const ext=key==='audio.transcribe'?'wav':key.startsWith('video.')?'mp4':key==='pdf.text'?'pdf':'png'
        await pick({name:'损坏 样本.'+ext,mimeType:'application/octet-stream',buffer:Buffer.from('oops')})
        await page.waitForFunction(()=>{const t=document.querySelector('.error')?.textContent;return t&&!t.includes('不支持的文件格式')})
        assert.equal(await page.locator('.picked').count(),0)
        assert.deepEqual(calls,[])
      }
      await go('pdf.merge')
      await pick(pdf)
      await page.locator('.file-item').waitFor()
      await page.waitForTimeout(250)
      assert.deepEqual(calls,[],'合并只选择一份文件时不获取组件')
      await go('image.resize')
      const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
      await pick(['已经选择的 资料.png','保留名称.png'].map(name=>({name,mimeType:'image/png',buffer:png})))
      await page.locator('.picked .file-item').last().waitFor()
      await pick({name:'添加错误的文件.txt',mimeType:'text/plain',buffer:Buffer.from('bad')})
      await page.getByText(/不支持的文件格式/).waitFor()
      assert.equal(await page.locator('.picked .file-item').count(),2)
      assert.deepEqual(await page.locator('.file-controls button,.file-item button').evaluateAll(buttons=>buttons.filter(b=>b.clientWidth<44||b.clientHeight<44).map(b=>b.textContent)),[])
      assert.equal(await page.getByLabel('移除第 2 项 保留名称.png',{exact:true}).count(),1)
      await shot('files')
      assert.deepEqual(calls,[])
      await go('pdf.ocr')
      await page.getByLabel('识别语言',{exact:true}).selectOption('chi_sim+eng')
      await pick(pdf)
      await page.locator('.import-row').nth(5).waitFor()
      assert.deepEqual(calls.sort(),['ocr-chi','ocr-core','ocr-eng','ocr-wasm','pdfjs-main','pdfjs-worker'])
      await shot('offline')
      await page.setViewportSize({width,height:width===320?325:425})
      for(const name of ['从文件导入','重试']){
        const box=await page.getByRole('button',{name,exact:true}).boundingBox()
        assert.ok(box&&box.height>=44&&box.y+box.height<=page.viewportSize().height+1)
      }
      const room=await page.locator('.content').evaluate(el=>el.clientHeight)
      assert.ok(room>=145,'操作页可视高度仅 '+room)
      await shot('keyboard')
      assert.deepEqual(errors,[])
      console.log(width+'px · 错误输入零下载，保留已选文件、返回与热区检查通过。键盘收起空间模拟后可用高度 '+room+'px')
    }catch(error){
      console.log(await page.locator('body').innerText().then(s=>s.slice(-450)))
      await page.screenshot({path:join(shots,'failure.png'),scale:'css'})
      throw error
    }finally{await page.close()}
  }
}finally{await browser.close()}
