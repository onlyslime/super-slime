import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {PDFDocument} from 'pdf-lib'
import {navigate} from './ui-catalog.mjs'
import {dropPaths} from './ui-input.mjs'

// Read the pages back, since a correctly sorted list alone doesn't prove the
// processor received that order. Each source PDF has a distinct page width.
export async function exerciseFileOrder({page,data,shot,rpc}){
  const phone=!rpc
  const parts=[10,2,1,21,4,3,7,6,5,9,8]
  const filename=n=>'第 '+n+' 部分.pdf'
  const sorted=[...parts].sort((a,b)=>a-b)
  const sources=[]
  for(const n of parts){
    const doc=await PDFDocument.create()
    doc.addPage([200+n,360])
    const name=filename(n),buffer=Buffer.from(await doc.save())
    if(phone)sources.push({name,buffer,mimeType:'application/pdf'})
    else{
      const path=join(data,name)
      await writeFile(path,buffer,{flag:'wx'})
      sources.push(path)
    }
  }
  const tap=locator=>phone?locator.tap():locator.click()
  const press=name=>tap(page.getByRole('button',{name,exact:true}))
  const toggle=()=>tap(page.locator(phone?'.file-summary>.line':'.file-summary'))
  const order=async expected=>assert.deepEqual(await page.locator(phone?'.picked b':'.inputs .file-name').allTextContents(),expected.map(filename))
  const merge=()=>tap(page.locator('[data-tool="pdf.merge"] '+(phone?'.entry-body':'.tool-link')))
  if(phone)await page.getByLabel('选择待处理文件',{exact:true}).setInputFiles(sources)
  else{
    await navigate(page,'首页')
    await dropPaths(page,sources)
  }
  await toggle()
  await order(parts)
  await press('按名称排序')
  await order(sorted)
  await shot('batch-sort')
  await press('倒序')
  await order([...sorted].reverse())
  await press('移除第 1 项 第 21 部分.pdf')
  await order([...sorted].reverse().slice(1))
  await toggle()
  await toggle()
  await press('撤销')
  await order([...sorted].reverse())
  await press('撤销')
  await order(sorted)
  await merge()
  await page.locator('.file-order').waitFor()
  await order(sorted)
  await press('下移第 1 项 第 1 部分.pdf')
  await order([2,1,...sorted.slice(2)])
  await press('撤销')
  await press('倒序')
  await press('换工具')
  await toggle()
  await order([...sorted].reverse())
  await merge()
  await page.locator('.file-order').waitFor()
  if(!phone){
    for(const id of ['pdf.number','pdf.merge']){
      await page.keyboard.press('Control+k')
      await page.getByLabel('全局搜索',{exact:true}).fill(id)
      await page.locator('.finder [data-tool="'+id+'"] button').click()
      await order([...sorted].reverse())
    }
  }
  await press('按名称排序')
  await shot('batch-tool')
  await page.getByRole('button',{name:/开始处理/}).click({timeout:90000})
  let output
  if(phone){
    const saving=page.waitForEvent('download',{timeout:30000})
    await page.locator('.download').first().click()
    output=await (await saving).path()
  }else{
    output=await page.locator('.output-item').first().getAttribute('title',{timeout:60000})
  }
  const pdf=await PDFDocument.load(await readFile(output))
  assert.deepEqual(pdf.getPages().map(p=>p.getWidth()),sorted.map(n=>n+200))
  if(phone){
    await press('返回')
    await press('返回')
    await press('任务')
    await tap(page.locator('.task-head').first())
  }else{
    await navigate(page,'任务')
    await page.locator('.task-row .row-heading').first().click()
  }
  await tap(page.locator(phone?'.task':'.task-row').first().getByRole('button',{name:'修改输入'}))
  await page.locator('.file-order').waitFor()
  await order(sorted)
  if(!phone){
    await navigate(page,'首页')
    const missing=join(data,filename(12))
    const {error}=await rpc('submit',{name:'补选文件',steps:[{id:'pdf.merge',options:{}}],folder:join(data,'中文 输出'),
      files:[sources[0],missing,sources[1]],text:''})
    assert.ifError(error)
    await navigate(page,'任务')
    const failed=page.locator('.task-row').filter({hasText:'补选文件'})
    await failed.locator('.status.error').waitFor()
    await failed.getByRole('button',{name:'修改输入'}).click()
    await page.getByRole('button',{name:'补选第 2 项 第 12 部分.pdf'}).waitFor()
    await order([10,12,2])
    assert.equal(await page.getByRole('button',{name:/开始处理/}).isDisabled(),true)
    await shot('batch-missing')
    await writeFile(missing,await readFile(sources[2]),{flag:'wx'})
    await dropPaths(page,[missing])
    await page.locator('.missing-file').waitFor({state:'detached'})
    await page.locator('.work-input button.primary:enabled').waitFor()
    await order([10,12,2])
    await navigate(page,'首页')
  }
  console.log('11 份 PDF 自然排序、倒序、移除、连续撤销、切换工具和输出页序核验通过')
}
