import { MiB } from '../../../src/plugins/science/core.js'
import type { Cell, Grid } from '../../../src/plugins/science/limits.js'
import type { MobileContext } from '../../plugin.js'
import { extract } from '../files/archive.js'
import { indexZip } from '../files/index-zip.js'
import { turn } from '../files/shared.js'
import {
  child, children, gridLimits, integer, main, numberCell, numberFormats, office,
  packaging, rowLimit, spreadsheet, textLimit, xmlLimit,
} from './sheet-format.js'

type Report = (fraction: number, message?: string) => void

// Parse only explicitly requested XML parts. No sheets, objects, formulas or relationships
// are ever inserted into the app's document or resolved against network locations.
async function readXml(data: Blob, expected: string, namespace: string, limit: number): Promise<Element> {
  if (!data.size || data.size > limit) throw new Error('XLSX 内部 XML 为空或超出大小限制')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await data.arrayBuffer()) }
  catch { throw new Error('XLSX 仅支持 UTF-8 XML') }
  if (/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|\0/i.test(text)) throw new Error('XLSX 包含不支持的 XML 实体、文档类型或处理指令')
  let tags = 0
  for (let i = text.indexOf('<'); i >= 0; i = text.indexOf('<', i + 1)) {
    if (++tags > 170000) throw new Error('XLSX 内部 XML 节点过多')
  }
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  const root = doc.documentElement
  if (root.namespaceURI !== namespace || root.localName !== expected || doc.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error('XLSX 中的 ' + expected + ' 文档损坏或不属于支持的标准格式')
  }
  return root
}

interface Link { id: string; type: string; file: string }
function relationships(root: Element, base: string): Link[] {
  const result: Link[] = []
  const seen = new Set<string>()
  for (const link of children(root, 'Relationship', packaging + '/relationships')) {
    const id = link.getAttribute('Id') ?? '', target = link.getAttribute('Target') ?? ''
    const type = link.getAttribute('Type') ?? ''
    if (!id || !type || !target || seen.has(id)) throw new Error('工作簿中的关联编号重复或缺失')
    seen.add(id)
    if ((link.getAttribute('TargetMode') ?? 'Internal') !== 'Internal' || /[\\:#?%]/.test(target)) {
      throw new Error('工作簿含外部数据源或不支持的目标地址')
    }
    const file = target.startsWith('/') ? target.slice(1) : base + target
    if (file.split('/').some(n => !n || n === '.' || n === '..')) throw new Error('XLSX 内部关联路径无效')
    result.push({ id, type, file })
  }
  return result
}

function unescapeString(value: string) {
  // Decode OOXML escapes once. A literal escape prefix is encoded as _x005F_xNNNN_.
  return value.replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
}
function textItem(node: Element) {
  const text = child(node, 't')
  if (text) return unescapeString(text.textContent ?? '')
  return children(node, 'r').map(run => unescapeString(child(run, 't')?.textContent ?? '')).join('')
}

interface WorkbookData {
  strings: string[]
  formats: ReturnType<typeof numberFormats>
  epoch1904: boolean
  cached: number
  formulas: number
}
function valueOf(node: Element, info: WorkbookData): Cell {
  const type = node.getAttribute('t') ?? 'n'
  const formula = child(node, 'f'), result = child(node, 'v')
  if (formula) {
    if (!result || (!result.textContent && type !== 'str')) {
      if (!formula.textContent) throw new Error('存在没有缓存结果的共享公式，请在电子表格软件中重新计算并保存')
      info.formulas++
      return '=' + formula.textContent
    }
    info.cached++
  }
  if (type === 'inlineStr') {
    const value = child(node, 'is')
    return value ? textItem(value) : ''
  }
  if (!result) return null
  const raw = result.textContent ?? ''
  if (type === 'str' || type === 'e' || type === 'd') return unescapeString(raw)
  if (!raw.trim()) return null
  if (type === 'b') {
    if (!/^(?:0|1|true|false)$/.test(raw)) throw new Error('XLSX 布尔值无效')
    return raw === '1' || raw === 'true'
  }
  if (type === 's') return info.strings[integer(raw.trim(), info.strings.length - 1, '共享文本编号')]
  if (type !== 'n') throw new Error('XLSX 包含不支持的单元格类型')
  const style = integer(node.getAttribute('s') ?? '0', info.formats.length - 1, '单元格样式')
  return numberCell(raw.trim(), info.formats[style], info.epoch1904)
}

function position(address: string) {
  const ref = /^([A-Z]{1,3})(\d{1,7})$/i.exec(address)
  if (!ref) throw new Error('XLSX 单元格位置无效')
  let column = 0
  for (const letter of ref[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64
  const line = Number(ref[2])
  if (!line) throw new Error('XLSX 行号应从 1 开始')
  rowLimit(line, column)
  return { line, column }
}

async function gridOf(root: Element, workbook: WorkbookData, signal: AbortSignal, report: Report): Promise<Grid> {
  const data = child(root, 'sheetData')
  if (!data) throw new Error('XLSX 缺少工作表内容')
  const rows = children(data, 'row')
  rowLimit(rows.length, 1)
  const output: Grid = []
  let width = 0, chars = 0
  for (const [index, row] of rows.entries()) {
    if (index % 250 === 0) {
      report(.7 + .29 * index / rows.length, '读取工作表')
      await turn(signal)
    }
    const line = row.hasAttribute('r') ? integer(row.getAttribute('r'), gridLimits.rows + 1, '行号', 1) : output.length + 1
    if (line <= output.length) throw new Error('XLSX 行号重复或乱序')
    rowLimit(line, width)
    const target: Cell[] = []
    for (const node of children(row, 'c')) {
      const spot = node.hasAttribute('r') ? position(node.getAttribute('r')!) : { line, column: target.length + 1 }
      if (spot.line !== line || spot.column <= target.length) throw new Error('XLSX 单元格位置冲突或乱序')
      width = Math.max(width, spot.column)
      rowLimit(line, width)
      const value = valueOf(node, workbook)
      if (typeof value === 'string') {
        chars += value.length
        if (chars > textLimit || value.length > 32767) throw new Error('XLSX 文本过多或单元格超过 32767 字符')
        if (/\p{Cs}/u.test(value)) throw new Error('XLSX 含损坏的 Unicode 字符')
      }
      target[spot.column - 1] = value
    }
    while (output.length < line - 1) output.push([])
    output.push(target)
  }
  return output
}

export async function readWorkbook(ctx: MobileContext, file: File, notes: string[], report: Report): Promise<Grid> {
  const { signal } = ctx
  report(0, '检查工作簿')
  const entries = await indexZip(file, signal, 'utf-8', { count: 128, files: 128, bytes: 8 * MiB })
  const parts = new Map<string, Blob>()
  for (const [i, entry] of entries.entries()) {
    if (/vbaproject|^xl\/(?:activeX|macrosheets|embeddings|externalLinks|connections\.xml|queryTables)/i.test(entry.name)) {
      throw new Error('请移除工作簿中的宏、嵌入对象和外部数据源')
    }
    const tick = (fraction: number) => report(.45 * (i + fraction) / entries.length, '校验工作簿内容')
    tick(0)
    const blob = await extract(ctx, entry, tick)
    if (!entry.directory && /\.(?:xml|rels)$/i.test(entry.name)) parts.set(entry.name, blob)
  }
  const part = async (name: string, root: string, ns = main, limit = 512 * 1024) => {
    signal.throwIfAborted()
    const data = parts.get(name)
    if (!data) throw new Error('工作簿缺少必要组件 · ' + name)
    const xml = await readXml(data, root, ns, limit)
    signal.throwIfAborted()
    return xml
  }
  report(.46, '读取工作表列表')
  const typesNS = packaging + '/content-types'
  const types = await part('[Content_Types].xml', 'Types', typesNS)
  const declarations = [...children(types, 'Override', typesNS), ...children(types, 'Default', typesNS)]
  if (declarations.some(item => /macroEnabled|vbaProject|macroSheet|activeX|oleObject/i.test(item.getAttribute('ContentType') ?? ''))) {
    throw new Error('请使用不含宏和嵌入对象的 XLSX 文件')
  }
  const bookFile = 'xl/workbook.xml'
  if (!declarations.some(node => node.getAttribute('PartName') === '/' + bookFile &&
      node.getAttribute('ContentType') === spreadsheet + 'sheet.main+xml')) throw new Error('仅支持普通 XLSX 数据工作簿')
  const relNS = packaging + '/relationships'
  const rootRels = relationships(await part('_rels/.rels', 'Relationships', relNS), '')
  if (!rootRels.some(link => link.type === office + '/officeDocument' && link.file === bookFile)) {
    throw new Error('工作簿主文档地址不属于支持的标准格式')
  }
  const book = await part(bookFile, 'workbook')
  const links = relationships(await part('xl/_rels/workbook.xml.rels', 'Relationships', relNS), 'xl/')
  const list = children(child(book, 'sheets'), 'sheet')
  if (!list.length || list.length > 16) throw new Error('仅支持包含 1 至 16 张工作表的 XLSX')
  const sheets = list.map(node => ({
    name: unescapeString(node.getAttribute('name') ?? ''),
    id: node.getAttributeNS(office, 'id'), visible: (node.getAttribute('state') ?? 'visible') === 'visible',
  }))
  if (sheets.some(item => !item.name || !item.id || item.name.length > 64) ||
      new Set(sheets.map(item => item.name.toLowerCase())).size !== sheets.length) throw new Error('XLSX 工作表名称无效或重复')
  const name = String(ctx.options.sheet ?? '').trim()
  const selected = name ? sheets.find(item => item.name === name) : sheets.find(item => item.visible)
  if (!selected) throw new Error('找不到所选工作表，可选名称有 ' + sheets.map(item => item.name).join('、'))
  const ref = links.find(link => link.id === selected.id && link.type === office + '/worksheet')
  if (!ref || !/^xl\/worksheets\/[^/]+\.xml$/.test(ref.file)) throw new Error('此工作表类型不支持，请选择普通数据工作表')
  const shared = links.find(link => link.type === office + '/sharedStrings')
  const styles = links.find(link => link.type === office + '/styles')
  const sharedText = shared ? children(await part(shared.file, 'sst', main, xmlLimit), 'si') : []
  if (sharedText.length > gridLimits.cells) throw new Error('XLSX 共享文本超过 24000 项')
  const info: WorkbookData = {
    strings: sharedText.map(textItem), formats: numberFormats(styles ? await part(styles.file, 'styleSheet') : undefined),
    epoch1904: /^(?:1|true)$/i.test(child(book, 'workbookPr')?.getAttribute('date1904') ?? ''),
    cached: 0, formulas: 0,
  }
  report(.65, '解析工作表 · ' + selected.name)
  const root = await part(ref.file, 'worksheet', main, xmlLimit)
  const rows = await gridOf(root, info, signal, report)
  notes.push('工作表「' + selected.name + '」' + (!selected.visible ? '（隐藏）' : ''))
  if (sheets.length > 1) notes.push('另有 ' + sheets.filter(s => s !== selected).map(s => s.name).join('、'))
  if (info.cached) notes.push(info.cached + ' 个公式使用缓存值')
  if (info.formulas) notes.push(info.formulas + ' 个公式无缓存，保留公式文本')
  return rows
}
