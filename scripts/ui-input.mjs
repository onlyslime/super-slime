import {join} from 'node:path'
import {readFile,writeFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {PDFDocument} from 'pdf-lib'
import assert from 'node:assert/strict'
import {components} from './ui-catalog.mjs'

export async function dropPaths(page,paths,preview){
  const cdp=await page.context().newCDPSession(page)
  try{
    // Aim near the edge of the page, well outside the clickable logo. Dragging
    // into an otherwise empty part of the home page should work, too.
    const box=await page.locator('main').boundingBox()
    assert(box,'未找到文件拖入区')
    const event={x:box.x+30,y:box.y+30,data:{items:[],files:paths,dragOperationsMask:1}}
    for(const type of ['dragEnter','dragOver'])await cdp.send('Input.dispatchDragEvent',{type,...event})
    await page.locator('.drag-overlay').waitFor()
    if(preview)await preview()
    await cdp.send('Input.dispatchDragEvent',{type:'drop',...event})
    await page.locator('.drag-overlay').waitFor({state:'detached'})
  }finally{await cdp.detach()}
}

export async function compose(locator,ctrlKey=false){
  await locator.evaluate((el,ctrlKey)=>{
    for(const state of [{isComposing:true},{keyCode:229}]){
      el.dispatchEvent(new KeyboardEvent('keydown',{code:'Enter',key:'Enter',bubbles:true,cancelable:true,ctrlKey,...state}))
    }
  },ctrlKey)
}

// This profile has no PATH runtime. Use the actual host
// and drag objects, including a rejected extension and an incomplete merge.
export async function exerciseNoTransfer({page,q,shot,rpc,data,boot}){
  const pick=async id=>{
    await q.fill(boot.tools.find(t=>t.id===id).name)
    await page.locator('[data-tool="'+id+'"] .tool-link').click()
    await page.locator('.tool-page').waitFor()
  }
  const idle=async()=>{
    await page.waitForTimeout(320)
    assert.equal((await rpc('boot')).result.runtime,'')
    assert.equal(await page.locator('.alert,.preparing').count(),0)
    assert.equal(await page.evaluate(()=>window.__preparing),0)
    assert.ok(!existsSync(join(data,'runtime')))
  }
  await page.evaluate(()=>{
    window.__preparing=0
    window.chrome.webview.addEventListener('message',e=>{
      if(e.data.event==='installation'&&e.data.data)window.__preparing++
    })
  })
  await compose(q)
  await idle()
  assert.equal(await page.locator('.tool-page').count(),0)
  await components(page)
  await page.getByRole('button',{name:'重新检测',exact:true}).click()
  await page.locator('.toast').waitFor()
  const detection=await rpc('engines')
  assert.ifError(detection.error)
  assert.equal(detection.result.length,boot.engines.length)
  assert.ok((await rpc('engine.path',{id:'ffprobe',path:join(data,'验证 文本.txt')})).error)
  assert.ok((await rpc('engine.path',{id:'ffprobe',path:''})).result.length)
  await idle()
  await pick('video.transcribe')
  await idle()
  await dropPaths(page,[join(data,'验证 文本.txt')])
  await page.locator('.inline-error').waitFor()
  await idle()
  assert.match(await page.locator('.inline-error').innerText(),/不支持/)
  await shot('rejected-input')
  await page.getByRole('button',{name:'清空',exact:true}).click()
  const damaged=join(data,'损坏的 样本.mp4')
  await writeFile(damaged,'not a video',{flag:'wx'})
  await dropPaths(page,[damaged])
  await page.getByText(/文件头与 MP4/).waitFor()
  await idle()
  await pick('pdf.merge')
  const single=join(data,'第一份 合并文件.pdf')
  const pdf=await PDFDocument.create()
  pdf.addPage([180,160])
  await writeFile(single,await pdf.save(),{flag:'wx'})
  await dropPaths(page,[single])
  await page.locator('.inline-error').waitFor()
  await idle()
  assert.match(await page.locator('.inline-error').innerText(),/至少选择 2/)
  await pick('system.monitor')
  await page.locator('.meters').waitFor()
  await page.locator('.plot canvas').first().waitFor()
  await page.getByRole('button',{name:'暂停采样',exact:true}).click()
  const readings=(await rpc('resources')).result
  assert.ok(readings.cpu>=0&&readings.cpu<=100&&readings.total>readings.free&&readings.free>=0&&readings.cores>0&&readings.model)
  const png=await page.locator('.plot canvas').first().evaluate(c=>c.toDataURL())
  const output=await rpc('exportImage',{folder:data,data:png})
  assert.ifError(output.error)
  assert.deepEqual(await readFile(output.result),Buffer.from(png.split(',')[1],'base64'))
  assert.ok((await rpc('exportImage',{folder:data,data:'data:image/png;base64,QUJD'})).error)
  await idle()
  await shot('monitor-offline')
  console.log('中文组词、检测和指定路径、错误文件、合并缺一份、无运行时资源监控与 PNG 导出均未发起准备')
}

export async function startFileTool({page,q,data}){
  await q.fill('文件完整性校验')
  await page.locator('[data-tool="file.hash"] .tool-link').click()
  await page.locator('.work-grid').waitFor()
  assert.ok(!existsSync(join(data,'runtime')))
  await dropPaths(page,[join(data,'验证 文本.txt')])
  await page.locator('.file-item').first().waitFor()
}
