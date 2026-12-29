import { select } from '../../src/shared/fields.js'
import type { MobileContext, MobileOutput, MobileTool } from '../plugin.js'
import { batch, extension, MiB, turn, unique } from './files/shared.js'
import { check, fromText, plain, validText, type Block } from './office/model.js'

const extensions = ['md', 'markdown', 'htm', 'html', 'txt', 'docx']
const encoding = select('encoding', '文本文件编码', [
  ['auto', '自动检测'], ['utf8', 'UTF-8'], ['gb18030', 'GB18030 / GBK'],
  ['utf16le', 'UTF-16 LE'], ['utf16be', 'UTF-16 BE'], ['big5', 'Big5'],
])
const target = select('target', '目标格式', [
  ['docx', 'Word (.docx)'], ['html', 'HTML 网页'], ['md', 'Markdown'], ['txt', '纯文本'],
  ['pdf', 'PDF（图像型，文字不可选择）'],
])
const showIf = { key: 'target', value: 'pdf' }
const paper = { ...select('paper', '纸张', [['a4', 'A4'], ['letter', 'Letter（美式信纸）']]), showIf }
const orientation = { ...select('orientation', '页面方向', [['portrait', '纵向'], ['landscape', '横向']]), showIf }

async function decode(file: File, encoding: string, pageBreaks: boolean) {
  if (file.size > MiB) throw new Error('单份文本、网页或 Markdown 最多 1 MB')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
    : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 'utf-8' : ''
  const names: Record<string, string> = { utf8: 'utf-8', utf16le: 'utf-16le', utf16be: 'utf-16be' }
  const selected = names[encoding] ?? encoding
  if (bom && selected !== 'auto' && selected !== bom) throw new Error('所选编码与文本文件标记不符')
  const codecs = selected === 'auto' ? (bom ? [bom] : ['utf-8', 'gb18030']) : [selected]
  for (const name of codecs) {
    let text: string
    try { text = new TextDecoder(name, { fatal: true }).decode(bytes) }
    catch { continue }
    validText(pageBreaks ? text.replaceAll('\f', '\n') : text)
    if (text.length > 300000) throw new Error('单份源文本最多 30 万字符')
    return text.replace(/\r\n?/g, '\n')
  }
  throw new Error('无法解码文本，请手动选择正确的编码')
}

async function read(ctx: MobileContext, file: File, report: (value: number) => void) {
  if (!file.size) throw new Error('不能处理空文件')
  const format = extension(file)
  if (format === 'docx') return (await import('./office/read-word.js')).readWord(ctx, file, report)
  const text = await decode(file, String(ctx.options.encoding), format === 'txt' && ctx.options.target === 'pdf')
  ctx.signal.throwIfAborted()
  return format === 'txt' ? fromText(text) : (await import('./office/read-markup.js')).readMarkup(text, ['md', 'markdown'].includes(format))
}

async function write(blocks: Block[], format: string, signal: AbortSignal) {
  if (format === 'docx') return (await import('./office/write-word.js')).writeWord(blocks, signal)
  if (format === 'txt') return new Blob([plain(blocks)], { type: 'text/plain;charset=utf-8' })
  const { webpage, markdown } = await import('./office/write-markup.js')
  if (format === 'html') return new Blob([webpage(blocks)], { type: 'text/html;charset=utf-8' })
  return new Blob([await markdown(blocks)], { type: 'text/markdown;charset=utf-8' })
}

async function convert(ctx: MobileContext, extract = false) {
  const format = extract ? 'txt' : String(ctx.options.target)
  const outputs: MobileOutput[] = []
  const allocate = unique(ctx.files)
  let total = 0, text: string | undefined
  for (const [index, file] of ctx.files.entries()) {
    const report = (n: number, label = '读取正文') => {
      ctx.progress((index + n) / ctx.files.length, label + ' · ' + file.name)
    }
    try {
      report(0)
      const blocks = check(await read(ctx, file, v => report(v * .6, '校验 Word 内容')), format === 'pdf')
      report(.68, '整理段落与表格')
      await turn(ctx.signal)
      report(.76, '生成副本')
      const blob = format === 'pdf'
        ? await (await import('./office/write-pdf.js')).writePdf(blocks, ctx, (n, label) => report(.76 + .23 * n, label))
        : await write(blocks, format, ctx.signal)
      total += blob.size
      if (format === 'pdf') {
        if (total > 32 * MiB) throw new Error('PDF 合计超过 32 MB，请分批转换')
      } else if (blob.size > 4 * MiB || total > 12 * MiB) throw new Error('输出超过单份 4 MB 或合计 12 MB，请分批转换')
      if (extract && ctx.files.length === 1 && blob.size <= 120000) {
        const preview = await blob.text()
        if (preview.length <= 40000) text = preview
      }
      const stem = file.name.replace(/\.[^.]+$/, '') || '文档'
      outputs.push({ name: allocate(stem + (extract ? '_正文.' : '_转换.') + format), blob })
      report(1, '副本已生成')
      await turn(ctx.signal)
    } catch (error) {
      ctx.signal.throwIfAborted()
      throw new Error(file.name + ' · ' + (error instanceof Error ? error.message : '无法处理此文档'))
    }
  }
  const note = format === 'pdf' ? '图像型 PDF，文字不可选择或搜索' : '仅保留正文与基础结构'
  return { outputs, text, summary: `已生成 ${outputs.length} 份 ${format.toUpperCase()} 副本 · ${note}` }
}

const limits = '每批最多 6 份、合计 8 MB，单份 DOCX 最多 3 MB，其余 1 MB。'
const tools: MobileTool[] = [
  {
    ...batch({
      id: 'document.convert', name: '文档格式转换', icon: 'FileType',
      description: '批量互转 Word、Markdown、HTML 和纯文本，也可导出图像型 PDF',
      keywords: ['markdown to word', 'html', 'md', 'docx', '导出', '转换器', '文档重排', 'Word 转 PDF', 'Markdown 转 PDF'],
      extensions, maxFiles: 6, produces: ['docx', 'html', 'md', 'txt', 'pdf'], fields: [target, paper, orientation, encoding],
      hint: '按标题、正文、列表和简单表格重排，链接只留文字。忽略图片、页眉页脚、批注和原版式。图像型 PDF 文字不可选择或搜索，每份最多 6 万字符、48 页。' + limits,
      run: ctx => convert(ctx),
    }, 8, 3), category: 'document',
  },
  {
    ...batch({
      id: 'document.extract', name: '文档提取正文', icon: 'FileText',
      description: '从 Word、网页、Markdown 和文本提取 UTF-8 纯文本',
      keywords: ['文档提取文字', 'txt', 'extract text', '文字提取', 'docx', '正文'],
      extensions, maxFiles: 6, produces: ['txt'], fields: [encoding],
      hint: '每份文档生成一份文本。仅读取普通 DOCX 正文，忽略图片、页眉页脚和批注。表格以制表符分列。' + limits,
      run: ctx => convert(ctx, true),
    }, 8, 3), category: 'document',
  },
]
export default tools
