import { Part, Reader, decode, malformed, type Track } from './reader.js'

type Item = { id: number; data: Part }
type MatTrack = { track: Track; defaultMs: number }

// EBML variable-length unsigned integers. The marker bit stays in element IDs.
// An all-ones size means "unknown" and is accepted only for the outer Segment.
function vint(bytes: Part, pos: number, identifier = false) {
  const first = bytes.u8(pos)
  if (!first) throw malformed('的 EBML 长度标记无效')
  const width = Math.clz32(first) - 23
  if (identifier && width > 4) throw malformed('的 EBML ID 过长')
  const mask = (1 << (8 - width)) - 1
  let value = identifier ? first : first & mask
  let unknown = !identifier && value === mask
  for (let n = 1; n < width; n++) {
    const next = bytes.u8(pos + n)
    if (next !== 255) unknown = false
    value = 256 * value + next
  }
  if (!unknown && !Number.isSafeInteger(value)) throw malformed('的 EBML 整数过大')
  return { value: unknown ? -1 : value, width }
}

function* items(reader: Reader, bytes: Part, root = false): Generator<Item> {
  for (let p = 0; p < bytes.size;) {
    reader.node()
    const key = vint(bytes, p, true)
    p += key.width
    const length = vint(bytes, p)
    p += length.width
    if (length.value < 0 && !(root && key.value === 0x18538067)) throw malformed('含未标明长度的内层数据')
    const data = bytes.sub(p, length.value < 0 ? bytes.size - p : length.value)
    yield { id: key.value, data }
    p += data.size
  }
}

function fields(reader: Reader, bytes: Part, wanted: number[]) {
  const result = new Map<number, Part>()
  for (const { id, data } of items(reader, bytes)) {
    if (!wanted.includes(id)) continue
    if (result.has(id)) throw malformed('包含重复字段')
    result.set(id, data)
  }
  return result
}
function uint(data: Part | undefined) {
  if (!data || data.size > 8 || !data.size) throw malformed('的数值长度异常')
  let result = 0
  for (const n of data.bytes) result = result * 256 + n
  if (!Number.isSafeInteger(result)) throw malformed('的整数过大')
  return result
}

function tracks(reader: Reader, header: Part) {
  const all = new Set<number>(), known = new Map<number, MatTrack>()
  let video = false
  for (const { id, data } of items(reader, header)) {
    if (id !== 0xae) continue
    const f = fields(reader, data, [0xd7, 0x83, 0x86, 0x22b59c, 0x22b59d, 0x23e383, 0x23314f, 0x537f, 0x56aa, 0x6d80])
    const number = uint(f.get(0xd7)), kind = uint(f.get(0x83))
    if (!number || all.has(number) || all.size > 31) throw malformed('的轨道编号或数量异常')
    all.add(number)
    if (kind === 1) video = true
    if (kind !== 0x11) continue
    const codec = f.get(0x86)?.ascii() ?? 'unknown'
    const language = (f.get(0x22b59d) ?? f.get(0x22b59c))?.ascii() ?? 'und'
    const allowed = ['D_WEBVTT/SUBTITLES', 'D_WEBVTT/CAPTIONS', 'S_TEXT/UTF8', 'S_TEXT/WEBVTT', 'S_TEXT/ASS', 'S_TEXT/SSA']
    let reason = allowed.includes(codec) ? '' : '图片字幕或暂不支持的编码'
    if (f.has(0x6d80)) reason = '压缩或加密字幕'
    if (f.has(0x23314f) || f.has(0x537f) || (f.has(0x56aa) && uint(f.get(0x56aa)))) reason = '非标准字幕时间偏移'
    const track = reader.add(codec, language, reason)
    if (track.read) known.set(number, { track, defaultMs: f.has(0x23e383) ? uint(f.get(0x23e383)) / 1e6 : 0 })
  }
  if (!video) throw new Error('文件没有视频轨道')
  return known
}

function body(codec: string, part: Part) {
  const raw = decode(part).replace(/\r\n?/g, '\n')
  if (codec.startsWith('D_WEBVTT/')) {
    const id = raw.indexOf('\n'), settings = raw.indexOf('\n', id + 1)
    if (id < 0 || settings < 0) throw malformed('的 WebVTT 数据缺少标识行或设置行')
    return raw.slice(settings + 1)
  }
  if (codec === 'S_TEXT/ASS' || codec === 'S_TEXT/SSA') {
    // The Matroska mapping has eight comma-delimited packet fields before text.
    let p = 0
    for (let i = 0; i < 8; i++) {
      p = raw.indexOf(',', p) + 1
      if (!p) throw malformed('的 ASS 字幕字段不完整')
    }
    const dialogue = raw.slice(p)
    if (/\{[^{}]*\\p[1-9]/i.test(dialogue)) throw new Error('暂不支持含矢量绘图的 ASS 字幕')
    return dialogue.replace(/\{\\[^{}]*\}/g, '').replace(/\\[nN]/g, '\n').replace(/\\h/g, '\u00a0')
  }
  return raw
}

export async function matroska(reader: Reader) {
  const root = new Map<number, Part>()
  for (const { id, data } of items(reader, reader.root, true)) {
    if (id !== 0x1a45dfa3 && id !== 0x18538067) continue
    if (root.has(id)) throw malformed('含多个 EBML 头或分段')
    root.set(id, data)
  }
  const segment = root.get(0x18538067)
  if (!root.has(0x1a45dfa3) || !segment) throw malformed('缺少 EBML 头或分段')
  let header: Part | undefined, info: Part | undefined
  const clusters: Part[] = []
  for (const { id, data } of items(reader, segment)) {
    if (id === 0x1f43b675) {
      if (clusters.length >= 4096) throw malformed('分段过多')
      clusters.push(data)
    }
    if (id === 0x1654ae6b) {
      if (header) throw malformed('含多张轨道表')
      header = data
    }
    if (id === 0x1549a966) {
      if (info) throw malformed('含多个时间基准')
      info = data
    }
  }
  if (!header || !clusters.length) throw malformed('缺少轨道表或媒体数据')
  const scalePart = info && fields(reader, info, [0x2ad7b1]).get(0x2ad7b1)
  const unit = scalePart ? uint(scalePart) / 1e6 : 1
  if (!(unit > 0 && unit <= 1000)) throw malformed('时间基准异常')
  const selected = tracks(reader, header)
  if (!selected.size) return
  let seen = 0
  for (const cluster of clusters) {
    let base: number | undefined
    for (const { id, data } of items(reader, cluster)) {
      if (++seen % 256 === 0) await reader.step(data.at / reader.root.size)
      if (id === 0xe7) {
        if (base !== undefined) throw malformed('重复定义分段时间')
        base = uint(data)
      }
      if (id !== 0xa0 && id !== 0xa3) continue
      if (base === undefined) throw malformed('缺少分段时间')
      const fieldsInGroup = id === 0xa0 ? fields(reader, data, [0xa1, 0x9b]) : undefined
      const block = fieldsInGroup ? fieldsInGroup.get(0xa1) : data
      if (!block) throw malformed('缺少媒体块')
      const number = vint(block, 0)
      if (number.value <= 0 || block.size < number.width + 3) throw malformed('媒体块头无效')
      const entry = selected.get(number.value)
      if (!entry) continue
      if (block.u8(number.width + 2) & 6) throw new Error('暂不支持合并存放多帧的字幕块')
      const start = (base + block.i16(number.width)) * unit
      const duration = fieldsInGroup?.get(0x9b)
      const ms = duration ? uint(duration) * unit : entry.defaultMs
      if (!ms) throw new Error('缺少字幕显示时长，无法可靠导出')
      const payload = block.sub(number.width + 3)
      reader.sample(payload.size)
      reader.cue(entry.track, start, start + ms, body(entry.track.codec, payload), entry.track.codec.includes('WEBVTT'))
    }
    if (base === undefined) throw malformed('缺少分段时间')
  }
}
