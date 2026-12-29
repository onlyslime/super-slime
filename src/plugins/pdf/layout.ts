import { rgb, StandardFonts } from 'pdf-lib'
import type { PDFFont } from 'pdf-lib'
import type { Context } from '../../shared/plugin.js'
import { plainText, type Block } from './content.js'
import { exactBytes } from './common.js'
import { documentFont } from './marks.js'
import { blankPdf } from './pages.js'

const W = 595.28, H = 841.89, M = 53, CONTENT = W - 2 * M
const bodyInk = rgb(0.13, 0.18, 0.24), titleInk = rgb(0.055, 0.145, 0.26)
const subdued = rgb(0.34, 0.4, 0.49), pale = rgb(0.952, 0.963, 0.978), rule = rgb(0.8, 0.84, 0.89)
const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

/** Wrap on words. Fall back to individual Unicode code points for URLs and unbroken identifiers. */
function wrap(input: string, font: PDFFont, size: number, max: number, code = false) {
  const lines: string[] = []
  for (const raw of input.replace(/\t/g, '    ').split('\n')) {
    let line = '', width = 0
    const push = () => {
      lines.push(line.trimEnd())
      line = ''
      width = 0
    }
    const append = (word: string) => {
      const advance = font.widthOfTextAtSize(word, size)
      if (line && width + advance > max) push()
      if (!line && !code && !word.trim()) return
      line += word
      width += advance
    }
    for (const { segment } of segmenter.segment(raw)) {
      if (font.widthOfTextAtSize(segment, size) > max) {
        for (const character of segment) append(character)
      } else append(segment)
    }
    push()
  }
  return lines
}

export async function layout(ctx: Context, title: string, items: Block[]) {
  const fulltext = plainText(items)
  if (fulltext.length > 400_000) throw new Error('PDF 重排最多支持 40 万字，请拆分后重试')
  const doc = await blankPdf()
  doc.setTitle(title)
  const normal = await documentFont(doc, fulltext)
  const headingText = items.filter(b => b.kind === 'title' || b.kind === 'table')
  const emphasis = headingText.length ? await documentFont(doc, plainText(headingText), true) : normal
  const mono = await doc.embedFont(StandardFonts.Courier)
  const footer = await doc.embedFont(StandardFonts.Helvetica)
  let page = doc.addPage([W, H])
  let y = H - M
  const ensure = (height: number) => {
    if (y - height >= M) return false
    page = doc.addPage([W, H])
    y = H - M
    return true
  }
  const renderTable = (rows: string[][]) => {
    const count = rows.reduce((max, row) => Math.max(max, row.length), 1)
    if (count > 16) throw new Error('宽表超过 16 列，请改用 HTML 或 Word 以保留可读性')
    const col = CONTENT / count
    const leading = 15
    const cells = (row: string[], header: boolean) => {
      const font = header ? emphasis : normal
      const columns = Array.from({ length: count }, (_, i) => wrap(row[i] ?? '', font, 9.5, col - 12))
      const lineCount = Math.max(...columns.map(c => c.length))
      let offset = 0
      while (offset < lineCount) {
        ensure(leading + 10)
        const n = Math.min(Math.floor((y - M - 10) / leading), lineCount - offset)
        const h = n * leading + 10
        for (let c = 0; c < count; c++) {
          page.drawRectangle({ x: M + col * c, y: y - h, width: col, height: h, borderWidth: 0.5, borderColor: rule,
            color: header ? pale : rgb(1, 1, 1) })
          columns[c].slice(offset, offset + n).forEach((line, i) => {
            if (line) page.drawText(line, { x: M + col * c + 6, y: y - 15 - i * leading, size: 9.5, font, color: header ? titleInk : bodyInk })
          })
        }
        offset += n
        y -= h
      }
    }
    ensure(54)
    cells(rows[0], true)
    for (const row of rows.slice(1)) {
      ctx.signal.throwIfAborted()
      if (ensure(leading + 10)) cells(rows[0], true)
      cells(row, false)
    }
    y -= 14
  }

  for (const block of items) {
    ctx.signal.throwIfAborted()
    if (block.kind === 'rule') {
      ensure(20)
      page.drawLine({ start: { x: M, y: y - 6 }, end: { x: W - M, y: y - 6 }, color: rule, thickness: 0.8 })
      y -= 20
      continue
    }
    if (block.kind === 'table') { renderTable(block.rows); continue }
    if (block.kind === 'image') {
      const bytes = Buffer.from(block.src.slice(block.src.indexOf(',') + 1), 'base64')
      const img = block.src.startsWith('data:image/png;') ? await doc.embedPng(bytes) : await doc.embedJpg(exactBytes(bytes))
      const fit = img.scaleToFit(Math.min(CONTENT, block.width * 0.75), Math.min(H - 2 * M, block.height * 0.75))
      ensure(fit.height)
      page.drawImage(img, { x: (W - fit.width) / 2, y: y - fit.height, ...fit })
      y -= fit.height + 12
      continue
    }
    const heading = block.kind === 'title'
    const code = block.kind === 'code'
    const quote = block.kind === 'quote'
    const list = block.kind === 'item'
    const font = heading ? emphasis : code && /^[\x20-\x7e\r\n\t]*$/.test(block.text) ? mono : normal
    const size = heading ? [22, 17, 14, 12.5, 12, 11.5][block.level - 1] : code ? 10 : 11.5
    const leading = size * (heading ? 1.45 : 1.66)
    const indent = quote ? 14 : code ? 10 : list ? Math.min(block.level, 6) * 12 : 0
    const lines = wrap(block.text, font, size, CONTENT - indent - (code ? indent : 0), code)
    if (heading && y < H - M) y -= 7
    ensure(Math.min(lines.length, 2) * leading + (heading ? 22 : 0))
    for (const line of lines) {
      ensure(leading)
      if (code || quote) page.drawRectangle({ x: M, y: y - leading, width: quote ? 2.4 : CONTENT, height: leading,
        color: quote ? rgb(0.055, 0.52, 0.5) : pale })
      if (line) page.drawText(line, { x: M + indent, y: y - size - (leading - size) * 0.3,
        color: heading ? titleInk : quote ? subdued : bodyInk, size, font })
      y -= leading
    }
    y -= list ? 3 : heading ? 7 : 10
  }

  if (ctx.options.footer === true) {
    const pages = doc.getPages()
    for (const [i, p] of pages.entries()) {
      const pageNumber = `${i + 1} / ${pages.length}`
      p.drawText(pageNumber, { x: W - M - footer.widthOfTextAtSize(pageNumber, 9), y: 27, size: 9, font: footer, color: subdued })
    }
  }
  return doc
}
