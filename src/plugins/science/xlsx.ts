import type { CellValue } from 'exceljs'
import { crc32 } from 'node:zlib'
import { fromBufferPromise } from 'yauzl'
import Workbook from 'exceljs/lib/doc/workbook.js'
import { checkSize, limits, type Cell, type Grid } from './limits.js'

/** Inspect entries in memory before handing the bounded workbook to ExcelJS. Never extract to disk. */
async function checkArchive(bytes: Buffer, signal: AbortSignal) {
  const zip = await fromBufferPromise(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true })
    .catch(() => { throw new Error('无法读取 XLSX 文件，请检查工作簿是否损坏或加密') })
  try {
    if (zip.entryCount > 2048) throw new Error('XLSX 内部文件过多')
    let expanded = 0, cells = 0, sheets = 0
    const names = new Set<string>()
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      if ((expanded += entry.uncompressedSize) > limits.expandedBytes) throw new Error('XLSX 解压后不能超过 32 MB')
      const name = entry.fileName
      if (entry.isEncrypted() || names.has(name) || /vbaProject\.bin$/i.test(name)) {
        throw new Error('请使用不含宏、加密数据或重复组件的 XLSX 文件')
      }
      names.add(name)
      if (name.endsWith('/')) continue
      const worksheet = /^xl\/worksheets\/[^/]+\.xml$/i.test(name)
      if (worksheet && ++sheets > 100) throw new Error('工作表数量超过 100')
      const stream = await zip.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      let sum = 0
      for await (const chunk of stream) {
        signal.throwIfAborted()
        sum = crc32(chunk, sum)
        if (worksheet || name === 'xl/sharedStrings.xml') chunks.push(chunk)
      }
      if (sum !== entry.crc32) throw new Error('工作簿校验失败，请检查文件是否完整')
      if (!chunks.length) continue
      const xml = Buffer.concat(chunks).toString('utf8')
      if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持带自定义实体的 XML 工作簿')
      if (!worksheet) {
        if ((xml.match(/<si\b/g) ?? []).length > limits.cells) throw new Error('工作簿共享文本过多')
        continue
      }
      let rowCount = 0
      for (const [tag, kind] of xml.matchAll(/<(row|c)\b[^>]*>/g)) {
        if (kind === 'row' && ++rowCount > limits.rows + 1) throw new Error('表格过大，请限制在 20000 行以内')
        if (kind === 'c' && ++cells > limits.cells) throw new Error('工作簿总计超过 20 万个单元格')
        const address = /\br\s*=\s*["']([A-Z]*)(\d+)["']/i.exec(tag)
        if (!address) continue
        let column = 0
        for (const letter of address[1].toUpperCase()) column = 26 * column + letter.charCodeAt(0) - 64
        checkSize(Number(address[2]), column)
      }
    }
    if (!names.has('xl/workbook.xml') || !sheets) throw new Error('找不到标准 XLSX 工作表')
  } finally {
    zip.close()
  }
}

function cellValue(value: CellValue): Cell {
  if (value == null) return null
  if (typeof value !== 'object') return value
  if (value instanceof Date) return value.toISOString().replace(/T00:00:00\.000Z$/, '')
  if ('error' in value) return value.error
  if ('richText' in value) return value.richText.map(run => run.text).join('')
  if ('hyperlink' in value) return String(value.text ?? '')
  // ExcelJS returns only the cached result. Never evaluate a spreadsheet formula.
  if ('formula' in value || 'sharedFormula' in value) {
    if (value.result != null) return cellValue(value.result)
    return value.formula ? '=' + value.formula : null
  }
  return null
}

export async function loadXlsx(bytes: Buffer, sheet: string, signal: AbortSignal, notes: string[]): Promise<Grid> {
  await checkArchive(bytes, signal)
  signal.throwIfAborted()
  const workbook = new Workbook()
  const data = Uint8Array.from(bytes).buffer
  await workbook.xlsx.load(data, {
    ignoreNodes: [
      'mergeCells', 'hyperlinks', 'conditionalFormatting', 'dataValidations', 'sheetProtection',
      'picture', 'drawing', 'extLst', 'tableParts', 'cols', 'autoFilter', 'headerFooter', 'pageSetup',
    ],
  }).catch(() => { throw new Error('读取 XLSX 失败，请检查工作簿格式及完整性') })
  signal.throwIfAborted()
  const sheets = workbook.worksheets
  const selected = sheet ? sheets.find(s => s.name === sheet) : sheets.find(s => s.state === 'visible' || !s.state)
  if (!selected) throw new Error(`找不到所选工作表，可用表名有 ${sheets.map(s => s.name).slice(0, 10).join('、')}`)
  notes.push(`工作表「${selected.name}」${sheets.length > 1 ? '（共 ' + sheets.length + ' 张）' : ''}`)
  const rows: Grid = []
  let formulas = 0
  let maxWidth = 0
  selected.eachRow((row, line) => {
    signal.throwIfAborted()
    maxWidth = Math.max(maxWidth, row.cellCount)
    checkSize(line, maxWidth)
    while (rows.length < line) rows.push([])
    const target = rows[line - 1]
    row.eachCell((cell, col) => {
      const value = cell.value
      if (value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) formulas++
      target[col - 1] = cellValue(value)
    })
  })
  if (formulas) notes.push(`${formulas} 个公式仅读取缓存或公式文本`)
  return rows
}

export async function makeXlsx(columns: string[], rows: Grid, signal: AbortSignal): Promise<Buffer> {
  const book = new Workbook()
  book.creator = 'super-slime'
  const sheet = book.addWorksheet('数据', { views: [{ state: 'frozen', ySplit: 1 }] })
  const header = sheet.addRow(columns)
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF24685F' } }
  header.height = 21
  for (const [i, title] of columns.entries()) {
    const width = rows.slice(0, 80).reduce((max, row) => Math.max(max, String(row[i] ?? '').length), title.length)
    sheet.getColumn(i + 1).width = Math.max(12, Math.min(48, 2 + width * 1.5))
  }
  for (const row of rows) {
    signal.throwIfAborted()
    sheet.addRow(row) // Only strings, numbers, booleans and null. Never create formula or link objects.
  }
  if (rows.length) sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + rows.length, column: columns.length } }
  const bytes = await book.xlsx.writeBuffer()
  return Buffer.from(bytes)
}
