import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { after, test } from 'node:test'
import plugins from '../src/plugins/files/index.js'
import { environmentRows } from '../src/plugins/files/system.js'
import type { Options } from '../src/shared/plugin.js'
import { execute } from './harness.js'

const out = await mkdtemp(join(tmpdir(),'super-slime 系统 测试 '))
const onWin = {skip:process.platform !== 'win32'}
async function run(name:string,options:Options={}) {
  const plugin = plugins.find(p=>p.id==='system.'+name)
  if (!plugin) throw new Error('缺少插件 system.'+name)
  return execute(plugin,{dir:out,options})
}
after(async()=>{
  if (dirname(out)===tmpdir() && basename(out).startsWith('super-slime 系统 测试 ')) {
    await rm(out,{recursive:true,force:true,maxRetries:5})
  }
})

test('系统 · 环境值按键名和数据格式双重限制',async()=>{
  const fake = {OS:'Windows_NT', SYSTEMDRIVE:'C:', NUMBER_OF_PROCESSORS:'42', PRIVATE_TOKEN:'test-only-value',
    custom:'sensitive', Path:'D:\\example', PROCESSOR_ARCHITECTURE:'untrusted',other:'ordinary'}
  const rows = environmentRows(fake)
  assert.equal(rows.length,8)
  assert.equal(rows.filter(r=>r[2]==='已隐藏').length,5)
  assert.equal(environmentRows(fake,'systemdrive')[0][1],'C:')
  assert.doesNotMatch(JSON.stringify(rows),/test-only-value|sensitive|example|untrusted|ordinary/)
  const current = await run('env',{filter:'path'})
  assert.ok(current.table?.rows.length)
  assert.ok(current.table?.rows.every(r=>r[2]==='已隐藏'))
})
test('系统 · 硬件、显卡、内存与磁盘只读查询',onWin,async()=>{
  const hw = await run('info')
  assert.ok(hw.table?.rows.some(r=>r[0]==='处理器 1' && r[1]))
  assert.ok(hw.table?.rows.some(r=>r[0]==='系统可用内存'))
  assert.doesNotMatch(hw.summary!,/CIM 不可用/)
  assert.ok(hw.table?.rows.some(r=>r[0]==='图形设备 1' && r[1]))
  const disks = await run('disks')
  assert.ok(disks.table?.rows.length)
  assert.ok(disks.table?.rows.every(r=>/^[A-Z]:$/.test(String(r[0])) && String(r[6]).endsWith('%')))
})
test('系统 · 导出 JSON 可解析且不含身份字段',onWin,async()=>{
  const result = await run('export')
  const text = await readFile(result.files![0],'utf8')
  const report = JSON.parse(text)
  assert.equal(report.schema,'super-slime/system/1')
  assert.ok(report.os.Version && report.cpu.length && report.totalMemoryBytes>0)
  assert.ok(report.volumes.some((volume:{FreeSpace:number})=>volume.FreeSpace>0))
  assert.doesNotMatch(text,/"(?:UserName|HostName|IPAddress|SerialNumber|MachineName|PSComputerName|Path|Environment)"\s*:/i)
})
test('系统 · 软件登记与自启动项目不包含命令行字段',onWin,async()=>{
  const apps = await run('software')
  assert.ok(apps.table?.rows.length)
  assert.ok(apps.table?.rows.every(r=>r.length===4 && r[0] && ['当前用户','本机'].includes(String(r[3]))))
  const startup = await run('startup')
  assert.deepEqual(startup.table?.columns,['名称','来源','范围'])
  assert.ok(startup.table?.rows.every(r=>r.length===3 && /^(启动文件夹|Run(Once)?( \(32\))?)$/.test(String(r[1]))))
})

test('系统 · 窗口变更需要显式目标和确认',onWin,async()=>{
  await assert.rejects(run('windows',{mode:'minimize',target:'0-0'}),/确认/)
  await assert.rejects(run('windows',{mode:'left',target:'invalid',confirm:true}),/编号/)
  await assert.rejects(run('windows',{mode:'right',target:'0-0',confirm:true}),/未找到对应可见窗口/)
})

// The fixture forbids activation and is transparent. Only adjust our exact PID/handle pair.
test('系统 · 仅查询并调整测试自己创建的窗口',onWin,async()=>{
  const fixture = String.raw`
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System.Windows.Forms;
public class TestWindow : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000; return cp; }
  }
}
'@
$form = New-Object TestWindow
$form.Text = 'super-slime-QA-caption-must-stay-private'
$form.Opacity = 0.0
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Left = -15000
$form.Top = -15000
$form.Add_Shown({
  [Console]::WriteLine($PID.ToString() + '-' + $form.Handle.ToInt64().ToString('X'))
  [Console]::Out.Flush()
})
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 120000
$timer.Add_Tick({ $form.Close() })
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
`
  const ps = join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const proc = spawn(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',fixture],
    { windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'] })
  const exit = once(proc,'close')
  try {
    const target = await new Promise<string>((resolve,reject)=>{
      let tid:string|undefined
      const timer = setTimeout(()=>reject(new Error('测试窗口启动超时')),30000)
      proc.once('close',()=>{ clearTimeout(timer); if (!tid) reject(new Error('测试窗口意外退出')) })
      let data = ''
      proc.stdout.on('data',(bytes:Buffer)=>{
        data += bytes.toString()
        const match = data.match(/^(\d+-[A-F0-9]+)\r?\n/m)
        if (match) { clearTimeout(timer); tid = match[1]; resolve(tid) }
      })
    })
    assert.match(target,new RegExp('^'+proc.pid+'-[0-9A-F]+$'))
    const list = await run('windows')
    assert.doesNotMatch(JSON.stringify(list),/caption-must-stay-private/)
    assert.ok(list.table?.rows.some(r=>r[0]===target),'测试进程的窗口应出现在编号列表')
    const change=async(mode:string,state='普通')=>{
      assert.equal(proc.exitCode,null)
      const changed=await run('windows',{mode,target,confirm:true})
      assert.equal(changed.table?.rows.length,1)
      const row=changed.table!.rows[0]
      assert.equal(row[0],target)
      assert.equal(row[2],state,mode)
      return String(row[3])
    }
    const rect=(v:string)=>{
      const m=v.match(/^(\d+) x (\d+) @ (-?\d+), (-?\d+)$/)
      assert.ok(m,v)
      const [width,height,x,y]=m.slice(1).map(Number)
      return {width,height,x,y}
    }
    const left=rect(await change('left'))
    const right=rect(await change('right'))
    assert.equal(right.height,left.height)
    assert.equal(right.width,left.width)
    assert.equal(right.y,left.y)
    assert.ok(Math.abs(right.x-left.x-left.width)<=2)
    const centered=rect(await change('center'))
    assert.ok(Math.abs((right.x+left.x)/2-centered.x)<=2)
    await change('maximize','最大化')
    await change('restore')
    await change('minimize','最小化')
  } finally {
    if (proc.exitCode===null) proc.kill()
    await exit
  }
})
