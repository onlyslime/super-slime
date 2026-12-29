import { zipSync } from 'fflate'
import { MiB } from '../../../src/plugins/science/core.js'
import type { Cell, Dataset } from '../../../src/plugins/science/limits.js'
import { turn } from '../files/shared.js'
import { columnName, main, mime, office, packaging, rowLimit, spreadsheet, textLimit, xmlLimit } from './sheet-format.js'

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const styles = `<styleSheet xmlns="${main}">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF24685F"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`
const parts: Record<string, string> = {
  '[Content_Types].xml': `<Types xmlns="${packaging}/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="${spreadsheet}sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${spreadsheet}worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="${spreadsheet}styles+xml"/>
</Types>`,
  '_rels/.rels': `<Relationships xmlns="${packaging}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${office}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packaging}/relationships">
<Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/>
</Relationships>`,
  'xl/styles.xml': styles,
}

function textValue(text: string) {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF\p{Cs}]/u.test(text)) {
    throw new Error('数据含 XML 不支持的控制字符或损坏的 Unicode 字符，请先清理文本')
  }
  return text.replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;')
}

function cellXml(value: Cell, column: string, row: number): string {
  if (value == null) return ''
  const open = `<c r="${column}${row}"` + (row === 1 ? ' s="1"' : '')
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
      throw new Error('数值超过安全范围，请将长编号改成字符串')
    }
    if (Number.isInteger(value) && Math.abs(value) >= 1e15) return cellXml(String(value), column, row)
    return `${open} t="n"><v>${value}</v></c>`
  }
  if (typeof value === 'boolean') return `${open} t="b"><v>${Number(value)}</v></c>`
  // All strings, including those starting with "=+" or "@" and formulas read as text,
  // are literal inline strings. Never emit a formula or external relationship.
  return `${open} t="inlineStr"><is><t xml:space="preserve">${textValue(value)}</t></is></c>`
}

const encoder = new TextEncoder()
function widths(data: Dataset) {
  const sample = data.rows.slice(0, 80)
  return data.columns.map((label, i) => {
    const n = sample.reduce((max, row) => Math.max(max, String(row[i] ?? '').length), label.length)
    const width = Math.min(48, Math.max(12, Math.ceil(2 + n * 1.5)))
    return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`
  }).join('')
}

async function sheetXml(data: Dataset, signal: AbortSignal) {
  const rows = [data.columns, ...data.rows]
  const letters = data.columns.map((_, i) => columnName(i + 1))
  const range = `A1:${letters.at(-1)}${rows.length}`
  const result: Uint8Array[] = []
  let bytes = 0, chars = 0
  function append(xml: string) {
    const chunk = encoder.encode(xml)
    if ((bytes += chunk.length) > xmlLimit) throw new Error('工作表 XML 超过 4 MB，请减少行数或缩短内容')
    result.push(chunk)
  }
  append(declaration + `<worksheet xmlns="${main}"><dimension ref="${range}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/><cols>${widths(data)}</cols><sheetData>`)
  for (const [index, row] of rows.entries()) {
    if (index % 200 === 0) await turn(signal)
    const line = index + 1
    append(`<row r="${line}"${index === 0 ? ' ht="21" customHeight="1"' : ''}>`)
    for (const [column, value] of row.entries()) {
      if (typeof value === 'string' && (chars += value.length) > textLimit) throw new Error('工作簿文本总量超过 2 MiB 字符')
      if (value != null) append(cellXml(value, letters[column], line))
    }
    append('</row>')
  }
  append('</sheetData>' + (data.rows.length ? `<autoFilter ref="${range}"/>` : '') + '</worksheet>')
  const xml = new Uint8Array(bytes)
  let position = 0
  for (const part of result) { xml.set(part, position); position += part.length }
  return xml
}

export async function writeWorkbook(data: Dataset, signal: AbortSignal) {
  rowLimit(data.rows.length + 1, data.columns.length)
  const archive: Record<string, Uint8Array> = {}
  for (const [name, xml] of Object.entries(parts)) archive[name] = encoder.encode(declaration + xml)
  archive['xl/worksheets/sheet1.xml'] = await sheetXml(data, signal)
  await turn(signal)
  const bytes = zipSync(archive, { level: 1 })
  if (bytes.length > 2 * MiB) throw new Error('导出的 XLSX 超过 2 MB，请拆分表格')
  signal.throwIfAborted()
  return new Blob([bytes], { type: mime })
}
