import type { MobileTool } from '../plugin.js'
import { hasNative, monitorSnapshot } from './device/snapshot.js'

export const intervalMs = 5000
export const maxReadings = 120
type Counters = ReturnType<typeof monitorSnapshot>
export interface Reading extends Counters {
  time: number
  clock: number
  elapsed: number | null
  used: number | null
  memoryPercent: number | null
  cpuPercent: number | null
  memoryDelta: number | null
  spaceDelta: number | null
}
const percent = (value: number, total: number) => Math.round(value / total * 10000) / 100
const delta = (now: number | null, before: number | null | undefined) =>
  now === null || before == null ? null : now - before

export function foreground() {
  return typeof document !== 'undefined' && document.visibilityState === 'visible' && document.hasFocus()
}

export function sample(previous?: Reading): Reading {
  if (!foreground() || !hasNative()) throw Error('请在 Android 安装版的前台页面查看资源')
  const counters = monitorSnapshot()
  const clock = performance.now()
  // Wall time is only for display. Never compare cumulative host CPU counters
  // across a pause, a suspended renderer or a counter reset.
  const gap = previous && clock - previous.clock
  const elapsed = gap && gap > 0 && gap <= intervalMs * 3 ? gap : null
  const before = elapsed !== null ? previous : undefined
  const cpu = delta(counters.cpuMillis, before?.cpuMillis)
  const used = delta(counters.total, counters.memory)
  return {
    ...counters, clock, time: Date.now(), elapsed, used,
    memoryPercent: used !== null && counters.total ? percent(used, counters.total) : null,
    cpuPercent: elapsed !== null && cpu !== null && cpu >= 0 ? percent(cpu, elapsed) : null,
    memoryDelta: delta(counters.memory, before?.memory),
    spaceDelta: delta(counters.space, before?.space),
  }
}

export function monitorTable(rows: Reading[]) {
  return {
    columns: [
      '采样时间（UTC）', '间隔（毫秒）', '整机总内存（字节）', '可用物理内存（字节）', '可用内存变化（字节）',
      '整机已用内存估计（字节）', '整机内存占用率（%）', '内存偏低', '数据卷总量（字节）',
      '应用可用空间（字节）', '应用可用空间变化（字节）', '宿主进程 CPU（单核 %）',
    ],
    rows: rows.map(r => [
      new Date(r.time).toISOString(), r.elapsed === null ? null : Math.round(r.elapsed),
      r.total, r.memory, r.memoryDelta, r.used, r.memoryPercent,
      r.lowMemory === null ? null : r.lowMemory ? '是' : '否', r.capacity, r.space, r.spaceDelta, r.cpuPercent,
    ]),
  }
}

// Node only inspects the manifest. A plain browser never registers this page.
const tools: MobileTool[] = typeof window === 'undefined' || hasNative() ? [{
  id: 'system.monitor', name: '系统资源监控', category: 'system', icon: 'Activity',
  input: 'none', output: 'table', view: 'monitor',
  description: '查看可用内存、数据卷空间与宿主进程 CPU 变化',
  keywords: ['监视器', '性能', '资源占用', '磁盘', '内存', 'CPU', 'memory', 'RAM', 'monitor'],
  run(ctx) {
    ctx.progress(0, '读取系统资源')
    ctx.signal.throwIfAborted()
    const row = sample()
    ctx.progress(1, '读取完成')
    ctx.signal.throwIfAborted()
    return { summary: '当前系统读数', table: monitorTable([row]) }
  },
}] : []

export default tools
