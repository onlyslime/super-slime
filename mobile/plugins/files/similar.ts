import Fuse from 'fuse.js'
import { number, select } from '../../../src/shared/fields.js'
import { plain, sources } from '../../../src/plugins/desk/text-documents.js'
import type { MobileContext } from '../../plugin.js'
import { batch, turn } from './shared.js'
import { decode, size } from './search.js'
import { parts } from './organize.js'

type Match = { file: File; index: number; score: number }

function stem(file: File) {
  const value = parts(file).base.trim().toLowerCase()
  if (!value || value.length > 512) throw new Error('请检查文件主名，长度应为 1 至 512 个字符')
  return value
}

// A short name contained in a longer one has an almost perfect one-way Fuse
// score. Compare both directions to account for extra words in either name.
function names(left: string, right: string) {
  if (left === right) return 1
  const options = { threshold: 1, ignoreLocation: true }
  const forward = Fuse.match(left, right, options)
  const reverse = Fuse.match(right, left, options)
  return 1 - (forward.score + reverse.score) / 2
}

async function shortText(file: File, ctx: MobileContext) {
  const { ext } = parts(file)
  if (!file.size || file.size > 64 * 1024) throw new Error('请选择非空且不超过 64 KB 的短文本')
  if (ext && !plain.includes(ext) && !file.type.startsWith('text/')) throw new Error('请选择普通文本文件，例如 TXT、MD 或 CSV')
  const value = await decode(file, String(ctx.options.from), ctx.signal)
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(value)) throw new Error('文件含有非文本字符')
  const normalized = value.normalize('NFC').toLowerCase().replace(/\s+/gu, '')
  if (!normalized) throw new Error('文本内容为空')
  return normalized
}

async function textMatcher(file: File, ctx: MobileContext) {
  const { diffChars } = await import('diff')
  const base = await shortText(file, ctx)
  return (other: string) => {
    if (base === other) return 1
    const changes = diffChars(base, other, { timeout: 80, maxEditLength: 512 })
    if (!changes) return null
    let common = 0, different = 0
    for (const change of changes) {
      if (change.added || change.removed) different += change.count
      else common += change.count
    }
    return 2 * common / (2 * common + different)
  }
}

export const similar = batch({
  id: 'file.similar', name: '相似文件查找', icon: 'Files', output: 'table', minFiles: 2,
  description: '从所选文件中找出与参考文件名称或短文本相近的版本',
  keywords: ['相似文档', '相似度', '版本对比', '近似文件名', 'fuzzy', 'diff'],
  fields: [
    select('mode', '比较方式', [['name', '文件主名'], ['text', '短文本内容']]),
    number('reference', '参考文件在列表中的序号', 1, 1, 64),
    select('threshold', '匹配范围', [['0.2', '严格 · 至少 80%'], ['0.35', '适中 · 至少 65%'], ['0.55', '宽松 · 至少 45%']], '0.35'),
    { ...select('from', '文本编码', sources), showIf: { key: 'mode', value: 'text' } },
  ],
  hint: '选择 2 至 64 份文件，第一份序号为 1。名称比较忽略最后的扩展名。短文本每份最多 64 KB，按字符顺序比较，忽略空白和大小写。过大、无法读取或比较超限的文件会计入跳过数。匹配度仅供筛选，核对相同内容请用「重复文件查找」。',
  async run(ctx) {
    const ref = Number(ctx.options.reference) - 1
    if (ref >= ctx.files.length) throw new Error('参考文件序号超过已选文件数，请检查列表顺序')
    const reference = ctx.files[ref]
    const minScore = 1 - Number(ctx.options.threshold)
    ctx.progress(.01, '准备参考文件 · ' + reference.name)
    await turn(ctx.signal)
    const compare = ctx.options.mode === 'text' ? await textMatcher(reference, ctx) : null
    const base = compare ? '' : stem(reference)
    const hits: Match[] = []
    let skipped = 0, limited = 0
    for (const [i, file] of ctx.files.entries()) {
      ctx.progress(.02 + .96 * i / ctx.files.length, '比较 · ' + file.name)
      if (i === ref) continue
      if (compare || i % 8 === 0) await turn(ctx.signal)
      let score: number | null
      if (compare) {
        let value: string
        try { value = await shortText(file, ctx) }
        catch {
          ctx.signal.throwIfAborted()
          skipped++
          continue
        }
        score = compare(value)
        if (score == null) { limited++; continue }
      } else score = names(base, stem(file))
      if (score >= minScore) hits.push({ file, index: i + 1, score })
    }
    hits.sort((a, b) => b.score - a.score || a.index - b.index)
    const rows = hits.map(({ file, index, score }) => [index, file.name, (score * 100).toFixed(1) + '%', size(file.size)])
    return {
      table: { columns: ['序号', '文件名', '匹配度', '大小'], rows },
      summary: `参考第 ${ref + 1} 份 · ${reference.name} · ${hits.length} 份匹配` +
        (skipped ? ` · 跳过 ${skipped} 份不可用文本` : '') + (limited ? ` · ${limited} 份比较超限` : ''),
    }
  },
})
