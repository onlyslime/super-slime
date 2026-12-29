import { arch, cpus, freemem, release, totalmem, uptime } from 'node:os'
import type { Context, Plugin } from '../../shared/plugin.js'
import { save, size, table } from './common.js'
import type { Row } from './common.js'
import { queryWindows } from './win-command.js'
import { windows } from './windows.js'

interface Device {
  os:{Caption:string;Version:string;OSArchitecture:string}
  cpu:{Name:string;NumberOfCores:number;NumberOfLogicalProcessors:number}[]
  gpu:{Name:string;DriverVersion:string;VideoProcessor:string}[]
  memory:{Capacity:number;Speed:number}[]
}

const deviceScript = String.raw`
$os = Get-CimInstance Win32_OperatingSystem -Property Caption,Version,OSArchitecture
$cpu = @(Get-CimInstance Win32_Processor -Property Name,NumberOfCores,NumberOfLogicalProcessors |
  Select-Object Name,NumberOfCores,NumberOfLogicalProcessors)
$gpu = @(Get-CimInstance Win32_VideoController -Property Name,VideoProcessor,DriverVersion -ErrorAction SilentlyContinue |
  Select-Object Name,DriverVersion,VideoProcessor)
$ram = @(Get-CimInstance Win32_PhysicalMemory -Property Capacity,Speed -ErrorAction SilentlyContinue |
  Select-Object Capacity,Speed)
$result = [ordered]@{
  os = ($os | Select-Object Caption,Version,OSArchitecture)
  cpu = $cpu
  gpu = $gpu
  memory = $ram
}
`

interface Disk {DeviceID:string;DriveType:number;FileSystem:string;Size:number;FreeSpace:number}
const diskScript = String.raw`
$result = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=2 OR DriveType=3" -Property DeviceID,DriveType,FileSystem,Size,FreeSpace |
  Where-Object { $_.Size -gt 0 } |
  Select-Object DeviceID,DriveType,FileSystem,Size,FreeSpace)
`

async function devices(ctx:Context) {
  let hardware:Device
  let partial = false
  try {
    hardware = await queryWindows<Device>(ctx,deviceScript)
  } catch {
    ctx.signal.throwIfAborted()
    const cores = cpus()
    partial = true
    hardware = {
      os:{Caption:process.platform==='win32'?'Windows':process.platform,Version:release(),OSArchitecture:arch()},
      cpu:[{Name:cores[0]?.model??'未知', NumberOfLogicalProcessors:cores.length,NumberOfCores:0}], gpu:[],memory:[]
    }
  }
  return { ...hardware, totalMemoryBytes:totalmem(), availableMemoryBytes:freemem(),
    uptimeSeconds:Math.round(uptime()), partial }
}
const machine:Plugin = {
  id:'system.info',name:'硬件与系统信息',category:'system',input:'none',output:'table',icon:'Cpu',
  keywords:['cpu','gpu','内存','硬件','显卡','电脑配置','Windows','主机'],
  description:'查看操作系统、处理器、图形设备、驱动和内存概况。',
  async run(ctx) {
    ctx.progress(.1,'正在读取本机硬件')
    const d = await devices(ctx)
    const rows:Row[] = [
      ['操作系统',d.os.Caption,d.os.Version + ' · ' + d.os.OSArchitecture],
      ...d.cpu.map((c,i)=>['处理器 ' + (i+1),c.Name.trim(),
        (c.NumberOfCores ? c.NumberOfCores+' 核 · ' : '') + c.NumberOfLogicalProcessors+' 个逻辑处理器']),
      ...d.gpu.map((g,i)=>['图形设备 ' + (i+1),g.Name,'驱动 ' + (g.DriverVersion||'未知')]),
      ['系统可用内存',size(d.availableMemoryBytes),'共 ' + size(d.totalMemoryBytes)],
      ...d.memory.map((m,i)=>['物理内存 ' + (i+1),size(m.Capacity),m.Speed ? m.Speed+' MHz':'频率未知']),
      ['系统运行时间',Math.floor(d.uptimeSeconds/3600)+' 小时 '+Math.floor(d.uptimeSeconds%3600/60)+' 分钟','自本次启动以来']
    ]
    if (!d.gpu.length) rows.push(['图形设备','未能读取','请检查 Windows CIM 服务'])
    return table(['项目','名称或数值','详情'],rows,d.partial?'CIM 不可用，已显示基础信息':'本机快照 · ' + d.gpu.length + ' 个图形设备')
  }
}

const disks:Plugin = {
  id:'system.disks',name:'磁盘空间',category:'system',input:'none',output:'table',icon:'HardDrive',
  keywords:['disk','drive','驱动器','磁盘状态','盘符','容量'],
  description:'查看本机固定和可移动磁盘的可用空间及使用率。',
  hint:'仅显示已挂载且可读取容量的本地卷，不访问网络驱动器。',
  async run(ctx) {
    ctx.progress(.15,'正在读取本地卷')
    const list = await queryWindows<Disk[]>(ctx,diskScript)
    return table(['盘符','类型','文件系统','总容量','已用','可用','使用率'],list.map(v=>[
      v.DeviceID,v.DriveType===2?'可移动':'本地',v.FileSystem||'未知',size(v.Size),size(v.Size-v.FreeSpace),
      size(v.FreeSpace),(100*(1-v.FreeSpace/v.Size)).toFixed(1)+'%'
    ]),list.length+' 个本地卷 · 共可用 '+size(list.reduce((n,d)=>n+d.FreeSpace,0)))
  }
}

const exportInfo:Plugin = {
  id:'system.export',name:'导出系统配置',category:'system',input:'none',output:'files',icon:'FileOutput',produces:['json'],
  keywords:['system','config','硬件报告','设备信息','json'],
  description:'将硬件概况、驱动与本地卷容量保存为 JSON 报告。',
  hint:'不记录用户名、计算机名、IP 地址、序列号、进程或环境变量。',
  async run(ctx) {
    ctx.progress(.1,'正在读取系统配置')
    const info = await devices(ctx)
    ctx.progress(.6,'正在读取磁盘容量')
    const volumes = await queryWindows<Disk[]>(ctx,diskScript)
    const data = {schema:'super-slime/system/1',generatedAt:new Date().toISOString(), ...info, volumes}
    return {files:[await save(ctx,ctx.output('系统配置.json'),JSON.stringify(data,null,2)+'\n')],
      summary:info.partial?'已导出基础硬件配置与卷容量，CIM 硬件详情缺失':'已导出系统配置 · ' + volumes.length + ' 个本地卷'}
  }
}

interface Software { Name:string; Publisher:string; Version:string; Scope:string }
const softwareScript = String.raw`
$paths = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKCU:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
$result = @(foreach ($path in $paths) {
  if (-not (Test-Path -LiteralPath $path)) { continue }
  $scope = if ($path.StartsWith('HKCU')) { 'user' } else { 'machine' }
  foreach ($key in (Get-ChildItem -LiteralPath $path -ErrorAction SilentlyContinue)) {
    try {
      $name = [string]$key.GetValue('DisplayName')
      if ($name -and $key.GetValue('SystemComponent') -ne 1) {
        [PSCustomObject]@{
          Name = $name
          Version = [string]$key.GetValue('DisplayVersion')
          Publisher = [string]$key.GetValue('Publisher')
          Scope = $scope
        }
      }
    } catch { continue }
  }
})
`
const software:Plugin = {
  id:'system.software',name:'已安装软件清单',category:'system',input:'none',output:'table',icon:'PackageOpen',
  description:'查阅 Windows 卸载清单中登记的软件版本和发布者。',
  keywords:['installed','程序列表','应用清单','软件版本'],
  fields:[{type:'text',key:'filter',label:'按名称或发布者筛选（可选）'}],
  hint:'仅查询注册表，排除标记为系统组件的条目。便携程序和未登记的商店应用可能缺失。',
  async run(ctx) {
    ctx.progress(.15,'正在读取应用登记信息')
    const list = await queryWindows<Software[]>(ctx,softwareScript)
    const query = String(ctx.options.filter ?? '').trim().toLowerCase()
    const rows = list.filter(s=>!query || (s.Name+' '+s.Publisher).toLowerCase().includes(query))
      .sort((a,b)=>a.Name.localeCompare(b.Name,'zh-CN')).map(s=>[s.Name,s.Version||'—',s.Publisher||'—',s.Scope==='machine'?'本机':'当前用户'])
    return table(['名称','版本','发布者','范围'],rows,'共 ' + list.length + ' 条登记 · 匹配 ' + rows.length + ' 条')
  }
}

interface Startup { Name:string; Location:string; Scope:string }
const startupScript = String.raw`
$result = @(
  foreach ($hive in 'HKLM:','HKCU:') {
    $scope = if ($hive -eq 'HKCU:') { 'user' } else { 'machine' }
    foreach ($base in '\SOFTWARE\Microsoft\Windows\CurrentVersion\', '\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\') {
      foreach ($kind in 'Run','RunOnce') {
        $path = $hive + $base + $kind
        if (-not (Test-Path -LiteralPath $path)) { continue }
        $key = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
        if ($key) {
          foreach ($name in $key.GetValueNames()) {
            if ($name) {
              $loc = if ($base.Contains('WOW6432Node')) { $kind + ' (32)' } else { $kind }
              [PSCustomObject]@{Name=$name;Location=$loc;Scope=$scope}
            }
          }
        }
      }
    }
  }
  foreach ($kind in 'Startup','CommonStartup') {
    $dir = [Environment]::GetFolderPath($kind)
    if (-not $dir -or $dir.StartsWith('\\') -or -not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
    $scope = if ($kind -eq 'Startup') { 'user' } else { 'machine' }
    foreach ($item in (Get-ChildItem -LiteralPath $dir -File -ErrorAction SilentlyContinue)) {
      if ($item.Name -ne 'desktop.ini') {
        [PSCustomObject]@{Name=$item.Name;Location='folder';Scope=$scope}
      }
    }
  }
)
`
const startup:Plugin = {
  id:'system.startup',name:'自启动项目',category:'system',input:'none',output:'table',icon:'Power',
  description:'查看 Run、RunOnce 和本地启动文件夹中的登记项目。',
  keywords:['autorun','startup','开机启动','开机自启','启动项'],
  hint:'只显示名称与来源，不读取命令参数。登记不代表当前一定启用。不含计划任务和服务。',
  async run(ctx) {
    ctx.progress(.15,'正在检查启动项名称')
    const list = await queryWindows<Startup[]>(ctx,startupScript)
    return table(['名称','来源','范围'],list.map(v=>[v.Name,v.Location==='folder'?'启动文件夹':v.Location,
      v.Scope==='machine'?'本机':'当前用户']),list.length+' 个已登记项目 · 只读')
  }
}

// Never return arbitrary values to the renderer. Only low-risk OS enumerations
// and numeric metadata are displayed, with a value check as well as a key check.
export function environmentRows(env:NodeJS.ProcessEnv,filter='') {
  const permitted:Record<string,RegExp> = Object.assign(Object.create(null),{
    OS:/^Windows_NT$/i, PROCESSOR_ARCHITECTURE:/^(?:AMD64|ARM64|x86|IA64)$/i,
    PROCESSOR_ARCHITEW6432:/^(?:AMD64|ARM64|x86)$/i, NUMBER_OF_PROCESSORS:/^\d{1,5}$/,
    PROCESSOR_LEVEL:/^\d{1,3}$/, PROCESSOR_REVISION:/^[a-f0-9]{4}$/i, SYSTEMDRIVE:/^[A-Z]:$/i
  })
  return Object.keys(env).filter(k=>k.toLowerCase().includes(filter.toLowerCase())).sort().map(k=>{
    const pattern = permitted[k.toUpperCase()]
    const value = pattern ? (env[k]??'') : ''
    const safe = pattern?.test(value)
    return [k,safe ? value : '••••••',safe ? '基础系统值' : '已隐藏']
  })
}
const env:Plugin = {
  id:'system.env',name:'环境变量查看',category:'system',input:'none',output:'table',icon:'ListFilter',
  description:'按名称搜索当前进程环境变量，自动隐藏敏感值和路径。',
  keywords:['env','environment','path','系统变量','环境变量'],
  fields:[{key:'filter',type:'text',label:'筛选变量名（可选）',placeholder:'例如 PATH'}],
  hint:'仅允许展示通过格式校验的基础系统值。用户目录、命令路径和自定义变量的值始终隐藏。',
  run(ctx) {
    const rows = environmentRows(process.env,String(ctx.options.filter??'').trim())
    const hidden = rows.filter(r=>r[2]==='已隐藏').length
    return table(['变量名','值','显示规则'],rows,rows.length+' 个变量 · '+hidden+' 个值已隐藏')
  }
}

export default [machine,disks,exportInfo,software,startup,env,windows]
