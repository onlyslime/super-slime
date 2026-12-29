import { turn } from '../files/shared.js'
import { bold, code, italic, listLabel, strike, underline, type Block, type Paragraph, type Run, type Table } from './model.js'

// Coordinates use canvas pixels at 144 dpi. Plan before encoding any page so a
// layout that exceeds the limit cannot produce a plausible-looking partial file.
export type Page = (() => void)[]
type Fragment = { text: string; font: string; style: number; width: number }
type Line = { fragments: Fragment[]; visible: boolean; pageAfter?: boolean }
type Row = { cells: Line[][]; lines: number }
const margin = 76, maxPages = 48
const pad = 11, cellLine = 31, cellSize = 19
const visible = /[^\s\p{Cf}\p{Mn}\p{Me}\p{Default_Ignorable_Code_Point}\u2800]/u
const sans = '"Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif'
const font = (style: number, size: number) =>
  `${style & italic ? 'italic ' : ''}${style & bold ? 700 : 400} ${size}px ${style & code ? 'monospace, ' : ''}${sans}`

// Keep common CJK closing punctuation with its preceding word and opening
// brackets with their content. Unit symbols and negative signs follow suit.
function* tokens(words: Intl.Segmenter, value: string) {
  let pending = ''
  for (const { segment } of words.segment(value)) {
    if (pending && pending.length + segment.length <= 384 &&
      (/^[、。，．；：！？’”」』》〉）］｝…％℃°!%,.:;?\])}]/u.test(segment) ||
        /[（［｛《〈「『‘“[({]$/u.test(pending) || (/^[-−+]$/.test(pending) && /^\d/.test(segment)))) {
      pending += segment
    } else {
      if (pending) yield pending
      pending = segment
    }
  }
  if (pending) yield pending
}

class Layout {
  private readonly words = new Intl.Segmenter('zh-CN', { granularity: 'word' })
  private readonly glyphs = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
  private readonly pages: Page[] = []
  private page: Page = []
  private y = margin
  private readonly width: number
  private readonly bottom: number
  private work = 0

  constructor(private g: CanvasRenderingContext2D, private signal: AbortSignal) {
    this.width = g.canvas.width - 2 * margin
    this.bottom = g.canvas.height - margin
  }

  private finish() {
    if (!this.page.length) return
    if (this.pages.length >= maxPages) throw new Error(`重排后超过 ${maxPages} 页，请拆分文档`)
    this.pages.push(this.page)
    this.page = []
    this.y = margin
  }

  // Whitespace can push the next content to a new page, but never allocates one.
  private space(height: number) {
    if (this.page.length) this.y = Math.min(this.y + height, this.bottom)
  }

  private async wrap(runs: Run[], room: number, size: number, base: number) {
    const lines: Line[] = []
    let current: Line = { fragments: [], visible: false }, width = 0
    const flush = (pageAfter = false) => {
      current.pageAfter = pageAfter
      lines.push(current)
      current = { fragments: [], visible: false }
      width = 0
    }

    for (const run of runs) {
      const style = base | run.style
      const face = this.g.font = font(style, size)
      // Measure the same shaped string that fillText will draw. Word boundaries
      // protect most Latin and Chinese words. Oversize words wrap by grapheme.
      const add = (part: string): boolean => {
        const prev = current.fragments.at(-1)
        const merge = prev && prev.style === style && prev.text.length + part.length <= 384
        const text = merge ? prev.text + part : part
        const measured = this.g.measureText(text).width
        const next = width + measured - (merge ? prev.width : 0)
        if (next > room || !Number.isFinite(next)) return false
        if (merge) {
          prev.text = text
          prev.width = measured
        } else {
          current.fragments.push({ text, width: measured, font: face, style })
        }
        current.visible ||= visible.test(part)
        width = next
        return true
      }
      const normalized = run.text.replaceAll('\t', '    ').replace(/\r\n?|[\u2028\u2029]/g, '\n')
      for (const part of normalized.split(/([\n\f])/)) {
        if (part === '\n' || part === '\f') {
          flush(part === '\f')
          if (++this.work % 1024 === 0) await turn(this.signal)
          continue
        }
        for (const segment of tokens(this.words, part)) {
          if (++this.work % 1024 === 0) await turn(this.signal)
          if (segment.length <= 384 && add(segment)) continue
          if (segment.length <= 384 && this.g.measureText(segment).width <= room) {
            flush()
            if (add(segment)) continue
          }
          for (const glyph of this.glyphs.segment(segment)) {
            if (++this.work % 1024 === 0) await turn(this.signal)
            if (glyph.segment.length > 384) throw new Error('组合字符过长，请简化文档')
            if (add(glyph.segment)) continue
            if (width) flush()
            if (!add(glyph.segment)) throw new Error('字符超过可用列宽，请尝试横向纸张或减少列数')
          }
        }
      }
    }
    if (current.fragments.length || !lines.at(-1)?.pageAfter) flush()
    return lines
  }

  private ink(line: Line, x: number, y: number, size: number, height: number, color: string) {
    const { g } = this
    const baseline = y + Math.round((height + size * .7) / 2)
    for (const f of line.fragments) {
      if (f.style & code) {
        g.fillStyle = '#eef2f6'
        g.fillRect(x, y + 1, f.width, height - 2)
      }
      g.font = f.font
      g.fillStyle = color
      g.fillText(f.text, x, baseline)
      if (f.style & underline) g.fillRect(x, baseline + 3, f.width, 1.5)
      if (f.style & strike) g.fillRect(x, baseline - size * .32, f.width, 1.5)
      x += f.width
    }
  }

  private async paragraph(block: Paragraph) {
    const heading = block.kind === 'heading', quote = block.kind === 'quote'
    const size = heading ? [38, 32, 28, 26, 24, 22][(block.level ?? 1) - 1] : block.kind === 'code' ? 20 : 22
    const height = Math.ceil(size * 1.55)
    const base = heading ? bold : block.kind === 'code' ? code : 0
    const label = listLabel(block)
    this.g.font = font(0, size)
    const indent = label ? Math.ceil(this.g.measureText(label).width) + 8 : quote ? 25 : 0
    const lines = await this.wrap(block.runs, this.width - indent, size, base)
    if (block.pageBefore) this.finish()
    if (heading) this.space(16)
    let first = true
    for (const line of lines) {
      if (line.visible) {
        // Leave room for at least one body line below a heading where possible.
        if (this.y + height + (heading && first ? 36 : 0) > this.bottom) this.finish()
        const y = this.y, marker = first && label
        this.page.push(() => {
          if (quote) {
            this.g.fillStyle = '#84a5b0'
            this.g.fillRect(margin, y, 5, height)
          }
          if (marker) {
            this.g.font = font(0, size)
            this.g.fillStyle = '#1b505a'
            this.g.fillText(marker, margin, y + Math.round((height + size * .7) / 2))
          }
          this.ink(line, margin + indent, y, size, height, heading ? '#164451' : quote ? '#43616a' : '#17252c')
        })
        first = false
      }
      this.space(height)
      if (line.pageAfter) this.finish()
    }
    this.space(block.kind === 'li' ? 4 : 9)
  }

  private async table(table: Table) {
    const columns = Math.max(0, ...table.rows.map(row => row.length))
    if (!columns) return
    const minimum = 2 * pad + 3 * cellSize
    const limit = Math.floor(this.width / minimum)
    if (columns > limit) throw new Error(`当前纸张最多容纳 ${limit} 列，请横向导出或拆分表格`)
    // Give wider columns more room without letting a long cell starve its neighbours.
    const weights = Array<number>(columns).fill(cellSize)
    this.g.font = font(0, cellSize)
    for (const row of table.rows) {
      for (const [i, cell] of row.entries()) {
        const sample = cell.map(run => run.text).join('')
        const width = sample.length > 128 ? this.width : this.g.measureText(sample).width
        weights[i] = Math.max(weights[i], Math.min(width, this.width))
      }
    }
    const total = weights.reduce((sum, length) => sum + Math.sqrt(length), 0)
    const sizes = weights.map(length => minimum + (this.width - columns * minimum) * Math.sqrt(length) / total)
    const prepare = async (cells: Run[][], header = false): Promise<Row> => {
      const rows: Line[][] = []
      for (const [i, cell] of cells.entries()) rows.push(await this.wrap(cell, sizes[i] - 2 * pad, cellSize, header ? bold : 0))
      return { cells: rows, lines: Math.max(1, ...rows.map(col => col.length)) }
    }
    const place = (row: Row, start: number, count: number, header: boolean) => {
      const y = this.y, height = 2 * pad + count * cellLine
      this.page.push(() => {
        const { g } = this
        if (header) {
          g.fillStyle = '#e6eff2'
          g.fillRect(margin, y, this.width, height)
        }
        g.strokeStyle = '#96aeb6'
        g.lineWidth = 1.5
        let x = margin
        for (const [col, width] of sizes.entries()) {
          g.strokeRect(x, y, width, height)
          const cell = row.cells[col]
          for (let i = start; cell && i < start + count && i < cell.length; i++) {
            this.ink(cell[i], x + pad, y + pad + (i - start) * cellLine, cellSize, cellLine, '#142f39')
          }
          x += width
        }
      })
      this.y += height
    }

    const head = table.header && table.rows.length > 1 ? await prepare(table.rows[0], true) : undefined
    const headHeight = head ? 2 * pad + head.lines * cellLine : 0
    const max = Math.floor((this.bottom - margin - headHeight - 2 * pad) / cellLine)
    if (max < 1) throw new Error('表头过高，无法在同一页放入正文，请简化表头')
    this.space(8)
    let needHead = !!head
    for (let i = head ? 1 : 0; i < table.rows.length; i++) {
      if (i % 16 === 0) await turn(this.signal)
      const header = i === 0 && table.header
      const row = await prepare(table.rows[i], header)
      for (let start = 0; start < row.lines;) {
        // Move rows as a unit whenever they fit on a fresh page. A single
        // oversized row continues in corresponding line ranges across columns.
        const free = this.bottom - this.y - (needHead ? headHeight : 0)
        const capacity = Math.floor((free - 2 * pad) / cellLine)
        const remaining = row.lines - start
        if (capacity < Math.min(remaining, max)) {
          this.finish()
          needHead = !!head
          continue
        }
        if (head && needHead) place(head, 0, head.lines, true)
        needHead = false
        const count = Math.min(remaining, capacity)
        place(row, start, count, header)
        start += count
      }
    }
    this.space(16)
  }

  async arrange(blocks: Block[], report: (fraction: number) => void) {
    for (const [i, block] of blocks.entries()) {
      if (i % 24 === 0) {
        report(i / blocks.length)
        await turn(this.signal)
      }
      if (block.kind === 'table') await this.table(block)
      else await this.paragraph(block)
    }
    this.finish()
    if (!this.pages.length) throw new Error('没有可排版的可见文字')
    return this.pages
  }
}

export function paginate(blocks: Block[], g: CanvasRenderingContext2D, signal: AbortSignal, report: (fraction: number) => void) {
  if (!globalThis.Intl?.Segmenter) throw new Error('此系统缺少文字分段支持，请更新 Android System WebView')
  return new Layout(g, signal).arrange(blocks, report)
}
