import type { Context, Result } from '../../shared/plugin.js'
import { decimal, int } from './core.js'
import { blank, numericValue, selected } from './grid.js'
import type { Cell, Dataset, Grid } from './limits.js'

type Job = Pick<Context, 'signal' | 'options' | 'progress'>
type View = Omit<Result, 'files'>

export function previewData(ctx: Job, data: Dataset): View {
  const notes = (data: Dataset) => data.notes.length ? ' · ' + data.notes.join(' · ') : ''
  const offset = int(ctx.options.start, 1, 20000, '起始数据行') - 1
  if (offset && offset >= data.rows.length) throw new Error(`起始行超出范围，共 ${data.rows.length} 行数据`)
  const rows = data.rows.slice(offset, offset + int(ctx.options.limit, 1, 300, '显示行数'))
  const shown = rows.length ? ` · 显示第 ${offset + 1} 至 ${offset + rows.length} 行` : ''
  return {
    table: { columns: data.columns, rows },
    summary: `${data.rows.length} 行 × ${data.columns.length} 列${shown}${notes(data)}`,
  }
}

export function cleanData(ctx: Job, data: Dataset) {
  const fill = String(ctx.options.fill ?? '')
  if (fill.length > 512) throw new Error('填空文本不能超过 512 个字符')
  let removed = 0, duplicates = 0, filled = 0
  const output: Grid = []
  const keys = ctx.options.deduplicate ? selected(data.columns, String(ctx.options.keys ?? '')) : []
  const seen = new Set<string>()
  for (const row of data.rows) {
    ctx.signal.throwIfAborted()
    const trimmed = ctx.options.trim ? row.map(c => typeof c === 'string' ? c.trim() : c) : row
    if (ctx.options.removeEmpty && trimmed.every(blank)) { removed++; continue }
    if (ctx.options.deduplicate) {
      const key = JSON.stringify(keys.length ? keys.map(i => trimmed[i]) : trimmed)
      if (seen.has(key)) { duplicates++; continue }
      seen.add(key)
    }
    output.push(fill ? trimmed.map(c => {
      if (!blank(c)) return c
      filled++
      return fill
    }) : trimmed)
  }
  return { data: { ...data, rows: output }, removed, duplicates, filled }
}

function columnValues(rows: Grid, index: number) {
  const numbers: number[] = []
  let missing = 0, other = 0
  for (const row of rows) {
    const value = row[index]
    const n = numericValue(value)
    if (n !== undefined) numbers.push(n)
    else if (blank(value)) missing++
    else other++
  }
  return { numbers, missing, other }
}

export async function summarize(ctx: Job, data: Dataset, name: string): Promise<Grid> {
  const { mean, median, min, max, std, sum, quantileSeq } = await import('./math.js')
  const sample = ctx.options.mode === 'sample'
  const fmt = (n: unknown): number => {
    if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error('统计结果超出有效范围，请检查数据量级')
    return Number(decimal(n, 14))
  }
  const { rows, columns } = data
  const requested = selected(columns, String(ctx.options.columns ?? ''))
  const indices = requested.length ? requested : columns.map((_, i) => i)
  const report: Grid = []
  for (const i of indices) {
    ctx.signal.throwIfAborted()
    const { numbers: a, missing, other } = columnValues(rows, i)
    if (!a.length) {
      if (requested.length) throw new Error(`列「${columns[i]}」没有可用数字`)
      continue
    }
    const deviation = a.length < 2 && sample ? null : fmt(std(a, sample ? 'unbiased' : 'uncorrected'))
    report.push([
      name, columns[i], a.length, missing, other, fmt(mean(a)), fmt(median(a)), deviation,
      fmt(min(a)), fmt(quantileSeq(a, 0.25)), fmt(quantileSeq(a, 0.75)), fmt(max(a)), fmt(sum(a)),
    ])
  }
  if (!report.length) throw new Error('未找到数值列，请检查内容及分隔符')
  return report
}

export function statsTable(ctx: Job, results: Grid[]): View {
  const sample = ctx.options.mode === 'sample'
  const rows = results.flat()
  return {
    summary: `${results.length} 个文件 · ${rows.length} 列 · 忽略空白和非数值项`,
    table: {
      columns: ['文件', '列名', '有效数', '缺失', '非数值', '均值', '中位数', sample ? '样本标准差' : '总体标准差', '最小值', 'Q1', 'Q3', '最大值', '合计'],
      rows,
    },
  }
}

export function chartData(ctx: Job, data: Dataset): View {
  const { columns } = data
  const start = int(ctx.options.start, 1, 20000, '起始数据行') - 1
  const rows = data.rows.slice(start, start + int(ctx.options.limit, 1, 1000, '最多读取数据行'))
  if (!rows.length) throw new Error('选择的范围没有数据行')
  const x = String(ctx.options.x ?? '').trim()
  const axes = x === '0' ? [-1] : x ? selected(columns, x) : [columns.length > 1 ? 0 : -1]
  if (axes.length !== 1) throw new Error('横轴只能指定一列')
  const labels: string[] = []
  let ys = selected(columns, String(ctx.options.y ?? ''))
  if (!ys.length) ys = columns.map((_, i) => i).filter(i => i !== axes[0] && columnValues(rows, i).numbers.length).slice(0, 4)
  if (!ys.length || ys.length > 4 || ys.includes(axes[0])) throw new Error('请指定 1 到 4 个数值列，并与横轴分开')
  const label = (value: Cell) => {
    const text = String(value ?? '')
    if (text.length > 256) throw new Error('图表标签最长 256 个字符，请缩短列名或标签')
    return text
  }
  const series = ys.map(i => ({ name: label(columns[i]), values: [] as number[] }))
  for (const [i, row] of rows.entries()) {
    if (i % 50 === 0) ctx.progress(i / rows.length, '正在整理图表数据')
    const point = ys.map(col => numericValue(row[col]))
    const line = start + i + 1
    if (point.some(n => n === undefined)) {
      if (ctx.options.invalid === 'error') throw new Error(`第 ${line} 行缺少有效的绘图数值`)
      continue
    }
    labels.push(axes[0] < 0 || blank(row[axes[0]]) ? String(line) : label(row[axes[0]]))
    series.forEach((s, j) => s.values.push(point[j]!))
  }
  if (!labels.length) throw new Error('没有同时具备所选数值的行，请先清洗数据')
  const type = ctx.options.type === 'scatter' ? 'scatter' : ctx.options.type === 'line' ? 'line' : 'bar'
  return {
    chart: { type, labels, series },
    summary: `共 ${data.rows.length} 行 · 读取第 ${start + 1} 至 ${start + rows.length} 行 · 绘制 ${labels.length} 行 · 跳过 ${rows.length - labels.length} 行`,
  }
}
