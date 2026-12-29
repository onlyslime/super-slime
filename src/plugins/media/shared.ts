import { basename, dirname, extname, isAbsolute, join, parse, resolve } from 'node:path'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import type { Context, Field, Options, Plugin, Result } from '../../shared/plugin.js'

export const select = (
  key: string, label: string, choices: Record<string, string>, initial: string, hint?: string,
): Field => ({
  key, label, type: 'select', default: initial, hint,
  choices: Object.entries(choices).map(([value, label]) => ({ label, value })),
})

export const num = (
  key: string, label: string, initial: number, min: number, max: number, hint?: string, step = 1,
): Field => ({ key, label, type: 'number', default: initial, min, max, step, hint })

export const color = (key: string, label: string, initial: string): Field =>
  ({ key, label, default: initial, type: 'color' })

export const stem = (file: string) => parse(file).name
export const ext = (file: string) => extname(file).slice(1).toLowerCase()

/** Only local disk paths are passed to FFmpeg, exifr and any native decoder. */
export async function localFile(file: string, allowed: string[]): Promise<number> {
  if (!isAbsolute(file) || /^[\\/]{2}/.test(file) || /[\r\n\0]/.test(file)) {
    throw new Error('请选择本机磁盘上的文件')
  }
  if (!allowed.includes(ext(file))) throw new Error(`不支持的文件格式 · ${basename(file)}`)
  const info = await stat(file)
  if (!info.isFile() || info.size === 0) throw new Error(`文件为空或不可读取 · ${basename(file)}`)
  return info.size
}

/** Validate again in the worker so saved workflows cannot bypass field constraints. */
async function readOptions(fields: Field[], input: Options) {
  const values: Options = {}
  for (const field of fields) {
    const { key, type, label, showIf } = field
    if (showIf) {
      const allowed = Array.isArray(showIf.value) ? showIf.value : [showIf.value]
      if (!allowed.includes(values[showIf.key])) continue
    }
    const value = input[key] ?? field.default ?? ''
    if (field.required && !String(value).trim()) throw new Error(`请填写${label}`)
    if (type === 'number') {
      const n = Number(value)
      if (!String(value).trim() || typeof value === 'boolean' || !Number.isFinite(n) ||
          n < (field.min ?? -Infinity) || n > (field.max ?? Infinity) ||
          (field.step === 1 && !Number.isInteger(n))) {
        throw new Error(`${label}需在 ${field.min} 到 ${field.max} 之间${field.step === 1 ? '，且为整数' : ''}`)
      }
      values[key] = n
    } else {
      if (type === 'select' && !field.choices?.some(v => v.value === value)) throw new Error(`请选择有效的${label}`)
      if (type === 'color' && !/^#[0-9a-f]{6}$/i.test(String(value))) throw new Error(`${label}应为六位十六进制颜色`)
      if (type === 'checkbox' && typeof value !== 'boolean') throw new Error(`${label}选项无效`)
      if (type === 'file' && value) await localFile(String(value), field.extensions ?? [])
      values[key] = value
    }
  }
  return values
}

export function media(tool: Plugin): Plugin {
  return {
    ...tool,
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const options = await readOptions(tool.fields ?? [], ctx.options)
      if (tool.input === 'files') {
        if (ctx.files.length < (tool.minFiles ?? 1)) throw new Error(`至少需要 ${tool.minFiles ?? 1} 个文件`)
        if (tool.maxFiles && ctx.files.length > tool.maxFiles) throw new Error(`最多支持 ${tool.maxFiles} 个文件`)
        for (const file of ctx.files) {
          ctx.signal.throwIfAborted()
          await localFile(file, tool.extensions ?? [])
        }
      }
      for (const id of tool.engines ?? []) ctx.engine(id)
      return tool.run({ ...ctx, options })
    },
  }
}

export type Tick = (fraction: number, message?: string) => void

/** Bound scratch storage to one input, even for thousands of batch items. */
export async function withScratch<T>(ctx: Context, work: (dir: string) => Promise<T>): Promise<T> {
  const root = resolve(ctx.tempDir)
  const dir = await mkdtemp(join(root, 'media-'))
  if (dirname(dir) !== root) throw new Error('临时目录位置无效')
  try {
    return await work(dir)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
      ctx.log('媒体临时文件正在使用，将在任务结束后清理')
    })
  }
}

/** Serial work caps peak memory for large originals. Abort is checked at each file boundary. */
export async function each<T>(
  ctx: Context, process: (file: string, tick: Tick, index: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = []
  for (const [index, file] of ctx.files.entries()) {
    ctx.signal.throwIfAborted()
    const label = `${index + 1}/${ctx.files.length} · ${basename(file)}`
    const tick: Tick = (fraction, msg) => ctx.progress(
      (index + Math.max(0, Math.min(1, fraction))) / ctx.files.length,
      msg ? `${label} · ${msg}` : label,
    )
    tick(0)
    try {
      results.push(await process(file, tick, index))
    } catch (error) {
      ctx.signal.throwIfAborted()
      throw new Error(`${basename(file)} · ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    tick(1)
  }
  return results
}

export const mib = (bytes: number) => bytes >= 1048576
  ? `${(bytes / 1048576).toFixed(2)} MB`
  : `${(bytes / 1024).toFixed(1)} KB`

export async function outputs(files: string[], originals?: string[]): Promise<Result> {
  let size = 0
  for (const file of files) {
    const info = await stat(file)
    if (!info.isFile() || !info.size) throw new Error(`未生成有效文件 · ${basename(file)}`)
    size += info.size
  }
  let summary = `已生成 ${files.length} 个文件 · ${mib(size)}`
  if (originals) {
    let originalSize = 0
    for (const file of originals) originalSize += (await stat(file)).size
    const pct = Math.abs(size / originalSize - 1) * 100
    summary += ` · 较原文件${size > originalSize ? '增大' : '减小'} ${pct.toFixed(1)}%`
  }
  return { files, summary }
}
