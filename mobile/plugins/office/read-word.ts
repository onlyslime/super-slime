import type { MobileContext } from '../../plugin.js'
import { children } from '../science/sheet-format.js'
import { append, bold, code, italic, strike, underline, type Block, type Paragraph, type Run, type Table } from './model.js'
import { word } from './word-format.js'
import { wordParts } from './word-package.js'

const child = (parent: Element | undefined, name: string) => children(parent, name, word)[0] as Element | undefined
const attr = (parent: Element | undefined, name: string) => parent?.getAttributeNS(word, name) ?? ''
const val = (parent: Element | undefined, name: string) => attr(child(parent, name), 'val')
function enabled(parent: Element | undefined, name: string) {
  const item = child(parent, name)
  return !!item && !/^(?:0|false|off|none)$/i.test(attr(item, 'val'))
}

// Read accepted insertions and field results. Skip deleted or moved-from runs,
// instructions, drawings, attachments, comments and other namespaces entirely.
const wrappers = new Set(['hyperlink', 'ins', 'moveTo', 'sdt', 'sdtContent', 'smartTag', 'customXml', 'fldSimple'])
function* items(parent: Element, depth = 0): Generator<Element> {
  if (depth > 48) throw new Error('DOCX 内容嵌套超过 48 层，请简化文档')
  for (const node of parent.children) {
    if (node.namespaceURI !== word) continue
    if (wrappers.has(node.localName)) yield* items(node, depth + 1)
    else yield node
  }
}

function readRuns(paragraph: Element, pageBreaks = false) {
  const runs: Run[] = []
  for (const run of items(paragraph)) {
    if (run.localName !== 'r') continue
    const props = child(run, 'rPr')
    if (enabled(props, 'vanish') || enabled(props, 'webHidden')) continue
    let style = 0
    if (enabled(props, 'b')) style |= bold
    if (enabled(props, 'i')) style |= italic
    if (enabled(props, 'strike') || enabled(props, 'dstrike')) style |= strike
    if (enabled(props, 'u')) style |= underline
    if (/^(?:Code|SourceCode|VerbatimChar)$/i.test(val(props, 'rStyle'))) style |= code
    for (const part of run.children) {
      if (part.namespaceURI !== word) continue
      switch (part.localName) {
        case 't': append(runs, part.textContent ?? '', style); break
        case 'br': case 'cr': append(runs, pageBreaks && attr(part, 'type') === 'page' ? '\f' : '\n', style); break
        case 'tab': append(runs, '\t', style); break
        case 'noBreakHyphen': append(runs, '\u2011', style); break
      }
    }
  }
  return runs
}

function readTable(element: Element): Table {
  const rows: Run[][][] = []
  let header = false
  for (const row of items(element)) {
    if (row.localName !== 'tr') continue
    if (rows.length === 0) header = enabled(child(row, 'trPr'), 'tblHeader')
    const cells: Run[][] = []
    for (const cell of items(row)) {
      if (cell.localName !== 'tc') continue
      const runs: Run[] = []
      for (const para of items(cell)) {
        if (para.localName === 'tbl') throw new Error('暂不支持嵌套表格，请简化文档')
        if (para.localName !== 'p') continue
        if (runs.length) append(runs, '\n')
        for (const run of readRuns(para)) append(runs, run.text, run.style)
      }
      cells.push(runs)
    }
    if (cells.length) rows.push(cells)
  }
  return { kind: 'table', rows, header }
}

function listTypes(lists: Element | undefined) {
  const definitions = new Map<string, Map<string, boolean>>()
  const numbers = new Map<string, Map<string, boolean>>()
  for (const node of children(lists, 'abstractNum', word)) {
    const levels = new Map<string, boolean>()
    for (const level of children(node, 'lvl', word)) {
      const format = val(level, 'numFmt')
      levels.set(attr(level, 'ilvl'), !!format && !['bullet', 'none'].includes(format))
    }
    definitions.set(attr(node, 'abstractNumId'), levels)
  }
  for (const node of children(lists, 'num', word)) {
    const type = definitions.get(val(node, 'abstractNumId'))
    if (type) numbers.set(attr(node, 'numId'), type)
  }
  return numbers
}

export async function readWord(ctx: MobileContext, file: File, report: (fraction: number) => void) {
  const { body, styles, lists } = await wordParts(ctx, file, report)
  const names = new Map<string, string>()
  for (const style of children(styles, 'style', word)) names.set(attr(style, 'styleId'), val(style, 'name'))
  const numbers = listTypes(lists)
  const blocks: Block[] = []
  let lastList = '', index = 0
  for (const node of items(body)) {
    if (node.localName === 'tbl') {
      const table = readTable(node)
      if (table.rows.length) blocks.push(table)
      lastList = ''
    } else if (node.localName === 'p') {
      const props = child(node, 'pPr')
      const id = val(props, 'pStyle')
      const key = (names.get(id) || id).replace(/\s+/g, '')
      const match = /^(?:heading|标题)([1-6])$/i.exec(key)
      const outline = val(props, 'outlineLvl')
      const level = match ? Number(match[1]) : /^(?:title|标题)$/i.test(key) ? 1 : /^[0-5]$/.test(outline) ? Number(outline) + 1 : 0
      const numbering = child(props, 'numPr'), num = val(numbering, 'numId')
      const pdf = ctx.options.target === 'pdf'
      const para: Paragraph = { kind: 'p', runs: readRuns(node, pdf) }
      if (pdf && enabled(props, 'pageBreakBefore')) para.pageBefore = true
      if (num && num !== '0') {
        if (lastList !== num) index = 0
        lastList = num
        para.kind = 'li'
        para.index = ++index
        para.ordered = numbers.get(num)?.get(val(numbering, 'ilvl') || '0') ?? false
      } else {
        lastList = ''
        if (level) { para.kind = 'heading'; para.level = level }
        else if (/^(?:quote|intensequote|引用)$/i.test(key)) para.kind = 'quote'
        else if (/^(?:code|sourcecode)$/i.test(key)) para.kind = 'code'
      }
      blocks.push(para)
    }
  }
  return blocks
}
