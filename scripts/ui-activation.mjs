import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {writeFile,readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {join,dirname} from 'node:path'

const start=promisify(execFile)
export async function exerciseActivation({page,shot,exe,env,data,rpc}){
  // Secondary invocations should terminate before WebView2/service startup and
  // must not discard the editor state or start any tasks in the running window.
  const launch=(...args)=>start(exe,args,{env,cwd:dirname(exe),timeout:10000,windowsHide:true})
  const editor=page.getByLabel('输入内容',{exact:true})
  if(!await editor.count()){
    await page.getByLabel('全局搜索').fill('JSON 格式化')
    await page.locator('[data-tool="dev.json"] .tool-link').click()
    await editor.fill('{"title":"保留未提交的内容"}')
  }
  const text=await editor.inputValue()
  const files=['右键 甲.txt','右键 乙.txt','右键 丙.txt'].map(s=>join(data,s))
  for(const file of files)await writeFile(file,'slime-test',{flag:'wx'})
  const before=(await rpc('list')).result.length
  await launch()
  assert.equal(await editor.inputValue(),text)
  await launch(files[0],files[1],files[0])
  const inbox=page.locator('.incoming')
  await inbox.waitFor()
  assert.match(await inbox.innerText(),/打开了 2 项/)
  await page.getByTitle('忽略此次打开').click()
  assert.equal(await editor.inputValue(),text)
  await Promise.all(files.map(file=>launch(file)))
  await page.waitForFunction(()=>document.querySelector('.incoming')?.innerText.includes('3 项'))
  assert.equal(await editor.inputValue(),text)
  await shot('received')
  await inbox.getByRole('button',{name:'查看',exact:true}).click()
  await page.locator('.file-bar').waitFor()
  const listed=(await page.locator('.file-bar strong').getAttribute('title')).split('\n')
  assert.equal(listed.length,3)
  for(const f of ['甲','乙','丙'])assert.ok(listed.includes('右键 '+f+'.txt'))
  await page.getByTitle('清除文件').click()
  await page.locator('.landing .hero').waitFor()
  await launch(files[0])
  await page.locator('.file-bar').waitFor()
  assert.equal(await page.locator('.file-bar strong').innerText(),'右键 甲.txt')
  assert.equal((await rpc('list')).result.length,before)
  for(const f of files)assert.equal(await readFile(f,'utf8'),'slime-test')
  const filter=page.getByLabel('全局搜索')
  await filter.fill('公式')
  await page.getByText('没有匹配的工具',{exact:true}).waitFor()
  await page.getByRole('button',{name:'搜索全部工具',exact:true}).click()
  await page.locator('[data-tool="science.latex"]').waitFor()
  assert.equal(await page.locator('.file-bar').count(),0)
  const positions=()=>page.evaluate(()=>['.landing .hero','.topbar .search','.matches'].map(s=>Math.round(document.querySelector(s).getBoundingClientRect().top)))
  await page.waitForTimeout(250)
  const clean=await positions()
  await launch(files[1])
  await inbox.waitFor()
  await page.waitForTimeout(250)
  assert.deepEqual(await positions(),clean,'外部文件通知不能移动首页搜索与标志')
  await shot('received-query')
  await page.getByTitle('忽略此次打开').click()
  await filter.fill('')
  await page.locator('.landing .hero').waitFor()
  console.log('共享窗口、资源管理器并发启动、文件去重、保留编辑内容、空闲时自动推荐均通过')
}
