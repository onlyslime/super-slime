// Only text and bounded semantic structure can pass between the input and output adapters.
export const bold = 1, italic = 2, strike = 4, code = 8, underline = 16
export interface Run { text: string; style: number }
export interface Paragraph {
  kind: 'p' | 'heading' | 'quote' | 'li' | 'code'
  runs: Run[]
  level?: number
  pageBefore?: boolean
  ordered?: boolean
  index?: number
}
export interface Table { kind: 'table'; rows: Run[][][]; header: boolean }
export type Block = Paragraph | Table

export function append(runs: Run[], text: string, style = 0) {
  if (!text) return
  const last = runs.at(-1)
  if (last && last.style === style) last.text += text
  else runs.push({ text, style })
}

export function validText(value: string) {
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF\p{Cs}]/u.test(value)) {
    throw new Error('发现不支持的控制字符，请检查文本编码和文件格式')
  }
}

export function check(blocks: Block[], pdf = false) {
  if (blocks.length > 5000) throw new Error('段落超过 5,000 个，请拆分文档')
  let length = 0, count = 0, cells = 0, breaks = 0, visible = false
  const visit = (runs: Run[]) => {
    for (const run of runs) {
      validText(pdf ? run.text.replaceAll('\f', '\n') : run.text)
      length += run.text.length
      for (let i = 0; i < run.text.length; i++) {
        if (run.text[i] === '\n' || run.text[i] === '\t' || run.text[i] === '\f') breaks++
      }
      visible ||= Boolean(run.text.trim())
      if (pdf && length > 60000) throw new Error('单份 PDF 正文最多 6 万字符，请拆分文档')
      if (length > 300000 || ++count > 24000 || breaks > 24000) {
        throw new Error('正文超过 30 万字符，或格式片段、制表符和换行过多，请拆分文档')
      }
    }
  }
  for (const block of blocks) {
    if (block.kind !== 'table') visit(block.runs)
    else for (const row of block.rows) {
      if (block.rows.length > 500 || row.length > 32 || (cells += row.length) > 4096) {
        throw new Error('单张表格最多 500 行、32 列，每份文档合计最多 4,096 个单元格')
      }
      row.forEach(visit)
    }
  }
  if (!visible) throw new Error('没有找到可提取的正文，图片和扫描件请先识别文字')
  return blocks
}

export function fromText(text: string): Block[] {
  if (text.split('\n', 5001).length > 5000) throw new Error('文本超过 5,000 行，请拆分文档')
  return text.split('\n').map(value => ({ kind: 'p', runs: [{ text: value, style: 0 }] }))
}

export const joinRuns = (runs: Run[]) => runs.map(r => r.text).join('')
export const listLabel = (block: Paragraph) => block.kind !== 'li' ? '' : block.ordered ? `${block.index}. ` : '• '
export function plain(blocks: Block[]) {
  return blocks.map(block => block.kind === 'table'
    ? block.rows.map(row => row.map(cell => joinRuns(cell).replace(/[\n\t]/g, ' ')).join('\t')).join('\n')
    : listLabel(block) + joinRuns(block.runs)
  ).join('\n')
}

export function escapeText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
