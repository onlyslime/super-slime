import { number, select, textField } from '../../../src/shared/fields.js'
import type { MobileContext, MobileOutput } from '../../plugin.js'
import { batch, blocked, MiB, turn, unique } from './shared.js'
import { indexZip, type Entry } from './index-zip.js'

const chunkBytes = 256 * 1024

// fflate 0.8.4 streams data descriptors for every entry. Mirror their local flag
// into the final directory so tools that require exactly equal flags can read it.
function markDescriptors(directory: Uint8Array<ArrayBuffer>, entries: number) {
  const data = new DataView(directory.buffer, directory.byteOffset, directory.byteLength)
  let p = 0
  for (let i = 0; i < entries; i++) {
    if (p + 46 > data.byteLength || data.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP 目录格式不正确')
    directory[p + 8] |= 8
    p += 46 + data.getUint16(p + 28, true) + data.getUint16(p + 30, true) + data.getUint16(p + 32, true)
  }
  if (p + 22 !== data.byteLength || data.getUint32(p, true) !== 0x06054b50) throw new Error('ZIP 目录不完整')
}

export const zip = batch({
  id: 'file.zip', name: 'ZIP 压缩', description: '将所选文件打包为 ZIP，自动避开重名', icon: 'Archive',
  produces: ['zip'], keywords: ['压缩包', '文件打包', 'archive'],
  fields: [
    textField('name', '压缩包名称', '文件合集'),
    select('level', '压缩方式', [['6', '标准'], ['1', '快速'], ['0', '仅存储']]),
  ],
  hint: '每批最多 64 份文件，输入合计最多 28 MB。按选择顺序打包，同名文件自动编号。',
  async run(ctx) {
    const { name, blob } = await writeZip(ctx)
    return { outputs: [{ name, blob }], summary: `${ctx.files.length} 个文件 · ZIP 共 ${(blob.size / MiB).toFixed(2)} MB` }
  },
}, 28)

// Optional folders are single, validated directory names. Only this writer may
// introduce a slash. Each directory gets an independent name allocator.
export async function writeZip(ctx: MobileContext, folders?: string[]) {
  const { Zip, ZipPassThrough, ZipDeflate } = await import('./compression.js')
  const parts: BlobPart[] = []
  const level = Number(ctx.options.level) as 0 | 1 | 6
  const paths: string[] = []
  const groups = new Map<string, ReturnType<typeof unique>>()
  const total = ctx.files.reduce((sum, file) => sum + Math.max(file.size, 1), 0)
  let read = 0, output = 0, done = false
  const archive = new Zip((err, data, final) => {
    if (err) throw new Error('ZIP 压缩失败，请检查文件名称和大小')
    if ((output += data.byteLength) > 32 * MiB) throw new Error('压缩结果超过 32 MB，请分批打包')
    const block = new Uint8Array(data)
    if (final) markDescriptors(block, ctx.files.length)
    parts.push(block)
    done = final
  })
  try {
    for (const file of ctx.files) {
      ctx.signal.throwIfAborted()
      const folder = folders?.[paths.length] ?? ''
      if (folders && (blocked(folder) || folder.length > 128)) throw new Error('分类目录名称无效')
      const key = folder.normalize('NFC').toLowerCase()
      const distinct = groups.get(key) ?? unique()
      groups.set(key, distinct)
      const name = distinct(file.name)
      if (blocked(name)) throw new Error('请先调整文件名 · ' + file.name)
      const path = folder ? folder + '/' + name : name
      paths.push(path)
      const item = level === 0 ? new ZipPassThrough(path) : new ZipDeflate(path, { level })
      if (folders) {
        const year = new Date(file.lastModified).getFullYear()
        if (year >= 1980 && year <= 2099) item.mtime = file.lastModified
      }
      archive.add(item)
      let pos = 0
      do {
        const end = Math.min(pos + chunkBytes, file.size)
        const bytes = new Uint8Array(await file.slice(pos, end).arrayBuffer())
        ctx.signal.throwIfAborted()
        if (bytes.byteLength !== end - pos) throw new Error('文件长度发生变化，请重试')
        item.push(bytes, end === file.size)
        read += Math.max(1, bytes.length)
        pos = end
        ctx.progress(.97 * read / total, '正在打包 · ' + name)
        if (pos && pos % MiB === 0) await turn(ctx.signal)
      } while (pos < file.size)
    }
    ctx.signal.throwIfAborted()
    archive.end()
    if (!done) throw new Error('压缩包没有生成完整的目录')
    const blob = new Blob(parts, { type: 'application/zip' })
    const base = String(ctx.options.name).trim().replace(/\.zip$/i, '') || '文件合集'
    const name = unique(ctx.files)(base + '.zip')
    return { name, blob, paths }
  } finally { archive.terminate() }
}


// Hand raw DEFLATE to the browser in small units. Never let one large compressed read
// fill the output queue before the consumer can enforce the member's declared size.
function compressedStream(entry: Entry, signal: AbortSignal) {
  if (typeof DecompressionStream === 'undefined') throw new Error('浏览器不支持 Deflate 解压，请更新系统 WebView')
  let decoder: DecompressionStream
  try { decoder = new DecompressionStream('deflate-raw') }
  catch { throw new Error('浏览器不支持原始 Deflate 解压，请更新系统 WebView') }
  let position = 0, offset = 0, buffer = new Uint8Array()
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      signal.throwIfAborted()
      if (position === entry.packed) return controller.close()
      if (offset === buffer.length) {
        const at = entry.start + position
        const size = Math.min(entry.packed - position, chunkBytes)
        buffer = new Uint8Array(await entry.archive.slice(at, at + size).arrayBuffer())
        signal.throwIfAborted()
        if (buffer.length !== size) throw new Error('ZIP 压缩内容读取不完整')
        offset = 0
      }
      const block = buffer.subarray(offset, offset + 2048)
      position += block.length
      offset += block.length
      controller.enqueue(block)
    },
  })
  return source.pipeThrough(decoder, { signal })
}

export async function extract(ctx: MobileContext, entry: Entry, tick: (fraction: number) => void) {
  const { ZipPassThrough } = await import('./compression.js')
  const verify = new ZipPassThrough('check')
  verify.ondata = () => {}
  const raw = entry.archive.slice(entry.start, entry.start + entry.packed, 'application/octet-stream')
  const stream = entry.method === 8 ? compressedStream(entry, ctx.signal) : raw.stream()
  const reader = stream.getReader()
  const parts: BlobPart[] = []
  let bytes = 0, nextTick = chunkBytes
  try {
    for (;;) {
      ctx.signal.throwIfAborted()
      const { done, value } = await reader.read()
      ctx.signal.throwIfAborted()
      if (done) break
      bytes += value.length
      if (bytes > entry.size) throw new Error('ZIP 实际展开体积超过声明值，已停止解压')
      verify.push(value, false)
      if (entry.method === 8) parts.push(new Uint8Array(value))
      if (bytes >= nextTick) {
        tick(bytes / entry.size)
        nextTick = bytes + chunkBytes
        await turn(ctx.signal)
      }
    }
    verify.push(new Uint8Array(), true)
    if (bytes !== entry.size || (verify.crc >>> 0) !== entry.crc) {
      throw new Error('ZIP 数据长度或 CRC 校验失败，压缩包可能已损坏')
    }
    return entry.method === 0 ? raw : new Blob(parts, { type: 'application/octet-stream' })
  } catch (err) {
    ctx.signal.throwIfAborted()
    if (err instanceof Error && /[\u4E00-\u9FFF]/u.test(err.message)) throw err
    throw new Error('ZIP 压缩数据损坏，无法完成解压')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export const unzip = batch({
  id: 'file.unzip', name: 'ZIP 解压', description: '检查压缩包并提取文件副本，可选保留目录名', icon: 'ArchiveRestore',
  extensions: ['zip'], maxFiles: 8, keywords: ['压缩包', '文件解压', 'zip', 'unzip', '解包'],
  fields: [
    number('maxMiB', '总展开体积上限（MB）', 32, 1, 32),
    select('names', '子目录处理', [['path', '目录名并入文件名'], ['leaf', '仅保留文件名，重名编号']]),
    select('encoding', '未标记编码的文件名', [['auto', '自动 · UTF-8 或 GB18030'], ['utf-8', 'UTF-8'],
      ['gb18030', 'GB18030 / GBK'], ['big5', 'Big5'], ['shift_jis', 'Shift JIS'], ['windows-1252', 'Windows-1252']]),
  ],
  hint: '最多 8 个 ZIP，合计 32 MB、128 项和 64 个文件。支持普通存储和 Deflate，拒绝加密包、链接、越界或冲突路径。校验完成后手动另存，不创建文件夹。',
  async run(ctx) {
    const left = { bytes: Number(ctx.options.maxMiB) * MiB, count: 128, files: 64 }
    const plan: Entry[] = [], outputs: MobileOutput[] = []
    for (const [i, archive] of ctx.files.entries()) {
      ctx.progress(.15 * i / ctx.files.length, '检查目录 · ' + archive.name)
      try { plan.push(...await indexZip(archive, ctx.signal, String(ctx.options.encoding), left)) }
      catch (err) {
        ctx.signal.throwIfAborted()
        throw new Error(archive.name + ' · ' + (err instanceof Error ? err.message : '无法读取目录'))
      }
    }
    if (!plan.some(entry => !entry.directory)) throw new Error('压缩包中没有可提取的文件')
    const distinct = unique(ctx.files)
    let size = 0
    for (const [i, entry] of plan.entries()) {
      const tick = (fraction: number) => ctx.progress(.15 + .84 * (i + fraction) / plan.length, '校验解压 · ' + entry.name)
      tick(0)
      const blob = await extract(ctx, entry, tick)
      if (entry.directory) continue
      const names = ctx.options.names === 'path' ? [...entry.path] : [entry.path.at(-1)!]
      if (ctx.files.length > 1 && ctx.options.names === 'path') names.unshift(entry.archive.name.replace(/\.zip$/i, ''))
      outputs.push({ name: distinct(names.join('__')), blob })
      size += blob.size
    }
    return { outputs, summary: `${ctx.files.length} 个压缩包 · ${outputs.length} 份文件 · 展开 ${(size / MiB).toFixed(2)} MB` }
  },
}, 32)
