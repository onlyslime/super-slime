import { checkbox, select } from '../../shared/fields.js'
import type { Field } from '../../shared/plugin.js'
import { MiB, scalar } from './core.js'
import { checkSize, checkValues, limits, type Cell, type Dataset, type Grid, type TableSize } from './limits.js'

/** Node and mobile use the same grammar, but each supplies its own csv-parse and csv-stringify entry point. */
export const textSourceFields: Field[] = [
  select('encoding', 'CSV / TSV 编码', [['auto', '按 BOM 判断，默认 UTF-8'], ['utf-8', 'UTF-8'], ['gb18030', 'GB18030 / GBK'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE']]),
  select('delimiter', '文本分隔符', [['auto', '跟随 CSV / TSV 扩展名'], [',', '半角逗号'], ['\t', '制表符'], [';', '半角分号'], ['|', '竖线']]),
  checkbox('header', '首行作为列名（JSON 对象数组除外）', true),
]
export const inferField: Field = { ...checkbox('numeric', '把常规数字文本转为数值'), hint: '有前导零的编号及超过 15 位的数字按文本保留。' }

export function decode(bytes: Uint8Array, encoding: string) {
  if (encoding === 'auto') {
    const bom = bytes[0] * 256 + bytes[1]
    encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8'
  }
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes) }
  catch { throw new Error('无法按所选编码读取文本，请尝试 UTF-8 或 GB18030') }
}

export function delimited(text: string, delimiter: string, parse: typeof import('csv-parse/sync').parse, size: TableSize = limits): Grid {
  // Bound allocations even when one malformed row consists almost entirely of separators.
  let separators = 0
  for (const c of text) {
    if (c === delimiter && ++separators > size.cells * 2) throw new Error('分隔符数量过多，请检查文件格式或拆分文件')
  }
  let height = 0, width = 0
  try {
    return parse(text, {
      delimiter, bom: true, relax_column_count: true, max_record_size: 1024 * 1024,
      on_record(row: string[]) {
        width = Math.max(width, row.length)
        checkSize(++height, width, size)
        return row
      },
    }) as Grid
  } catch (e) {
    if ((e as Error).message.startsWith('表格过大')) throw e
    const n = (e as { lines?: number }).lines
    throw new Error(`无法解析文本表格${n ? '第 ' + n + ' 行' : ''}，请检查分隔符、引号和行长度`, { cause: e })
  }
}

export function jsonRows(text: string, notes: string[], size: TableSize = limits): { rows: Grid; header?: true } {
  // A reviver with source text keeps integer identifiers beyond Number's safe range intact.
  let data: unknown, lostDigits = false
  try {
    data = JSON.parse(text, (_key: string, value: unknown, ctx?: { source?: string }) => {
      if (typeof value !== 'number' || !Number.isInteger(value) || Number.isSafeInteger(value)) return value
      if (!ctx?.source) lostDigits = true
      return ctx?.source
    })
  } catch { throw new Error('无法解析 JSON，请检查格式及嵌套层数') }
  if (lostDigits) throw new Error('当前浏览器无法精确保留长整数，请把长编号存成 JSON 字符串')
  if (!Array.isArray(data) || !data.length || data.length > size.rows + 1) throw new Error(`JSON 需为非空的对象数组或二维数组，最多 ${size.rows} 条数据`)
  const cell = (value: unknown): Cell => {
    if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value ?? null
    throw new Error('JSON 单元格不能包含嵌套数组或对象，请先展平数据')
  }
  if (data.every(Array.isArray)) {
    const rows = data.map(row => {
      checkSize(data.length, row.length, size)
      return row.map(cell)
    })
    return { rows }
  }
  const columns = new Set<string>()
  for (const row of data) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('JSON 中的记录必须都是对象或都是数组')
    for (const key of Object.keys(row)) {
      columns.add(key)
      checkSize(data.length + 1, columns.size, size)
    }
  }
  const keys = [...columns]
  const rows: Grid = data.map(row => keys.map(key => Object.hasOwn(row, key) ? cell(row[key]) : null))
  notes.push('按 JSON 键名生成列名')
  return { rows: [keys, ...rows], header: true }
}

export function rectangular(rows: Grid, header: boolean, notes: string[], size: TableSize = limits): Dataset {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0)
  if (!width || !rows.length) throw new Error('没有可读取的单元格')
  checkSize(rows.length + (header ? 0 : 1), width, size)
  checkValues(rows)
  const titles = header ? rows.shift()! : []
  const seen = new Set<string>()
  let renamed = 0
  const columns = Array.from({ length: width }, (_, i) => {
    const raw = String(titles[i] ?? '')
    const base = raw.trim() ? raw : '列' + (i + 1)
    let name = base, n = 1
    while (seen.has(name)) name = base + '_' + ++n
    if (header && name !== raw) renamed++
    seen.add(name)
    return name
  })
  if (renamed) notes.push(`已补齐或区分 ${renamed} 个列名`)
  const grid = rows.map(row => Array.from({ length: width }, (_, i) => row[i] ?? null))
  return { columns, rows: grid, notes }
}

export function blank(cell: Cell) {
  return cell == null || (typeof cell === 'string' && cell.trim() === '')
}
export function numericValue(cell: Cell) {
  if (typeof cell === 'number') return cell
  return typeof cell === 'string' ? scalar(cell) : undefined
}

export function selected(columns: string[], input: string): number[] {
  if (!input.trim()) return []
  return [...new Set(input.split(/[,，]/).map(token => {
    const item = token.trim()
    const found = /^\d+$/.test(item) ? Number(item) - 1 : columns.findIndex(c => c.trim() === item)
    if (!item || found < 0 || found >= columns.length) throw new Error(`找不到列「${item.slice(0, 64)}」，可填写从 1 起算的列号`)
    return found
  }))]
}

export function infer(value: Cell): Cell {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return value
  return value.replace(/\D/g, '').length <= 15 ? scalar(value) ?? value : value
}

export function makeDelimited(data: Dataset, delimiter: string, stringify: typeof import('csv-stringify/sync').stringify) {
  return stringify([data.columns, ...data.rows], {
    delimiter, bom: true, record_delimiter: 'windows', escape_formulas: true, quoted_string: true,
    cast: {
      boolean: value => value ? 'TRUE' : 'FALSE',
      string: value => {
        // Preserve exact signed decimal strings. Escape operators after whitespace and their full-width forms too.
        if (/^-[0-9.]/.test(value) && value === value.trim() && scalar(value) !== undefined) {
          return { value, escape_formulas: false }
        }
        if (/^[\s\u200b\ufeff]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value)) return "'" + value
        return value
      },
    },
  })
}

export function makeJson(data: Dataset, max = 20 * MiB) {
  // Repeated, very long field names could otherwise expand to gigabytes during JSON serialization.
  const headerBytes = new TextEncoder().encode(JSON.stringify(data.columns)).length
  if (headerBytes * data.rows.length > max) throw new Error('列名重复写入 JSON 后文件过大，请缩短列名或拆分表格')
  return JSON.stringify(data.rows.map(row => Object.fromEntries(data.columns.map((name, i) => [name, row[i]]))), null, 2) + '\n'
}
