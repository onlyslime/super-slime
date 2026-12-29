import {
  bibliographyTool, bibtexTool, decodeBibliography, maxBibliographyBytes, maxBibliographyEntries,
  organizeBibliography, parseBibliography, type RecordInfo,
} from '../../src/shared/bibliography.js'
import type { Options } from '../../src/shared/plugin.js'
import type { MobileContext, MobileResult, MobileTool } from '../plugin.js'

const maxFiles = bibliographyTool.maxFiles
const formats = { bib: 'text/plain', txt: 'text/plain', json: 'application/json' }

function optionsFor(values: Options): Options {
  const options: Options = {}
  for (const field of bibtexTool.fields) {
    const value = values[field.key] ?? field.default
    if (typeof value !== 'string' || (field.choices && !field.choices.some(choice => choice.value === value))) {
      throw new Error(`请检查「${field.label}」的取值`)
    }
    if (field.key === 'query' && value.trim().length > 256) throw new Error('筛选关键词不能超过 256 个字符')
    options[field.key] = value
  }
  return options
}

function validateFiles(files: File[]) {
  if (!files.length || files.length > maxFiles) throw new Error(`请选择 1 至 ${maxFiles} 个文献库`)
  let total = 0
  for (const file of files) {
    if (!/\.(?:bib|bibtex)$/i.test(file.name)) throw new Error('请选择 .bib 或 .bibtex 文献库')
    if (!file.size) throw new Error('文献库为空，请检查选择的文件')
    total += file.size
    if (total > maxBibliographyBytes) throw new Error('文献库总输入超过 2 MB，请分批整理')
  }
}

async function organize(ctx: MobileContext, fromFiles: boolean): Promise<MobileResult> {
  const { signal, files, progress } = ctx
  signal.throwIfAborted()
  const options = optionsFor(ctx.options)
  if (fromFiles) validateFiles(files)
  // Allow the WebView to render progress and handle cancellation between
  // synchronous Citation.js calls. Read one selected file at a time.
  const checkpoint = async (fraction: number, message: string) => {
    signal.throwIfAborted()
    progress(fraction, message)
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
  }
  const entries: RecordInfo[] = []
  for (let i = 0, count = fromFiles ? files.length : 1; i < count; i++) {
    await checkpoint(0.8 * i / count, fromFiles ? `读取第 ${i + 1}/${count} 个文献库` : '解析 BibTeX')
    try {
      let text = ctx.text
      if (fromFiles) {
        const bytes = new Uint8Array(await files[i].arrayBuffer())
        signal.throwIfAborted()
        if (bytes.byteLength !== files[i].size) throw new Error('文件长度发生变化，请重新选择')
        text = decodeBibliography(bytes)
      }
      if (text.includes('\0')) throw new Error('请输入 UTF-8 编码的 BibTeX 文本')
      entries.push(...await parseBibliography(text))
      if (entries.length > maxBibliographyEntries) throw new Error('每批最多整理 1000 条文献')
    } catch (error) {
      signal.throwIfAborted()
      if (!fromFiles) throw error
      const detail = error instanceof Error && !(error instanceof DOMException) ? error.message : '文件不可读取，请重新选择'
      throw new Error(`第 ${i + 1} 个文献库 · ${detail}`)
    }
  }
  await checkpoint(0.82, '筛选与整理文献')
  const { text, table, summary } = organizeBibliography(entries, options)
  await checkpoint(0.96, '准备导出')
  const format = options.format as keyof typeof formats
  const blob = new Blob([text, '\n'], { type: formats[format] + ';charset=utf-8' })
  const outputs = [{ name: `整理后的文献.${format}`, blob }]
  progress(1, summary)
  signal.throwIfAborted()
  return fromFiles ? { table, summary, outputs } : { table, summary, outputs, text }
}

const tools: MobileTool[] = [
  { ...bibtexTool, version: '1.0.0', run: ctx => organize(ctx, false) },
  {
    ...bibliographyTool, version: '1.0.0', hint: `最多合并 ${maxFiles} 个 UTF-8 文件。` + bibliographyTool.hint,
    run: ctx => organize(ctx, true),
  },
]
export default tools
