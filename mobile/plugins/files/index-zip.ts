import { blocked } from './shared.js'

export interface Entry {
  archive: File
  name: string
  directory: boolean
  path: string[]
  method: number
  crc: number
  size: number
  packed: number
  start: number
}
interface RecordInfo extends Entry {
  originalName: Uint8Array
  flags: number
  local: number
}
export interface Budget { bytes: number; count: number; files: number }
const broken = () => new Error('ZIP 目录、文件头或长度不一致，请检查压缩包完整性')
const unsupported = () => new Error('仅支持普通单卷 ZIP，暂不支持 ZIP64、自解压包或分卷')
const encrypted = () => new Error('暂不支持加密 ZIP，请选择未加密的副本')
const u16 = (v: DataView, offset: number) => v.getUint16(offset, true)
const u32 = (v: DataView, offset: number) => v.getUint32(offset, true)

async function region(file: File, offset: number, length: number, signal: AbortSignal) {
  signal.throwIfAborted()
  if (offset < 0 || length < 0 || offset + length > file.size) throw broken()
  const data = new DataView(await file.slice(offset, offset + length).arrayBuffer())
  signal.throwIfAborted()
  if (data.byteLength !== length) throw broken()
  return data
}

function extras(v: DataView, start: number, length: number) {
  const end = start + length
  for (let i = start; i < end;) {
    if (i + 4 > end) throw broken()
    const key = u16(v, i)
    if (key === 1) throw unsupported()
    if (key === 0x9901) throw encrypted()
    i += 4 + u16(v, i + 2)
    if (i > end) throw broken()
  }
}

function decodeName(raw: Uint8Array, utf8: boolean, codec: string): string {
  const codecs = utf8 ? ['utf-8'] : codec === 'auto' ? ['utf-8', 'gb18030'] : [codec]
  for (const name of codecs) {
    try { return new TextDecoder(name, { fatal: true, ignoreBOM: true }).decode(raw).normalize('NFC') }
    catch { /* Only unflagged names may use a legacy codepage. */ }
  }
  throw new Error('无法读取 ZIP 文件名，请检查压缩包和文件名编码')
}

type PathType = 'file' | 'directory' | 'parent'
function safePath(name: string, directory: boolean, names: Map<string, PathType>) {
  const pieces = (directory ? name.slice(0, -1) : name).split('/')
  if (pieces.length > 12) throw new Error('ZIP 路径层级超过 12 层')
  let path = ''
  for (const [i, piece] of pieces.entries()) {
    if (blocked(piece) || piece.length > 255) throw new Error('ZIP 含不安全的路径或文件名，已停止解压')
    path += '/' + piece.toLowerCase()
    const prior = names.get(path), last = i === pieces.length - 1
    if (prior === 'file' || (last && prior && (!directory || prior === 'directory'))) {
      throw new Error('ZIP 含重复或互相冲突的路径')
    }
    if (last) names.set(path, directory ? 'directory' : 'file')
    else if (!prior) names.set(path, 'parent')
  }
  return pieces
}

// PKWARE APPNOTE 4.3.7 and 4.3.9. Require the local entry and its optional descriptor to
// describe the same member as the central directory. No overlapping compressed ranges.
async function localHeader(entry: RecordInfo, end: number, signal: AbortSignal) {
  const { archive, local, flags, method, crc, size, packed, originalName } = entry
  const fixed = await region(archive, local, 30, signal)
  const localFlags = u16(fixed, 6)
  // Some streaming writers set bit 3 in the local header alone. Accept this one
  // difference only when the descriptor itself matches all three directory values.
  if (u32(fixed, 0) !== 0x04034b50 || (localFlags !== flags && localFlags !== (flags | 8)) || u16(fixed, 8) !== method) throw broken()
  const expected = [crc, packed, size]
  const descriptor = !!(localFlags & 8)
  for (const [i, value] of expected.entries()) {
    const field = u32(fixed, 14 + i * 4)
    if (field !== value && !(descriptor && field === 0)) throw broken()
  }
  const length = u16(fixed, 26), extra = u16(fixed, 28)
  if (length !== originalName.length || extra > 8192) throw broken()
  const start = local + 30 + length + extra
  const after = start + packed
  if (after > end) throw broken()
  const header = await region(archive, local + 30, length + extra, signal)
  if (!originalName.every((byte, i) => header.getUint8(i) === byte)) throw broken()
  extras(header, length, extra)
  if (descriptor) {
    const bytes = end - after
    if (bytes !== 12 && bytes !== 16) throw broken()
    const v = await region(archive, after, bytes, signal)
    if (bytes === 16 && u32(v, 0) !== 0x08074b50) throw broken()
    if (!expected.every((n, i) => u32(v, bytes - 12 + i * 4) === n)) throw broken()
  } else if (after !== end) throw broken()
  entry.start = start
}

export async function indexZip(file: File, signal: AbortSignal, codec: string, left: Budget): Promise<Entry[]> {
  // The EOCD can be followed by at most 65535 comment bytes.
  const bytes = Math.min(65557, file.size), base = file.size - bytes
  const tail = await region(file, base, bytes, signal)
  let at = bytes - 22
  while (at >= 0 && (u32(tail, at) !== 0x06054b50 || at + 22 + u16(tail, at + 20) !== bytes)) at--
  if (at < 0) throw new Error('没有找到有效的 ZIP 目录，请检查压缩包格式')
  const count = u16(tail, at + 10)
  const directorySize = u32(tail, at + 12), offset = u32(tail, at + 16)
  if (u32(tail, at + 4) || u16(tail, at + 8) !== count || count === 65535 ||
      offset === 0xffffffff || directorySize === 0xffffffff) throw unsupported()
  if ((left.count -= count) < 0 || directorySize > 512 * 1024) throw new Error('ZIP 目录超过 512 KB 或条目合计超过 128 项')
  if (offset + directorySize !== base + at || count * 46 > directorySize) throw broken()
  const directory = await region(file, offset, directorySize, signal)
  const entries: RecordInfo[] = []
  const names = new Map<string, PathType>()
  let pos = 0
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted()
    if (pos + 46 > directorySize || u32(directory, pos) !== 0x02014b50) throw broken()
    const flags = u16(directory, pos + 8), method = u16(directory, pos + 10)
    const crc = u32(directory, pos + 16), packed = u32(directory, pos + 20), size = u32(directory, pos + 24)
    const length = u16(directory, pos + 28), extra = u16(directory, pos + 30), comment = u16(directory, pos + 32)
    const attrs = u32(directory, pos + 38), local = u32(directory, pos + 42)
    if (flags & 0x2041 || method === 99) throw encrypted()
    if (method !== 0 && method !== 8) throw new Error('仅支持存储和 Deflate 压缩的 ZIP')
    if (flags & ~(method === 8 ? 0x080e : 0x0808)) throw new Error('此 ZIP 使用了不支持的扩展标记')
    if (u16(directory, pos + 34) || [local, packed, size].includes(0xffffffff)) throw unsupported()
    if (length > 1024 || extra > 8192 || !length || pos + 46 + length + extra + comment > directorySize) throw broken()
    extras(directory, pos + 46 + length, extra)
    const originalName = new Uint8Array(directory.buffer, pos + 46, length)
    const name = decodeName(originalName, !!(flags & 0x0800), codec)
    const folder = name.endsWith('/'), mode = (attrs >>> 16) & 0xf000
    if ((mode && mode !== (folder ? 0x4000 : 0x8000)) || (attrs & 0x0408) || (!folder && (attrs & 0x10))) {
      throw new Error('ZIP 中包含链接或特殊文件，已停止解压')
    }
    if (folder && (size || crc)) throw broken()
    const path = safePath(name, folder, names)
    if ((left.bytes -= size) < 0) throw new Error('ZIP 展开体积超过设置的上限')
    if (!folder && --left.files < 0) throw new Error('一次最多提取 64 份文件')
    if (local + 30 + packed > offset || (method === 0 && packed !== size)) throw broken()
    entries.push({ archive: file, name, directory: folder, path, method, crc, size, packed, start: 0, originalName, flags, local })
    pos += 46 + length + extra + comment
  }
  if (pos !== directorySize) throw broken()
  const sorted = [...entries].sort((a, b) => a.local - b.local)
  if (sorted[0]?.local) throw unsupported()
  for (const [i, entry] of sorted.entries()) await localHeader(entry, sorted[i + 1]?.local ?? offset, signal)
  return entries
}
