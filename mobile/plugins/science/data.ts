import { MiB } from '../../../src/plugins/science/core.js'
import { decode, delimited, infer, jsonRows, makeDelimited, makeJson, rectangular } from '../../../src/plugins/science/grid.js'
import { checkValues, type Dataset, type Grid } from '../../../src/plugins/science/limits.js'
import type { MobileContext, MobileOutput } from '../../plugin.js'

const size = { rows: 5000, columns: 80, cells: 80000 }
export const extensions = ['csv', 'tsv', 'json', 'xlsx']
const formatOf = (file: File) => /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? ''
const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0))

async function read(ctx: MobileContext, file: File, tick: MobileContext['progress']): Promise<Dataset> {
  const format = formatOf(file)
  const notes: string[] = []
  let header = !!ctx.options.header, rows: Grid
  if (format === 'xlsx') {
    const { readWorkbook } = await import('./workbook.js')
    ctx.signal.throwIfAborted()
    rows = await readWorkbook(ctx, file, notes, (fraction, message) => tick(.48 * fraction, message))
    return rectangular(rows, header, notes, { ...size, cells: 24000 })
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  ctx.signal.throwIfAborted()
  if (format === 'json') {
    const parsed = jsonRows(decode(bytes, 'utf-8'), notes, size)
    rows = parsed.rows
    header ||= !!parsed.header
  } else {
    let delimiter = String(ctx.options.delimiter)
    if (delimiter === 'auto') delimiter = format === 'tsv' ? '\t' : ','
    const { parse } = await import('csv-parse/browser/esm/sync')
    ctx.signal.throwIfAborted()
    rows = delimited(decode(bytes, String(ctx.options.encoding)), delimiter, parse, size)
  }
  return rectangular(rows, header, notes, size)
}

// Read, process, and release one table at a time. A second decoded table is never held in the batch.
export async function each<T>(ctx: MobileContext, task: (data: Dataset, file: File, local: MobileContext) => T | Promise<T>): Promise<T[]> {
  let total = 0
  for (const file of ctx.files) {
    if (!extensions.includes(formatOf(file))) throw new Error('手机端仅支持 CSV、TSV、JSON 和 XLSX 表格')
    if (!file.size || file.size > 2 * MiB) throw new Error(`${file.name} 为空或超过 2 MB`)
    if ((total += file.size) > 8 * MiB) throw new Error('一批数据最多 8 MB，请分批处理')
  }
  const results: T[] = []
  for (const [index, file] of ctx.files.entries()) {
    const tick = (v: number, message = file.name) =>
      ctx.progress((index + v) / ctx.files.length, `${index + 1}/${ctx.files.length} · ${message}`)
    tick(0)
    await yieldTurn()
    ctx.signal.throwIfAborted()
    try {
      const data = await read(ctx, file, tick)
      tick(.5)
      await yieldTurn()
      ctx.signal.throwIfAborted()
      const progress = (v: number, message?: string) => tick(.5 + v * .5, message)
      results.push(await task(data, file, { ...ctx, progress }))
      tick(1)
    } catch (error) {
      ctx.signal.throwIfAborted()
      throw new Error(`${file.name} · ${error instanceof Error ? error.message : '无法处理数据文件'}`)
    }
  }
  return results
}

function outputName(names: Set<string>, file: File, operation: string, format: string): string {
  const raw = file.name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()
  const stem = (Array.from(raw).slice(0, 52).join('') || '表格') + '_' + operation
  let name = `${stem}.${format}`
  for (let i = 2; names.has(name.toLowerCase()); i++) name = `${stem} (${i}).${format}`
  names.add(name.toLowerCase())
  return name
}

export function writer(ctx: MobileContext, operation: string) {
  let bytes = 0
  const names = new Set(ctx.files.map(file => file.name.toLowerCase()))
  return async function write(data: Dataset, file: File): Promise<MobileOutput> {
    const format = String(ctx.options.format)
    checkValues([data.columns, ...data.rows])
    if (ctx.options.numeric) data.rows = data.rows.map(row => row.map(infer))
    let blob: Blob
    if (format === 'xlsx') {
      const { writeWorkbook } = await import('./write-workbook.js')
      blob = await writeWorkbook(data, ctx.signal)
    } else if (format === 'json') {
      blob = new Blob([makeJson(data, 4 * MiB)], { type: 'application/json;charset=utf-8' })
    } else {
      const { stringify } = await import('csv-stringify/browser/esm/sync')
      ctx.signal.throwIfAborted()
      const tsv = format === 'tsv'
      const result = makeDelimited(data, tsv ? '\t' : ',', stringify)
      blob = new Blob([result], { type: (tsv ? 'text/tab-separated-values' : 'text/csv') + ';charset=utf-8' })
    }
    if ((bytes += blob.size) > 12 * MiB) throw new Error('处理结果超过 12 MB，请拆分文件或缩短填空内容')
    return { name: outputName(names, file, operation, format), blob }
  }
}
