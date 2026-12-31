// Windows process and persisted-state assertions, scoped to the isolated test app.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {navigate} from './ui-catalog.mjs'

const run=promisify(execFile)
export async function footprint(app,stage,service){
  const root=Number(app.pid)
  assert.ok(Number.isSafeInteger(root)&&root>0&&app.exitCode===null)
  const script=[
    "$ErrorActionPreference='Stop'",
    '$root='+root,
    '$own=Get-Process -Id $root',
    '$direct=@(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$root AND Name=\'node.exe\'" -Property ProcessId)',
    '$node=@($direct|ForEach-Object {Get-Process -Id $_.ProcessId})',
    '$sum=($node|Measure-Object -Property PrivateMemorySize64 -Sum).Sum',
    // Query descendants of this test app only. Shared system memory is not counted.
    '$parents=@($root)',
    '$web=0L',
    '$total=0',
    'for ($level=0; $level -lt 6 -and $parents.Length -gt 0; $level++){',
    '$scope=($parents | ForEach-Object {"ParentProcessId=$_"}) -join " OR "',
    '$children=@(Get-CimInstance -ClassName Win32_Process -Filter "($scope) AND Name=\'msedgewebview2.exe\'" -Property ProcessId)',
    '$parents=@($children | ForEach-Object {$_.ProcessId})',
    'foreach ($id in $parents){$entry=Get-Process -Id $id -ErrorAction SilentlyContinue; if($entry){$web+=$entry.PrivateMemorySize64; $total++}}',
    '}',
    '[pscustomobject]@{host=$own.PrivateMemorySize64;node=[long]$sum;count=$node.Length;web=$web;views=$total} | ConvertTo-Json -Compress'
  ].join('\n')
  const {stdout}=await run(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:30000})
  const info=JSON.parse(stdout.trim())
  console.log('HostPrivate',stage,JSON.stringify(info),'bytes')
  assert.equal(info.count,Number(service),stage+' service count')
  return info
}

export async function exerciseCold({app,page,rpc,q,data,again}){
  await footprint(app,'json',false)
  const previous=(await rpc('list')).result
  assert.equal(previous.length,again?1:0)
  const initial=(await rpc('boot')).result
  assert.equal(initial.runtime,'')
  assert.match(initial.availableRuntime,/^\d+\.\d+\.\d+$/)
  assert.equal(initial.tasks.length,previous.length)
  if(again){
    await navigate(page,'任务')
    const items=page.locator('.task-row')
    assert.equal(await items.count(),3)
    const past=items.filter({hasText:'数据格式转换'})
    await past.locator('.row-heading').click()
    assert.equal(await past.getByTitle('重新执行').count(),0)
    assert.equal(await past.getByRole('button',{name:'修改输入'}).count(),0)
    await page.getByRole('button',{name:'清除记录'}).click()
    await page.getByRole('dialog',{name:'确认清除记录'}).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await items.count(),3)
    await page.getByRole('button',{name:'清除记录'}).click()
    await page.getByRole('button',{name:'确认清除'}).click()
    await page.getByText('暂无任务',{exact:true}).waitFor()
    assert.equal((await rpc('list')).result.length,0)
    assert.deepEqual(JSON.parse(await readFile(join(data,'history.json'),'utf8')),[])
    assert.equal(await page.evaluate(()=>localStorage.getItem('super-slime.quick.history')),'[]')
    await footprint(app,'clear',false)
  }
  await q.fill('数据格式转换')
  await page.locator('[data-tool="dev.convert"] .tool-link').click()
  await page.getByText('示例',{exact:true}).click()
  await page.getByRole('button',{name:/开始处理/}).click()
  await page.locator('.result-text').waitFor()
  const {result:boot}=await rpc('boot')
  assert.ok(boot.runtime)
  assert.equal(boot.tasks.length,1)
  assert.equal(boot.tasks[0].toolId,'dev.convert')
  assert.equal(boot.tasks[0].status,'done')
  await navigate(page,'任务')
  const items=page.locator('.task-row')
  assert.equal(await items.count(),again?1:2)
  if(!again){
    await items.last().locator('.row-heading').click()
    await items.last().locator('.result-text').waitFor()
    assert.equal(JSON.parse(await items.last().locator('.result-text').innerText()).name,'super-slime')
  }
  await footprint(app,'converted',true)
  if(again){
    await q.fill('JSON')
    await page.locator('[data-tool="dev.json"] .tool-link').click()
    const field=page.getByLabel('输入内容',{exact:true})
    const draft='{"name":"保持这段输入"}'
    await field.fill(draft)
    // Exercise a task under a real minimized window without changing tray settings.
    const {result:id,error}=await rpc('submit',{name:'后台任务',steps:[{id:'dev.convert',options:{}}],
      text:'{"name":"继续运行"}',files:[],folder:''})
    assert.ifError(error)
    await rpc('native.window',{action:'min'})
    await new Promise(r=>setTimeout(r,2800))
    await footprint(app,'minimized',true)
    await rpc('native.window',{action:'max'})
    await rpc('native.window',{action:'max'})
    assert.equal(await field.inputValue(),draft)
    const result=(await rpc('result',{id})).result
    assert.match(result.text,/继续运行/)
    await page.getByRole('button',{name:/开始处理/}).click()
    await page.locator('.result-text').waitFor()
    assert.deepEqual(JSON.parse(await page.locator('.result-text').innerText()),JSON.parse(draft))
    console.log('Minimized, task completed and draft preserved after restore')
  }
  console.log('Cold process, history, and merged task results verified')
}
