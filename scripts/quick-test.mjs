import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {navigate} from './ui-catalog.mjs'

export async function exerciseQuick({page,q,rpc,boot,data,shot}){
  const tools=boot.tools.filter(t=>t.quick)
  const expectations={
    'dev.json':/super-slime/,'dev.regex':/SB-1206/,'dev.timestamp':/2024|2023/,
    'dev.base64':/5L2g5aW9/,'dev.url':/%E5/,'dev.unicode':/\\u/,'dev.color':/#11966b/i,
    'dev.uuid':/[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-/,'dev.radix':/FFFF/,'dev.lines':/报告 2/,
    'document.markdown':/我的笔记/,'document.diff':/增加|删除/,'document.count':/汉字/,
    'other.draw':/青松|白露|明月|金桂|溪水|烟雨/,'other.dates':/周一至周五/
  }
  assert.deepEqual(tools.map(t=>t.id).sort(),Object.keys(expectations).sort())
  for(const tool of tools){
    await q.fill(tool.name)
    await page.locator('[data-tool="'+tool.id+'"] .tool-link').click()
    if(tool.sample)await page.getByText('示例',{exact:true}).click()
    await page.locator('.work-input button.primary').click({timeout:4000})
    const state=page.locator('.work-result .result-body, .work-result .outcome.error, .alert')
    await state.first().waitFor({timeout:12000})
    if(tool.id==='document.markdown')await page.locator('.work-result .panel-title').getByRole('button',{name:'任务',exact:true}).waitFor()
    const body=await state.first().innerText()
    assert.match(body,expectations[tool.id],tool.name+' '+body.slice(0,200))
    assert.equal((await rpc('boot')).result.runtime,'')
    if(tool.id==='dev.json')await shot('json-offline')
  }
  assert.ok(!existsSync(join(data,'runtime')))
  assert.equal((await rpc('readText',{path:join(data,'验证 文本.txt')})).result,'slime')
  const contents='本地 导出内容\\nWindows'
  const outputs=await Promise.all([1,2].map(()=>rpc('exportText',{text:contents,ext:'md'})))
  assert.notEqual(outputs[0].result,outputs[1].result)
  for(const item of outputs)assert.equal(await readFile(item.result,'utf8'),contents)
  const log=await page.evaluate(()=>localStorage.getItem('super-slime.quick.history'))
  assert.equal(JSON.parse(log).length,tools.length)
  assert.ok(!log.includes('SB-1206')&&!log.includes('11966b')&&!log.includes('报告 2'))
  await navigate(page,'任务')
  const items=page.locator('.task-row')
  await items.first().waitFor()
  assert.equal(await items.count(),tools.length)
  await items.first().getByTitle('重新执行').click()
  await page.waitForFunction(n=>document.querySelectorAll('.task-row').length===n,tools.length+1)
  await items.first().locator('.row-heading[aria-expanded="true"]').waitFor()
  await items.first().getByText('周一至周五',{exact:true}).waitFor()
  await shot('local-tasks')
  assert.ok(!existsSync(join(data,'runtime')))
  console.log('无 Node，'+tools.length+' 个工具和历史脱敏、重试、读取及另存副本通过')
}
