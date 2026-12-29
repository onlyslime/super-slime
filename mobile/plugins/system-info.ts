import type { MobileContext, MobileTool } from '../plugin.js'
import { hasNative, hasStorage, snapshot, type Scope } from './device/snapshot.js'
import { turn } from './files/shared.js'

const missing = '无法获取'
function bytes(n: number | null) {
  if (n === null) return missing
  if (!n) return '0 B'
  const i = Math.min(5, Math.floor(Math.log(n) / Math.log(1024)))
  const value = i === 0 ? String(n) : (n / 1024 ** i).toFixed(2)
  return value + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'][i]
}
const yes = (v: boolean | null, positive: string, negative: string) => v === null ? missing : v ? positive : negative

function display(data: Awaited<ReturnType<typeof snapshot>>) {
  const rows: string[][] = []
  const add = (label: string, value: string, note: string) => rows.push([label, value, note])
  if (data.source === 'android') {
    const { info: i, volume: v } = data
    if (i) {
      add('Android 版本', i.androidVersion ?? missing, i.apiLevel ? 'API ' + i.apiLevel : 'API 级别未知')
      add('逻辑处理器', String(i.logicalProcessors ?? missing), '应用当前可用数量')
      add('系统内存', bytes(i.totalMemoryBytes), '内核可用的总量')
      add('当前可用内存', bytes(i.availableMemoryBytes), '系统估计，包含可回收部分')
      add('内存状态', yes(i.lowMemory, '内存偏低', '正常'), 'Android 系统报告')
    }
    if (v) {
      add('卷总容量', bytes(v.totalBytes), '应用数据目录所在文件系统')
      add('应用可用空间', bytes(v.availableBytes), '普通应用可用，不含系统预留')
      add('空闲空间', bytes(v.freeBytes), '含系统预留空间')
      add('已用空间', bytes(v.totalBytes !== null && v.freeBytes !== null ? v.totalBytes - v.freeBytes : null), '整个数据卷的已用量')
    }
  } else {
    const { info: i, origin: o } = data
    if (i) {
      add('逻辑处理器', String(i.logicalProcessors ?? missing), '浏览器报告的可用数，可能受限')
      add('设备内存估计', i.approximateMemoryGiB ? i.approximateMemoryGiB + ' GiB' : missing, '浏览器提供的粗略总量')
      add('当前可用内存', missing, '浏览器无法读取系统内存状态')
      add('系统版本', missing, '仅安装版可读取 Android 版本')
    }
    if (o) {
      add('站点配额', bytes(o.quotaBytes), '浏览器估计的当前来源上限')
      add('站点已用', bytes(o.usageBytes), '可能包含同一来源的其他数据')
      add('存储策略', yes(o.persistent, '持久保留', '可被清理'), '由浏览器决定')
      add('设备磁盘容量', missing, '仅安装版可读取应用数据卷')
    }
  }
  return { columns: ['项目', '读数', '说明'], rows }
}

async function read(ctx: MobileContext, scope: Scope) {
  ctx.progress(0, '准备读取本次概况')
  await turn(ctx.signal)
  const result = await snapshot(scope, ctx.signal)
  ctx.signal.throwIfAborted()
  const table = display(result)
  const summary = result.source === 'android' ? 'Android 本机快照' : '浏览器可见信息 · 仅限当前环境'
  ctx.progress(1, '读取完成')
  ctx.signal.throwIfAborted()
  if (scope !== 'both') return { summary, table }
  const report = { schema: 'super-slime/mobile-system/1', generatedAt: new Date().toISOString(), ...result }
  const blob = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json;charset=utf-8' })
  return { summary: summary + ' · 已生成 JSON，核对后可另存', table, outputs: [{ name: '系统概况.json', blob }] }
}

// The build-time registry is scanned under Node. Probe only method presence at
// registration, with no reads of hardware or storage until an explicit run.
const native = typeof window === 'undefined' || hasNative()
const tools: MobileTool[] = [{
  id: 'system.info', category: 'system', icon: 'Cpu', name: '系统与内存概况', input: 'none', output: 'table',
  description: native ? '查看 Android 版本、应用可用逻辑处理器和系统内存' : '查看浏览器报告的逻辑处理器数量与设备内存估计',
  keywords: ['系统信息', '硬件', '处理器', 'Android', 'cpu', 'ram', 'memory'],
  hint: '点击执行时读取一次。可用处理器数量可能随系统调度变化。无法取得的项目会明确标注。',
  run: ctx => read(ctx, 'info'),
}]
if (native || hasStorage()) tools.push({
  id: 'system.disks', category: 'system', icon: 'HardDrive', name: '存储空间', input: 'none', output: 'table',
  description: native ? '查看应用数据所在卷的总容量和可用空间' : '查看浏览器对当前站点的存储配额和已用空间估计',
  keywords: ['磁盘空间', '应用存储', '容量', 'disk', 'quota'],
  hint: native ? '只查询应用数据目录所在的卷。不会列出文件、扫描其他卷或请求存储权限。' : '站点配额会受到浏览器策略和隐私保护影响，无法用它推算设备剩余空间。',
  run: ctx => read(ctx, 'disks'),
})
tools.push({
  id: 'system.export', category: 'system', icon: 'FileOutput', name: '导出系统概况', input: 'none', output: 'files',
  description: native ? '将 Android 概况及应用数据卷读数导出为 JSON' : '将浏览器可用处理器、内存估计和站点存储信息导出为 JSON',
  keywords: ['系统配置', '系统报告', '配置导出', 'JSON', 'export'], produces: ['json'],
  hint: '仅生成本次快照，缺失值记为 null。不会读取设备标识、用户账号、文件列表或后台进程。请核对后再保存。',
  run: ctx => read(ctx, 'both'),
})
export default tools
