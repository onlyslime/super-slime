import assert from 'node:assert/strict'
import {navigate} from './ui-catalog.mjs'

export async function exerciseTaskEdit({page,rpc,shot}){
  const phone=!rpc
  const press=name=>page.getByRole('button',{name,exact:true}).first().click()
  const go=name=>phone?press(name):navigate(page,name)
  const search=page.getByLabel(phone?'搜索工具':'全局搜索',{exact:true})
  const input=page.getByLabel('输入内容',{exact:true})
  const indent=page.getByLabel('缩进',{exact:true})
  const run=()=>page.getByRole('button',{name:/开始处理/}).click()
  const marker='仅本次任务的错误样本'
  const text='{"'+marker+'":42'
  await go('首页')
  await search.fill('dev.json')
  await page.locator('[data-tool="dev.json"] '+(phone?'.entry-body':'.tool-link')).click()
  await input.fill(text)
  await indent.selectOption('4')
  await run()
  await page.locator(phone?'.action-footer .error':'.work-result .outcome.error').waitFor()
  if(phone){
    await press('返回')
    if(await page.getByLabel('清空搜索',{exact:true}).count())await press('清空搜索')
  }
  await go('任务')
  const tasks=page.locator(phone?'.task':'.task-row')
  const head=tasks.first().locator(phone?'.task-head':'.row-heading')
  await head.click()
  await shot('task-recover')
  const count=await tasks.count()
  await tasks.first().getByRole('button',{name:'修改输入'}).click()
  assert.equal(await input.inputValue(),text)
  assert.equal(await indent.inputValue(),'4')
  assert.equal(await page.locator(phone?'.action-footer .error':'.work-result .outcome.error').count(),0)
  await press('定位错误')
  await page.waitForFunction(length=>{
    const el=document.activeElement
    return el instanceof HTMLTextAreaElement&&el.selectionStart===length&&el.selectionEnd===length
  },text.length)
  await input.fill(text+'}')
  assert.equal(await page.locator('.text-location').count(),0)
  await run()
  const result=await page.locator(phone?'.result .out':'.result-text').first().textContent()
  assert.equal(JSON.parse(result)[marker],42)
  assert.match(result,/\n {4}"/)
  if(phone)await press('返回')
  else await go('任务')
  assert.equal(await tasks.count(),count+1,'修改输入不应执行原任务')
  assert.equal(await page.evaluate(key=>JSON.stringify(localStorage).includes(key),marker),false)
  await go('首页')
  await search.fill('dev.json')
  await page.locator('[data-tool="dev.json"] '+(phone?'.entry-body':'.tool-link')).click()
  const long='\uFEFF[\n'+'1,\n'.repeat(4120)+'  ]'
  await input.fill(long)
  await page.getByLabel('输入页码',{exact:true}).waitFor()
  await run()
  await press('定位错误')
  await page.waitForFunction(length=>{
    const el=document.activeElement
    return el instanceof HTMLTextAreaElement&&!el.readOnly&&el.selectionStart===length-1&&el.scrollTop>0
  },long.length)
  assert.equal(await input.inputValue(),long)
  await shot('json-location')
  if(phone){
    await press('返回')
    if(await page.getByLabel('清空搜索',{exact:true}).count())await press('清空搜索')
  }
  await go('首页')
  console.log('失败任务可带回原文和参数，仅显式运行后才生成新任务')
}
