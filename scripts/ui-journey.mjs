// Runs against a real WebView2 window in an isolated temporary profile.
import {join,resolve} from 'node:path'
import {existsSync} from 'node:fs'
import {writeFile,readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {PDFDocument} from 'pdf-lib'
import {dropPaths} from './ui-input.mjs'
import {browse,components,favorites,navigate} from './ui-catalog.mjs'

export async function exercise({page,data,shot,q,rpc}){
  const button=(name)=>page.getByRole('button',{name,exact:true}).first()
  const select=async(name,id)=>{
    await q.fill(name)
    await page.locator('[data-tool="'+id+'"] .tool-link').click()
  }
  const home=async()=>{await navigate(page,'首页');await page.locator('.landing .hero').waitFor()}
  const drop=paths=>dropPaths(page,paths)
  async function outputs(n,workflow=false){
    await page.getByRole('button',{name:workflow?/运行工作流/:/开始处理/}).click({timeout:100000})
    const files=page.locator('.output-item')
    await files.nth(n-1).waitFor({timeout:60000})
    const paths=await files.evaluateAll(items=>items.map(node=>node.title))
    assert.equal(paths.length,n)
    for(const path of paths){
      assert.ok(existsSync(path),path)
      assert.ok(resolve(path).startsWith(join(data,'中文 输出')+'\\'),path)
    }
    return paths
  }
  await browse(page,'最近')
  await page.locator('[data-tool="dev.json"]').waitFor()
  await browse(page)
  await page.locator('.tool-groups').getByRole('button',{name:'文本与开发'}).click()
  await page.locator('[data-tool="dev.json"]').hover()
  await page.locator('[data-tool="dev.json"] .star').click()
  await favorites(page,['dev.json'])
  await button('设置').click()
  await button('工具管理').click()
  const enable=page.getByRole('switch',{name:'JSON 格式化',exact:true})
  assert.equal(await enable.getAttribute('aria-checked'),'true')
  await enable.click()
  await favorites(page,[])
  await page.getByText('暂无收藏',{exact:true}).waitFor()
  await button('设置').click()
  await button('工具管理').click()
  assert.equal(await enable.getAttribute('aria-checked'),'false')
  await enable.click()
  await favorites(page,['dev.json'])
  await home()
  await page.keyboard.press('Control+k')
  assert.ok(await q.evaluate(el=>document.activeElement===el))
  await select('系统资源监控','system.monitor')
  await page.locator('.meters').waitFor()
  await button('暂停采样').click()
  await button('继续采样').waitFor()
  await shot('monitor')
  await button('继续采样').click()
  console.log('Favorites, tool disable/re-enable, keyboard search, live monitor passed')
  await home()
  await select('窗口管理','system.windows')
  await page.getByRole('button',{name:/列出窗口/}).click({timeout:60000})
  await page.locator('.work-result .result-body').waitFor({timeout:40000})
  // This is a read-only selection test. Never apply changes to an existing user window.
  const pick=page.locator('.window-choice').first()
  if(await pick.count()){
    const target=await pick.innerText()
    await pick.click()
    const confirm=page.getByRole('switch',{name:/我已核对窗口编号/})
    assert.equal(await page.getByLabel('目标窗口编号',{exact:true}).inputValue(),target)
    assert.equal(await confirm.getAttribute('aria-checked'),'false')
    await confirm.click()
    await page.getByLabel('操作',{exact:true}).selectOption('center')
    assert.equal(await confirm.getAttribute('aria-checked'),'false')
    assert(await pick.isVisible())
    await confirm.click()
    await pick.click()
    assert.equal(await confirm.getAttribute('aria-checked'),'false')
    console.log('Window selection, mode switch and one-shot confirmation reset passed')
  }
  await home()
  await page.locator('.toast').waitFor({state:'hidden'})
  const files=[]
  for(const [n,width]of [298,422].entries()){
    const doc=await PDFDocument.create()
    doc.addPage([width,500]).drawText('super-slime '+n,{x:10,y:75})
    const path=join(data,'输入 文档 '+(n+1)+'.pdf')
    const bytes=Buffer.from(await doc.save())
    await writeFile(path,bytes,{flag:'wx'})
    files.push({path,bytes})
  }
  const beforeDrop=(await rpc('list')).result.length
  await dropPaths(page,[files[0].path],()=>shot('drag'))
  const names=page.locator('.file-bar strong')
  await names.waitFor()
  assert.equal(await names.innerText(),'输入 文档 1.pdf')
  const order=await page.locator('.tool-card').evaluateAll(list=>list.map(el=>el.dataset.tool))
  assert.ok(order.includes('pdf.split')&&order.indexOf('pdf.split')<order.indexOf('pdf.merge'),'单份 PDF 优先显示可以直接处理的工具')
  assert.ok(!order.includes('image.compress')&&!order.includes('dev.json'))
  await page.getByTitle('清除文件').click()
  await page.locator('.landing .hero').waitFor()
  await drop(files.map(item=>item.path))
  await names.waitFor()
  await page.locator('[data-tool="pdf.merge"]').waitFor()
  assert.equal(await names.getAttribute('title'),'输入 文档 1.pdf\n输入 文档 2.pdf')
  assert.equal(await page.locator('.tool-card.selected').getAttribute('data-tool'),'pdf.merge')
  await page.waitForFunction(()=>document.activeElement===document.querySelector('input[aria-label="全局搜索"]'))
  await page.keyboard.press('ArrowDown')
  assert.notEqual(await page.locator('.tool-card.selected').getAttribute('data-tool'),'pdf.merge')
  await page.keyboard.press('ArrowUp')
  await shot('matched')
  await q.fill('图片压缩')
  assert.equal(await page.locator('[data-tool="image.compress"]').count(),0)
  await page.keyboard.press('Escape')
  assert.equal(await q.inputValue(),'')
  assert.equal(await names.getAttribute('title'),'输入 文档 1.pdf\n输入 文档 2.pdf')
  await q.fill('PDF 合并')
  assert.equal(await page.locator('.tool-card.selected').getAttribute('data-tool'),'pdf.merge')
  assert.equal((await rpc('list')).result.length,beforeDrop,'拖入、搜索和匹配文件不得自动执行任务')
  await page.keyboard.press('Enter')
  await page.getByText('输入 文档 2.pdf',{exact:true}).first().waitFor()
  const [merged]=await outputs(1)
  const pageSizes=async path=>(await PDFDocument.load(await readFile(path))).getPages().map(p=>p.getWidth())
  assert.deepEqual(await pageSizes(merged),[298,422])
  for(const f of files)assert.deepEqual(await readFile(f.path),f.bytes)
  await shot('merge')
  console.log('Native drag, PDF suggestion, merge, original preservation passed')
  await button('工作流').click()
  await page.locator('.preset').filter({hasText:'缩放并压缩图片'}).first().click()
  await page.locator('.flow-name input').fill('相册 轻量副本')
  await shot('flow-editor')
  await button('保存工作流').click()
  await button('使用').click()
  const pictures=[]
  for(const n of [1,2]){
    const path=join(data,'样本 照片 '+n+'.png')
    const width=1200+200*n
    const mark=await sharp('assets/logo.svg',{density:512}).resize(380).png().toBuffer()
    const bytes=await sharp({create:{width,height:850,channels:3,background:n===1?'#F1E8DC':'#E5DBD3'}})
      .composite([{input:mark,gravity:'centre'}]).png().toBuffer()
    await writeFile(path,bytes,{flag:'wx'})
    pictures.push({path,bytes})
  }
  await drop(pictures.map(f=>f.path))
  await page.getByText('样本 照片 2.png',{exact:true}).first().waitFor()
  const produced=await outputs(2,true)
  for(const [n,path]of produced.entries()){
    const meta=await sharp(path).metadata()
    assert.ok(meta.width>0&&meta.height>0&&meta.width<=1600&&meta.height<=850,path)
    assert.deepEqual(await readFile(pictures[n].path),pictures[n].bytes)
  }
  await page.locator('img[alt="处理结果预览"]').waitFor()
  await page.locator('.output-item small').first().waitFor()
  await shot('workflow-result')
  await button('继续处理').click()
  await names.waitFor()
  await page.locator('[data-tool="image.convert"]').waitFor()
  console.log('Saved workflow, batch files, image round-trip and originals passed')
  await components(page)
  await button('工具缓存').click()
  if(await page.getByText('已缓存工具',{exact:true}).count()){
    await page.getByText('PDF 合并',{exact:true}).first().waitFor()
    await shot('cache')
  }
  await home()
}
