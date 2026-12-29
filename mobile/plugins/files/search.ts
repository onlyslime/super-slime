import { checkbox, number, select, textField } from '../../../src/shared/fields.js'
import { plain, sources } from '../../../src/plugins/desk/text-documents.js'
import type { MobileResult } from '../../plugin.js'
import { batch, MiB, turn } from './shared.js'
import { metadata, metadataInput, nameParts, native, sourceHint } from '../folder/metadata.js'

export async function decode(file: File, selected: string, signal: AbortSignal) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  const bom = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be'
    : bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? 'utf-8' : ''
  const labels: Record<string, string> = {
    utf8: 'utf-8', utf8bom: 'utf-8', utf16le: 'utf-16le', utf16be: 'utf-16be', windows1252: 'windows-1252',
  }
  const codec = labels[selected] ?? selected
  if (bom && codec !== 'auto' && bom !== codec) throw new Error(file.name + ' 的 BOM 与所选编码不符')
  const candidates = codec !== 'auto' ? [codec] : bom ? [bom] : ['utf-8', 'gb18030']
  for (const name of candidates) {
    let text: string
    try { text = new TextDecoder(name, { fatal: true }).decode(bytes) }
    catch { continue }
    if (text.includes('\0')) throw new Error(file.name + ' 含空字符，请检查编码或选择纯文本文件')
    return text
  }
  throw new Error(file.name + ' 无法按所选编码读取')
}

function excerpt(line: string, start: number, length: number) {
  let left = Math.max(0, start - 64), right = Math.min(line.length, start + length + 96)
  if (left && /[\uDC00-\uDFFF]/.test(line[left])) left--
  if (right < line.length && /[\uDC00-\uDFFF]/.test(line[right])) right++
  return (left ? '…' : '') + line.slice(left, right) + (right < line.length ? '…' : '')
}

export const grep = batch({
  id: 'file.grep', name: '全文搜索', description: '在多份本地文本里查找关键词，定位行号和上下文', icon: 'TextSearch',
  output: 'table', extensions: plain, keywords: ['文字查找', '内容检索', 'grep', '搜索', '文本查找'],
  fields: [
    { ...textField('query', '查找内容'), placeholder: '例如 项目编号' },
    checkbox('matchCase', '区分英文大小写'),
    number('limit', '最多显示匹配行', 100, 1, 300),
    select('from', '文件编码', sources),
  ],
  hint: '按原文逐行查找，无需转义符号。每个文件最多 2 MB，每批合计最多 12 MB。自动模式优先使用 BOM、UTF-8，再尝试 GB18030。',
  async run(ctx) {
    const phrase = String(ctx.options.query), limit = Number(ctx.options.limit)
    if (phrase.length > 192 || /[\r\n\u2028\u2029]/u.test(phrase)) throw new Error('查找内容请使用单行文字，最多 192 个字符')
    // Escape the entire literal. No user-supplied regular expression is evaluated.
    const pattern = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ctx.options.matchCase ? 'u' : 'iu')
    const rows: NonNullable<MobileResult['table']>['rows'] = []
    let truncated = false
    outer: for (const [i, file] of ctx.files.entries()) {
      const report = (fraction: number) => ctx.progress((i + fraction) / ctx.files.length, '查找 · ' + file.name)
      report(0)
      const text = await decode(file, String(ctx.options.from), ctx.signal)
      const breaks = /\r\n|[\r\n\u2028\u2029]/gu
      let at = 0, line = 1
      for (;;) {
        const end = breaks.exec(text)
        const value = text.slice(at, end?.index ?? text.length)
        const hit = pattern.exec(value)
        if (hit) {
          if (rows.length === limit) { truncated = true; break outer }
          rows.push([file.name, line, excerpt(value, hit.index, hit[0].length)])
        }
        if (!end) break
        at = breaks.lastIndex
        if (++line % 16384 === 0) {
          report(at / text.length)
          await turn(ctx.signal)
        }
      }
      report(1)
    }
    return {
      table: { columns: ['文件名', '行号', '匹配行片段'], rows },
      summary: truncated ? `仅显示前 ${rows.length} 条匹配行，已停止搜索` : `检查 ${ctx.files.length} 个文件 · ${rows.length} 条匹配行`,
    }
  },
}, 12, 2)

export function size(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < MiB) return (bytes / 1024).toFixed(1) + ' KB'
  if (bytes < 1024 * MiB) return (bytes / MiB).toFixed(2) + ' MB'
  return (bytes / (1024 * MiB)).toFixed(2) + ' GB'
}

export const large = batch({
  id: 'file.large', name: '大文件分析', icon: 'FileChartColumn', ...metadataInput,
  description: native ? '按大小统计本机目录或所选文件，查看占比' : '按体积排序，查看选中文件或同类文件占比',
  output: 'table', keywords: ['大小', '空间', '容量', '分类', 'large'],
  fields: [
    select('mode', '显示方式', [['files', '逐个文件'], ['ext', '按扩展名汇总']]),
    number('minMiB', '最小体积（MB）', 0, 0, 1048576, .1),
    number('limit', '最多显示项目', 100, 1, 256),
  ],
  hint: sourceHint + '先按单个文件的体积筛选，再排序或汇总。占比按筛选前全部已知大小计算。' + (native ? '大小未知的文件单独计数。' : ''),
  async run(ctx) {
    const { files, directory, warning, step } = await metadata(ctx)
    const grouped = ctx.options.mode === 'ext'
    const entries: { label: string; bytes: bigint; count: number }[] = []
    const groups = new Map<string, typeof entries[number]>()
    const threshold = Number(ctx.options.minMiB) * MiB
    let total = 0n, matched = 0, unknown = 0
    for (const [i, file] of files.entries()) {
      if (i && i % 64 === 0) await step(i, '统计文件大小')
      if (file.bytes === null) { unknown++; continue }
      const bytes = BigInt(file.bytes)
      total += bytes
      if (file.bytes < threshold) continue
      matched++
      if (!grouped) {
        entries.push({ label: file.path, bytes, count: 1 })
        continue
      }
      const label = nameParts(file.name).ext || '无扩展名'
      const entry = groups.get(label) ?? { label, bytes: 0n, count: 0 }
      entry.count++
      entry.bytes += bytes
      groups.set(label, entry)
    }
    if (grouped) entries.push(...groups.values())
    const order = new Intl.Collator('zh-CN', { numeric: true })
    entries.sort((a, b) => Number(b.bytes - a.bytes) || order.compare(a.label, b.label))
    const limit = Number(ctx.options.limit), capped = entries.length > limit
    const scope = [warning && '部分结果', unknown && '仅统计已知大小', directory && capped && `前 ${limit} 项`].filter(Boolean).join(' · ')
    const rows = entries.slice(0, limit).map(e => [
      e.label, ...(grouped ? [e.count] : []), size(Number(e.bytes)),
      e.bytes <= Number.MAX_SAFE_INTEGER ? Number(e.bytes) : e.bytes.toString(),
      total ? (100 * Number(e.bytes) / Number(total)).toFixed(2) + '%' : '—', ...(scope ? [scope] : []),
    ])
    const columns = [...(grouped ? ['扩展名', '数量'] : [directory ? '相对路径' : '文件名']),
      '体积', '字节数', '占比', ...(scope ? ['范围'] : [])]
    return {
      table: { columns, rows },
      summary: [`${directory ? '本机目录' : '共'} ${files.length} 份`,
        files.length && unknown === files.length ? '大小全部未知' : '已知合计 ' + size(Number(total)),
        unknown && `跳过 ${unknown} 个大小未知的文件`, `${matched} 份符合条件`,
        capped ? `仅列前 ${limit} 项，共 ${entries.length} 项` : `显示 ${rows.length} 项`, warning].filter(Boolean).join(' · '),
    }
  },
})
