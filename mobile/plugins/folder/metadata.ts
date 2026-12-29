import type { MobileContext } from '../../plugin.js'
import { turn } from '../files/shared.js'
import { choose, hasPicker } from './native.js'
import { note } from './report.js'

// The static build scanner reads Android defaults. A browser without the
// system picker always requires explicit files, including for a single ZIP.
export const native = typeof window === 'undefined' || hasPicker()
export const maxRows = 256
export const metadataInput = { minFiles: native ? 0 : 1, maxFiles: maxRows }
export const sourceHint = (native
  ? '未添加文件时可选本机子目录，最多查 8 层、1,000 项、128 个目录或 12 秒。'
  : '') + '只查文件信息，不读正文。手动最多选 256 份。'

export function nameParts(value: string) {
  const name = value.normalize('NFKC')
  if (!name.trim() || name.length > 1024) throw new Error('请检查文件名，名称不能为空或超过 1,024 个字符')
  const at = name.lastIndexOf('.')
  if (at <= 0 || at === name.length - 1) return { name, base: name, ext: '' }
  return { name, base: name.slice(0, at), ext: name.slice(at + 1).toLowerCase() }
}

type RecordInfo = { name: string; path: string; bytes: number | null }
export async function metadata(ctx: MobileContext) {
  const directory = !ctx.files.length
  const files: RecordInfo[] = []
  let warning = ''
  if (directory) {
    // The user's result limit applies *after* filtering and sorting. It must
    // never limit the native scan or a big file later in the list could vanish.
    const listing = await choose({ ...ctx, options: { depth: 8, limit: 1000 } })
    const paths: string[] = []
    for (const [i, item] of listing.items.entries()) {
      const path = item.parent < 0 ? item.name : paths[item.parent] + '/' + item.name
      if (item.folder) paths[i] = path
      else files.push({ name: item.name, path, bytes: item.bytes })
    }
    warning = note(listing)
  } else {
    for (const { name, size } of ctx.files) {
      if (!Number.isSafeInteger(size) || size < 0) throw new Error('无法读取文件大小 · ' + name)
      files.push({ name, path: name, bytes: size })
    }
  }
  const start = directory ? .87 : 0
  const step = async (index: number, message: string) => {
    ctx.progress(start + (.98 - start) * index / Math.max(1, files.length), message)
    await turn(ctx.signal)
  }
  await step(0, '整理文件信息')
  return { files, directory, warning, step }
}
