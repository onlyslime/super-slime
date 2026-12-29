import { useEffect, useState } from 'react'
import { Cpu, Download, HardDrive, MemoryStick, Pause, Play } from 'lucide-react'
import { Back, StarButton } from './catalog.js'
import { message, save, tabulate } from './io.js'
import { foreground, intervalMs, maxReadings, monitorTable, sample, type Reading } from './plugins/system-monitor.js'
import './monitor.css'

const points = 24
const clock = (t: number) => new Date(t).toTimeString().slice(0, 8)
const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
function bytes(n: number) {
  if (!n) return '0 B'
  const i = Math.min(units.length - 1, Math.floor(Math.log2(n) / 10))
  return (n / 1024 ** i).toFixed(i ? 2 : 0) + ' ' + units[i]
}
function change(delta: number | null) {
  return delta === null ? '' : delta === 0 ? '较上次不变' : '较上次 ' + (delta > 0 ? '+' : '−') + bytes(Math.abs(delta))
}

function Trend({ history, metric }: { history: Reading[]; metric: 'memory' | 'space' | 'cpuPercent' }) {
  const rows = history.slice(-points)
  const values = rows.map(r => r[metric]).filter((v): v is number => v !== null)
  if (values.length < 2) return null
  const min = Math.min(...values), max = Math.max(...values)
  const text = (v: number) => metric === 'cpuPercent' ? v + '%' : bytes(v)
  const label = min === max ? '保持 ' + text(min) : '最低 ' + text(min) + '，最高 ' + text(max)
  let path = ''
  rows.forEach((r, i) => {
    const value = r[metric]
    if (value === null) return
    const connected = i > 0 && r.elapsed !== null && rows[i - 1][metric] !== null
    const x = 2 + 96 * i / (rows.length - 1)
    const y = max === min ? 18 : 32 - 28 * (value - min) / (max - min)
    path += (connected ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
  })
  if (!path.includes('L')) return null
  return <svg className="monitor-spark" viewBox="0 0 100 36" preserveAspectRatio="none" role="img" aria-label={'最近 ' + rows.length + ' 次采样，' + label}>
    <path d="M2 34H98" stroke="var(--line)" vectorEffect="non-scaling-stroke"/>
    <path d={path} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" fill="none"/>
  </svg>
}

function Capacity({ history, memory }: { history: Reading[]; memory: boolean }) {
  const r = history.at(-1)!
  const Icon = memory ? MemoryStick : HardDrive
  const value = memory ? r.memory : r.space
  const total = memory ? r.total : r.capacity
  const used = memory ? r.used : total !== null && r.free !== null ? total - r.free : null
  const rate = total && used !== null ? 100 * used / total : null
  const title = memory ? '整机内存' : '应用所在卷'
  return <section className="panel monitor-card">
    <div className="line"><Icon size={17}/><h3>{title}</h3><span className="space"/>
      {memory && r.lowMemory && <b className="error">内存偏低</b>}
      {rate !== null && <small>已用 {rate.toFixed(1)}%</small>}
    </div>
    {value === null || rate === null || !total || used === null ? <p className="hint">当前读数不可用</p> : <>
      <div className="monitor-reading">
        <div><strong>{bytes(value)}</strong> <small>可用</small><small>{change(memory ? r.memoryDelta : r.spaceDelta)}</small></div>
        <Trend history={history} metric={memory ? 'memory' : 'space'}/>
      </div>
      <progress aria-label={title + '占用率'} value={rate} max={100}/>
      <div className="monitor-totals"><small>已用 {bytes(used)}</small><small>总计 {bytes(total)}</small></div>
    </>}
  </section>
}

interface Props {
  title: string
  favorite: boolean
  toggle: () => void
  back: () => void
  notify: (s: string) => void
}

export default function Monitor({ title, favorite, toggle, back, notify }: Props) {
  const [history, setHistory] = useState<Reading[]>([])
  const [paused, pause] = useState('')
  const [failure, fail] = useState('')
  const [saving, pending] = useState(false)
  const row = history.at(-1)

  useEffect(() => {
    if (paused) return
    let timer = 0, stopped = false, last: Reading | undefined
    const stop = () => { stopped = true; clearTimeout(timer) }
    const interrupt = () => { stop(); pause('离开前台，已暂停') }
    const visibility = () => { if (document.hidden) interrupt() }
    const tick = () => {
      if (stopped) return
      if (!foreground()) return interrupt()
      try {
        const current = sample(last)
        last = current
        setHistory(old => [...old.slice(1 - maxReadings), current])
        timer = window.setTimeout(tick, intervalMs)
      } catch (error) {
        stop()
        fail(message(error))
        pause('读取已停止')
      }
    }
    window.addEventListener('blur', interrupt)
    window.addEventListener('pagehide', interrupt)
    document.addEventListener('visibilitychange', visibility)
    tick()
    return () => {
      stop()
      window.removeEventListener('blur', interrupt)
      window.removeEventListener('pagehide', interrupt)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [paused])

  async function exportCsv() {
    if (!row || saving) return
    pending(true)
    if (!paused) pause('已暂停')
    const blob = new Blob(['\ufeff', tabulate(monitorTable(history), true), '\r\n'], { type: 'text/csv;charset=utf-8' })
    try { notify(await save({ name: '资源监控_' + row.time + '.csv', blob })) }
    catch (e) { notify(message(e)) }
    finally { pending(false) }
  }

  return <div className="frame workspace monitor">
    <header className="titlebar"><Back back={back}/><h1>{title}</h1><span className="space"/><StarButton active={favorite} change={toggle}/></header>
    <main className="content">
      <div className="monitor-status">
        <span role="status">{paused || '监测中 · 每 ' + intervalMs / 1000 + ' 秒一次'}</span>
        {row && <small>上次 {clock(row.time)}</small>}
      </div>
      {failure && <p className="error" role="alert">{failure}</p>}
      {row && <>
        <Capacity history={history} memory/>
        <Capacity history={history} memory={false}/>
        <section className="panel monitor-card">
          <div className="line"><Cpu size={17}/><h3>宿主进程 CPU</h3></div>
          <div className="monitor-reading">
            {row.cpuPercent === null ? <small>{row.cpuMillis === null ? '当前读数不可用' : '等待下一次采样'}</small> :
              <strong>{row.cpuPercent.toFixed(2)}%</strong>}
            <Trend history={history} metric="cpuPercent"/>
          </div>
          <p className="hint">按单核计，多线程时可超过 100%。不含独立的 WebView 渲染进程。</p>
        </section>
        <div className="monitor-notes hint">
          <p>内存用量按总量减去系统估计的可用量计算。应用可用空间已扣除系统预留。</p>
          <p>曲线按最近 {points} 次读数自动缩放。仅保留当前页面最近 {maxReadings} 条，返回后清空。</p>
        </div>
      </>}
    </main>
    <footer className="action-footer">
      <button className="secondary" disabled={saving} onClick={() => { fail(''); pause(paused ? '' : '已暂停') }}>
        {paused ? <Play size={16}/> : <Pause size={16}/>}{failure ? '重试' : paused ? '继续' : '暂停'}
      </button>
      <button className="primary" disabled={!row || saving} onClick={exportCsv}>
        <Download size={16}/>{saving ? '正在保存' : '导出 CSV' + (row ? ' · ' + history.length : '')}
      </button>
    </footer>
  </div>
}
