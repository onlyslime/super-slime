import { stat, readFile, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, parse } from 'node:path'
import type { Context, Plugin } from '../../shared/plugin.js'
import { MiB } from './core.js'
export { MiB } from './core.js'

export const science = (tool: Omit<Plugin, 'category'>): Plugin => ({ ...tool, category: 'science' })
export const stem = (file: string) => parse(file).name
export const suffix = (file: string) => extname(file).slice(1).toLowerCase()

export async function localBytes(ctx: Context, file: string, max: number): Promise<Buffer> {
  if (!isAbsolute(file) || /^[\\/]{2}/.test(file)) throw new Error('请选择本地磁盘中的文件')
  const info = await stat(file)
  if (!info.isFile() || info.size === 0) throw new Error('文件为空或不可读取')
  if (info.size > max) throw new Error(`每个文件不能超过 ${max / MiB} MB`)
  const bytes = await readFile(file, { signal: ctx.signal })
  if (bytes.length > max) throw new Error('读取时文件大小变化，请关闭其他编辑器后重试')
  return bytes
}

export async function save(ctx: Context, name: string, data: string | Uint8Array): Promise<string> {
  if (!data.length) throw new Error('没有可保存的内容')
  if (Buffer.byteLength(data) > 32 * MiB) throw new Error('结果超过 32 MB，请先分割输入文件')
  const file = ctx.output(name)
  await writeFile(file, data, { flag: 'wx', signal: ctx.signal })
  return file
}

export async function batch<T>(ctx: Context, work: (file: string) => Promise<T>): Promise<T[]> {
  const results: T[] = []
  for (const [index, file] of ctx.files.entries()) {
    ctx.signal.throwIfAborted()
    ctx.progress(index / ctx.files.length, `${index + 1}/${ctx.files.length} · ${basename(file)}`)
    try {
      results.push(await work(file))
    } catch (e) {
      ctx.signal.throwIfAborted()
      throw new Error(`${basename(file)} · ${e instanceof Error ? e.message : '无法处理此文件'}`, { cause: e })
    }
  }
  ctx.progress(1, '处理完成')
  return results
}
