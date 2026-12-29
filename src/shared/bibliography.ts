import type { CSL } from '@citation-js/core'
import type { Options, Tool } from './plugin.js'
import { select, textField } from './fields.js'

// Shared by the desktop and WebView adapters. Keep platform-specific I/O out.
export const maxBibliographyBytes = 2 * 1024 ** 2
export const maxBibliographyEntries = 1000
const maxOutputBytes = 8 * 1024 ** 2
const byteLength = (text: string) => new TextEncoder().encode(text).length

interface BibEntry {
  type: string
  label: string
  properties: Record<string, string | number>
}
export interface RecordInfo {
  raw: BibEntry
  csl: CSL
  title: string
  author: string
  doi: string
  year: string
}

const fields = [
  { ...textField('query', '筛选关键词', '', false), placeholder: '按标题、作者、年份、引用键或 DOI 筛选' },
  select('sort', '排序方式', [['source', '按输入顺序'], ['year', '按年份从新到旧'], ['title', '按标题'], ['key', '按引用键']]),
  select('dedup', '去重规则', [['none', '保留全部'], ['key', '引用键相同'], ['doi', 'DOI 相同，缺失时按引用键']]),
  select('format', '整理结果', [['bib', 'BibTeX'], ['json', 'CSL JSON'], ['txt', '引用键列表']]),
]
const hint = '仅本地解析，不访问 DOI 和链接。去重保留首条，支持 1000 条文献和 2 MB 的总输入。导出会重排格式，注释与宏不保留。'

function checkInput(text: string) {
  if (text.length > maxBibliographyBytes || byteLength(text) > maxBibliographyBytes) throw new Error('BibTeX 输入超过 2 MB，请分批整理')
  if (!/@[a-z][a-z0-9_:-]*\s*[{(]/i.test(text)) throw new Error('请输入 BibTeX 条目，例如 @article{...}')
  if (/@\s*(string|preamble)\s*[{(]/i.test(text)) throw new Error('请先将 @string 或 @preamble 展开为普通字段')
  if ((text.match(/@[A-Za-z][\w:-]*\s*[{(]/g) ?? []).length > 1100) throw new Error('文献条目过多，请分批整理')
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '{' && ++depth > 48) throw new Error('BibTeX 大括号嵌套过深')
    if (text[i] === '}') depth = Math.max(0, depth - 1)
  }
}

export async function parseBibliography(text: string): Promise<RecordInfo[]> {
  checkInput(text)
  // esbuild's split CommonJS chunk exposes only default, while Node also synthesizes named exports.
  const citation = await import('@citation-js/core')
  const { plugins } = (citation as unknown as { default?: typeof citation }).default ?? citation
  await import('@citation-js/plugin-bibtex')
  let raw: BibEntry[], parsed: CSL[]
  try {
    // Use named synchronous parsers exclusively. The generic input detector can resolve URLs.
    const entries = plugins.input.data(text, '@bibtex/text')
    raw = entries
    if (!raw.length || raw.length > maxBibliographyEntries) throw new RangeError('文献数量需在 1 到 1000 条之间')
    for (const entry of raw) {
      if (!entry.label || /[\s,={}()"\\]/.test(entry.label) || entry.label.length > 200) throw new RangeError('请检查文献引用键')
      const values = Object.values(entry.properties)
      if (values.length > 128 || values.some(v => typeof v !== 'string' && typeof v !== 'number')) throw new RangeError('文献字段过多或含有不支持的值')
    }
    // The 0.9.0 declarations give the raw-entry type for both stages, but the second stage returns CSL.
    parsed = plugins.input.data(structuredClone(entries), '@bibtex/entries+list') as unknown as CSL[]
    if (parsed.length !== raw.length) throw new Error('记录数量不符')
  } catch (e) {
    if (e instanceof RangeError && /^[\u4e00-\u9fff]/.test(e.message)) throw e
    const line = /at line (\d+)/i.exec((e as Error).message)?.[1]
    throw new Error('BibTeX 格式有误，请检查' + (line ? `第 ${line} 行的` : '') + '引用键、括号、字段和逗号')
  }
  return raw.map((entry, i) => {
    const csl = parsed[i], fields = entry.properties
    const doi = String(fields.doi ?? csl.DOI ?? '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
    const title = String(csl.title ?? fields.title ?? '').replace(/<\/?(?:i|b|sub|sup|span)(?: [^>]*)?>/g, '')
    const author = String(fields.author ?? fields.editor ?? '').replace(/\s+and\s+/gi, ' · ')
    const year = String(fields.year ?? csl.issued?.['date-parts']?.[0]?.[0] ?? '')
    return { raw: entry, csl, title, author, year, doi }
  })
}

// Preserve arbitrary parsed fields and Unicode. CSL conversion strips custom fields in Citation.js 0.9.0.
function serialize(entry: BibEntry) {
  const fields = Object.entries(entry.properties).map(([key, value]) => `  ${key} = {${value}}`)
  return `@${entry.type}{${entry.label},\n${fields.join(',\n')}\n}`
}

export function decodeBibliography(bytes: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new Error('文献库请使用 UTF-8 编码') }
}

export function organizeBibliography(entries: RecordInfo[], options: Options) {
  const query = String(options.query ?? '').trim().toLowerCase()
  if (query.length > 256) throw new Error('筛选关键词应少于 256 个字符')
  const seen = new Set<string>()
  let duplicates = 0
  const filtered = entries.filter(item => {
    if (query && ![item.title, item.author, item.year, item.doi, item.raw.label].some(v => v.toLowerCase().includes(query))) return false
    if (options.dedup === 'none') return true
    const key = options.dedup === 'doi' && item.doi ? 'doi:' + item.doi.toLowerCase() : 'key:' + item.raw.label
    if (seen.has(key)) { duplicates++; return false }
    seen.add(key)
    return true
  })
  if (!filtered.length) throw new Error('没有匹配的文献，请调整筛选条件')
  const collator = new Intl.Collator('zh-CN', { numeric: true })
  if (options.sort === 'year') filtered.sort((a, b) => collator.compare(b.year, a.year))
  if (options.sort === 'title') filtered.sort((a, b) => collator.compare(a.title, b.title))
  if (options.sort === 'key') filtered.sort((a, b) => collator.compare(a.raw.label, b.raw.label))
  const format = options.format
  const text = format === 'json' ? JSON.stringify(filtered.map(e => e.csl), null, 2)
    : format === 'txt' ? filtered.map(e => e.raw.label).join('\n') : filtered.map(e => serialize(e.raw)).join('\n\n')
  if (text.length > maxOutputBytes || byteLength(text) > maxOutputBytes) throw new Error('导出内容过大，请分批整理')
  const limit = 200
  const table = {
    columns: ['引用键', '年份', '标题', '作者或编者', 'DOI'],
    rows: filtered.slice(0, limit).map(e => [e.raw.label, e.year, e.title, e.author, e.doi].map(s => s.slice(0, 2048))),
  }
  const repeated = filtered.length - new Set(filtered.map(e => e.raw.label)).size
  const summary = `保留 ${filtered.length}/${entries.length} 条文献 · 去重 ${duplicates} 条` +
    (repeated ? ` · ${repeated} 个重复引用键待核对` : '') + (filtered.length > limit ? ' · 预览前 200 条' : '')
  return { table, text, summary }
}

export const bibtexTool = {
  category: 'science',
  id: 'science.bibtex', name: 'BibTeX 文献整理', icon: 'BookMarked',
  description: '粘贴 BibTeX，按题名和作者检索、按 DOI 去重',
  keywords: ['参考文献', 'bib', '引用键', '文献管理', '论文', 'CSL'],
  input: 'text', output: 'text', fields, hint, placeholder: '粘贴一个或多个 BibTeX 条目',
  sample: '@article{chen2025,\n  title = {植物生长观测记录},\n  author = {陈, 林},\n  year = {2025}\n}',
} satisfies Tool

export const bibliographyTool = {
  category: 'science',
  id: 'science.bibliography', name: '合并文献库', icon: 'LibraryBig',
  description: '合并多个 .bib 文件，导出 BibTeX、CSL JSON 或引用键',
  keywords: ['参考文献', 'BibTeX', '合并', '去重', '文献管理', 'bib', 'CSL'],
  input: 'files', output: 'files', extensions: ['bib', 'bibtex'], maxFiles: 24,
  produces: ['bib', 'json', 'txt'], fields, hint,
} satisfies Tool
