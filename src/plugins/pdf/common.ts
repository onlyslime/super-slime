import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, parse } from 'node:path'
import type { Context, Result, Value } from '../../shared/plugin.js'

export const stem = (file: string) => parse(file).name
export const ext = (file: string) => extname(file).slice(1).toLowerCase()

/** pdf-lib's JPEG reader constructs a DataView starting at offset zero, even for pooled Node Buffers. */
export const exactBytes = (bytes: Uint8Array) =>
  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : new Uint8Array(bytes)
export const padded = (n: number, total: number) => String(n).padStart(Math.max(2, String(total).length), '0')

export function choice<T extends string>(value: Value | undefined, allowed: readonly T[]): T {
  if (value === undefined) return allowed[0]
  const option = String(value)
  if (!allowed.includes(option as T)) throw new Error(`选项无效，请选择 ${allowed.join(' / ')}`)
  return option as T
}

export function integer(value: Value | undefined, fallback: number, min: number, max: number) {
  const n = value === undefined || value === '' ? fallback : Number(value)
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`参数需要为 ${min} 到 ${max} 之间的整数`)
  return n
}

/** Interpret user page numbers as one-based throughout. Only pdf-lib uses zero-based indexes. */
export function pageList(value: Value | undefined, total: number, required = false): number[] {
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('PDF 中没有可用的页面')
  const raw = String(value ?? '').normalize('NFKC').trim().toLowerCase()
  if (!raw && required) throw new Error('请填写要处理的页码，例如 1,3-5')
  if (raw.length > 16_384) throw new Error('页码列表过长，请缩短后重试')
  const out: number[] = []
  const limit = Math.max(20_000, total)
  const push = (n: number) => {
    if (out.length === limit) throw new Error('一次选择的页面太多，请分批处理')
    out.push(n)
  }
  const read = (s: string) => {
    if (s === '末页' || s === 'last') return total
    const n = Number(s)
    if (!Number.isSafeInteger(n) || n < 1 || n > total) throw new Error(`页码 ${s} 超出范围，文档共 ${total} 页`)
    return n
  }
  for (const rawPart of (raw || 'all').split(/[,、;]+/)) {
    const part = rawPart.trim()
    if (/^(all|全部|奇数页?|偶数页?|odd|even)$/.test(part)) {
      const all = part === 'all' || part === '全部'
      for (let n = part === 'even' || part.startsWith('偶') ? 2 : 1; n <= total; n += all ? 1 : 2) push(n)
      continue
    }
    const match = /^(\d+|last|末页)(?:\s*[-~–—至]\s*(\d+|last|末页))?$/.exec(part)
    if (!match) throw new Error(`无法理解页码“${part}”，可用 1,3-5,末页`)
    const from = read(match[1])
    const to = read(match[2] ?? match[1])
    const step = from <= to ? 1 : -1
    for (let n = from; n !== to + step; n += step) push(n)
  }
  if (out.length === 0) throw new Error('没有选中任何页面，请检查页码范围')
  return out
}

export async function source(file: string, limitMiB = 300) {
  const info = await stat(file)
  if (!info.isFile() || !info.size) throw new Error(`${basename(file)} 是空文件或目录`)
  if (info.size > limitMiB * 1024 ** 2) {
    throw new Error(`${basename(file)} 超过 ${limitMiB} MiB 的单文件处理上限`)
  }
  return readFile(file)
}

export async function save(ctx: Context, name: string, data: string | Uint8Array) {
  ctx.signal.throwIfAborted()
  const file = ctx.output(name)
  await writeFile(file, data, { flag: 'wx', signal: ctx.signal })
  return file
}

type Report = (fraction: number, message?: string) => void

/** Deliberately sequential to keep the memory footprint of multi-document jobs bounded. */
export async function batch(ctx: Context, operation: (file: string, progress: Report) => Promise<string | string[]>): Promise<Result> {
  if (!ctx.files.length) throw new Error('请选择至少一个文件')
  const files: string[] = []
  for (const [i, file] of ctx.files.entries()) {
    const report: Report = (fraction, message) => {
      ctx.signal.throwIfAborted()
      const desc = message ? ` · ${message}` : ''
      ctx.progress((i + fraction) / ctx.files.length, `${i + 1}/${ctx.files.length}  ${basename(file)}${desc}`)
    }
    report(0)
    const out = await operation(file, report)
    if (typeof out === 'string') files.push(out)
    else files.push(...out)
    report(1)
  }
  return { files, summary: `已处理 ${ctx.files.length} 个文件，导出 ${files.length} 个文件` }
}

export const pageStatus = (n: number, total: number) => `第 ${n} 页 · 共 ${total} 页`
export function pdfError(file: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error)
  if (/encrypted|password/i.test(reason)) return new Error(`${basename(file)} 受密码保护，请提供可正常打开的未加密副本`)
  return new Error(`无法读取 ${basename(file)}，请确认 PDF 文件完整且有效`, { cause: error })
}
