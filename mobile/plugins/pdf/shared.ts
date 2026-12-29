import type { MobileContext } from '../../plugin.js'

export const MiB = 1024 * 1024
export const maxPages = 400
export const maxOutputs = 80
export function pdfLimits(id: string) {
  return {
    maxFileBytes: (id === 'pdf.fromImages' ? 12 : 24) * MiB,
    maxBatchBytes: (id === 'pdf.visual' ? 24 : 40) * MiB,
  }
}
export type Report = (fraction: number, message: string) => void
export const stem = (name: string) => Array.from(name.split(/[/\\]/).at(-1)!.replace(/\.[^.]*$/, '')
  .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || '文档').slice(0, 72).join('')

export function check(ctx: MobileContext) {
  if (ctx.signal.aborted) throw new Error('任务已取消')
}
export async function pause(ctx: MobileContext) {
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  check(ctx)
}

export function integer(value: unknown, fallback: number, min: number, max: number) {
  const n = value == null || value === '' ? fallback : Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`请输入 ${min} 到 ${max} 之间的整数`)
  return n
}

export function choice(value: unknown, allowed: string[]) {
  const result = value == null || value === '' ? allowed[0] : String(value)
  if (!allowed.includes(result)) throw new Error('请选择有效的处理方式')
  return result
}

export function validateInput(ctx: MobileContext, id: string) {
  check(ctx)
  const images = id === 'pdf.fromImages'
  const { maxFileBytes, maxBatchBytes } = pdfLimits(id)
  const limit = images ? 24 : 32
  if (!ctx.files.length) throw new Error('请选择要处理的文件')
  if (id === 'pdf.merge' && ctx.files.length < 2) throw new Error('请至少选择两份 PDF')
  if (ctx.files.length > limit) throw new Error(`每次最多选择 ${limit} 个文件，请分批处理`)
  let total = 0
  for (const file of ctx.files) {
    if (!(images ? /\.(?:jpe?g|png|webp)$/i : /\.pdf$/i).test(file.name)) throw new Error(`不支持的文件类型，${file.name}`)
    if (!file.size) throw new Error(`${file.name} 是空文件`)
    if (file.size > maxFileBytes) throw new Error(`${file.name} 超过手机端单份 ${maxFileBytes / MiB} MiB 上限`)
    total += file.size
  }
  if (total > maxBatchBytes) throw new Error(id === 'pdf.visual'
    ? '两份 PDF 总大小超过 24 MiB，请先分段或改用桌面版'
    : '一次输入最多 40 MiB，请分批处理')
}

/** Keep desktop one-based page expressions without importing Node filesystem helpers. */
export function pages(value: unknown, total: number, required = false) {
  const text = String(value ?? '').normalize('NFKC').trim().toLowerCase()
  if (!text && required) throw new Error('请填写页码，例如 1,3-5')
  if (text.length > 4096) throw new Error('页码列表过长，请缩短后重试')
  const result: number[] = []
  function append(n: number) {
    if (result.length >= maxPages) throw new Error('手机端一次最多选择 400 页')
    result.push(n)
  }
  function read(s: string) {
    const n = s === 'last' || s === '末页' ? total : Number(s)
    if (!Number.isInteger(n) || n < 1 || n > total) throw new Error(`页码 ${s} 超出范围，本文件共 ${total} 页`)
    return n
  }
  for (const token of (text || 'all').split(/[,、;]+/)) {
    const part = token.trim()
    if (/^(全部|all|奇数页?|偶数页?|odd|even)$/.test(part)) {
      const step = part === '全部' || part === 'all' ? 1 : 2
      for (let n = part.startsWith('偶') || part === 'even' ? 2 : 1; n <= total; n += step) append(n)
      continue
    }
    const range = /^(\d+|末页|last)(?:\s*[-~至–—]\s*(\d+|末页|last))?$/.exec(part)
    if (!range) throw new Error('无法理解页码，请使用 1,3-5,末页 等格式')
    const start = read(range[1]), end = read(range[2] ?? range[1])
    const step = start <= end ? 1 : -1
    for (let n = start; n !== end + step; n += step) append(n)
  }
  if (!result.length) throw new Error('没有选中任何页面，请调整页码')
  return result
}
