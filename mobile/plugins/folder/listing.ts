import type { MobileContext } from '../../plugin.js'
import { indexZip } from '../files/index-zip.js'
import { turn } from '../files/shared.js'

export const reasons = {
  depth: '达到深度上限', limit: '达到条目上限', duplicate: '跳过重复文档标识',
  unreadable: '有条目读取失败', pending: '提供器仍在加载', length: '达到结果长度上限', directory: '达到目录查询上限',
}
export type Reason = keyof typeof reasons
export type Member = { parent: number; name: string; folder: boolean; bytes: number | null }
export type Listing = { items: Member[]; warnings: Set<Reason> }

const invalid = () => new Error('本机目录返回的数据无效，请重新选择')
const safeName = (value: unknown): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= 255 && value !== '.' && value !== '..' && !/[/\\\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value)

// Native IDs stay in the scanner. A row can only reference an earlier directory
// row, so a damaged result can never cause recursive cycles or deep traversal.
export function parse(raw: unknown, depth: number, limit: number): Listing {
  if (typeof raw !== 'string' || raw.length > 98304) throw invalid()
  let result
  try { result = JSON.parse(raw) } catch { throw invalid() }
  if (!Array.isArray(result?.items) || result.items.length > limit ||
    !Array.isArray(result.warnings) || result.warnings.length > Object.keys(reasons).length) throw invalid()
  const warnings = new Set<Reason>()
  for (const reason of result.warnings) {
    if (typeof reason !== 'string' || !Object.hasOwn(reasons, reason)) throw invalid()
    warnings.add(reason as Reason)
  }
  const items: Member[] = [], levels: number[] = []
  for (const row of result.items) {
    if (!Array.isArray(row) || row.length !== 4) throw invalid()
    const [parent, name, folder, bytes] = row
    if (!Number.isInteger(parent) || parent < -1 || (parent !== -1 && !items[parent]?.folder) ||
      !safeName(name) || typeof folder !== 'boolean' ||
      (bytes !== null && (folder || !Number.isSafeInteger(bytes) || bytes < 0))) throw invalid()
    const level = parent === -1 ? 1 : levels[parent] + 1
    if (level > depth) throw invalid()
    items.push({ parent, name, folder, bytes })
    levels.push(level)
  }
  return { items, warnings }
}

export async function fromZip(ctx: MobileContext): Promise<Listing> {
  const { signal, options, progress } = ctx
  progress(.05, '检查 ZIP 目录与文件头')
  // Read only ZIP structure. The displayed sizes are declared logical sizes,
  // not a promise that the entry CRC is correct or its contents will extract.
  const entries = await indexZip(ctx.files[0], signal, 'auto', { bytes: Number.MAX_SAFE_INTEGER, count: 128, files: 64 })
    .catch(error => {
      signal.throwIfAborted()
      // The shared parser also serves unpacking. This operation never extracts.
      if (error instanceof Error) {
        if (error.message.includes('64 份文件')) throw new Error('ZIP 目录最多包含 64 个文件')
        if (error.message.includes('已停止解压')) throw new Error(error.message.replace('已停止解压', '已停止分析'))
      }
      throw error
    })
  progress(.55, '整理 ZIP 目录层级')
  if (!entries.length) return { items: [], warnings: new Set() }
  const items: Member[] = [], warnings = new Set<Reason>()
  const byPath = new Map<string, number>()
  outer: for (const [i, entry] of entries.entries()) {
    if (i % 16 === 0) {
      progress(.55 + .3 * i / entries.length, '整理 ZIP 目录层级')
      await turn(signal)
    }
    let parent = -1, key = ''
    for (const [level, name] of entry.path.entries()) {
      if (level >= Number(options.depth)) { warnings.add('depth'); break }
      if (!safeName(name)) throw new Error('ZIP 含不支持的目录名称')
      key += '/' + name.toLowerCase()
      const found = byPath.get(key)
      if (found !== undefined) { parent = found; continue }
      if (items.length >= Number(options.limit)) { warnings.add('limit'); break outer }
      const folder = entry.directory || level + 1 < entry.path.length
      items.push({ name, parent, folder, bytes: folder ? null : entry.size })
      parent = items.length - 1
      byPath.set(key, parent)
    }
  }
  return { items, warnings }
}
