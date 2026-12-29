import { MiB } from '../../../src/plugins/science/core.js'

export const gridLimits = { rows: 5000, columns: 80, cells: 24000 }
export const xmlLimit = 4 * MiB
export const textLimit = 2 * MiB
export const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
export const packaging = 'http://schemas.openxmlformats.org/package/2006'
export const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const spreadsheet = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'

export function rowLimit(rows: number, columns: number) {
  if (rows > gridLimits.rows + 1 || columns > gridLimits.columns || rows * columns > gridLimits.cells) {
    throw new Error('XLSX 表格过大，请限制在 5000 行、80 列和 24000 个单元格以内')
  }
}

export function columnName(column: number) {
  let name = ''
  for (let i = column; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + (i - 1) % 26) + name
  return name
}

export function integer(raw: string | null, max: number, label: string, min = 0): number {
  if (raw == null || !/^[0-9]{1,10}$/.test(raw)) throw new Error('XLSX ' + label + '无效')
  const value = Number(raw)
  if (value < min || value > max) throw new Error('XLSX ' + label + '超出支持范围')
  return value
}

export function children(node: Element | undefined, name: string, ns = main): Element[] {
  const list: Element[] = []
  if (node) {
    for (let e = node.firstElementChild; e; e = e.nextElementSibling) {
      if (e.localName === name && e.namespaceURI === ns) list.push(e)
    }
  }
  return list
}

export function child(node: Element, name: string) {
  const list = children(node, name)
  if (list.length > 1) throw new Error('XLSX 含重复的 ' + name + ' 节点')
  return list[0] as Element | undefined
}

type Format = 'number' | 'date' | 'time' | 'datetime'
function classify(id: number, custom: string | undefined): Format {
  if (custom != null) {
    // Remove literal text, escaped display characters, colors, and locale tags.
    const format = custom.slice(0, 512).replace(/"[^"]*"|\\.|_.|\*./g, '').split(';')[0]
    if (/\[[hms]+\]/i.test(format)) return 'number' // elapsed duration
    const tokens = format.replace(/\[[^\]]*\]/g, '')
    const time = /[hs]|am\/pm|a\/p/i.test(tokens)
    if (/[yd]/i.test(tokens)) return time ? 'datetime' : 'date'
    return time ? 'time' : 'number'
  }
  if (id === 22) return 'datetime'
  if ((id >= 18 && id <= 21) || id === 32 || id === 33 || id === 45 || id === 47) return 'time'
  if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'date'
  return 'number'
}

export function numberFormats(root?: Element): Format[] {
  if (!root) return ['number']
  const codes = new Map<number, string>()
  for (const node of children(child(root, 'numFmts'), 'numFmt')) {
    const id = integer(node.getAttribute('numFmtId'), 65535, '格式编号')
    codes.set(id, node.getAttribute('formatCode') ?? '')
  }
  const formats = children(child(root, 'cellXfs'), 'xf')
  if (formats.length > 4096) throw new Error('XLSX 样式超过 4096 种')
  if (!formats.length) return ['number']
  return formats.map(node => {
    const id = integer(node.getAttribute('numFmtId') ?? '0', 65535, '样式编号')
    return classify(id, codes.get(id))
  })
}

const day = 86400000
export function numberCell(raw: string, format: Format, epoch1904: boolean) {
  if (raw.length > 128 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw)) {
    throw new Error('XLSX 中的数值单元格无效')
  }
  const value = Number(raw)
  if (!Number.isFinite(value)) throw new Error('XLSX 数值超出有效范围')
  if (format === 'number') {
    // Preserve long integer identifiers before floating-point conversion can round them.
    if (/^[+-]?(?:0\d+|\d{16,})$/.test(raw) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return raw
    return value
  }
  const ms = Math.round(value * day), days = Math.floor(ms / day)
  if (ms < 0 || days > (epoch1904 ? 2957003 : 2958465)) throw new Error('XLSX 日期超出支持范围')
  const clock = new Date(ms % day).toISOString().slice(11, 23).replace(/\.000$/, '')
  if (format === 'time' && !days) return clock
  // Preserve Excel's historical serial 60 as its displayed text. Date serials have no time zone.
  const base = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)
  const iso = !epoch1904 && days === 60 ? '1900-02-29'
    : new Date(base + (days - Number(!epoch1904 && days > 60)) * day).toISOString().slice(0, 10)
  return format === 'date' && !(ms % day) ? iso : iso + 'T' + clock
}
