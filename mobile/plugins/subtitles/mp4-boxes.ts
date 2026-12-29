import { Part, Reader, decode, malformed, type Track } from './reader.js'

export interface Box { kind: string; offset: number; data: Part }
export function boxes(reader: Reader, parent: Part, max = 256, root = false) {
  const result: Box[] = []
  for (let p = 0; p < parent.size;) {
    if (result.length >= max) throw malformed('包含过多 MP4 子块')
    reader.node()
    let size = parent.u32(p)
    const kind = parent.ascii(p + 4, 4)
    let head = 8
    if (size === 1) { size = parent.u64(p + 8); head = 16 }
    else if (size === 0 && root && kind === 'mdat') size = parent.size - p
    if (size < head) throw malformed('含无效 MP4 子块长度')
    const data = parent.sub(p + head, size - head)
    result.push({ kind, data, offset: parent.at + p })
    p += size
  }
  return result
}

export function optional(entries: Box[], kind: string) {
  let part: Part | undefined
  for (const item of entries) {
    if (item.kind !== kind) continue
    if (part) throw malformed('含多个 ' + kind + ' 数据块')
    part = item.data
  }
  return part
}

export function one(entries: Box[], kind: string) {
  const part = optional(entries, kind)
  if (!part) throw malformed('缺少 ' + kind + ' 数据块')
  return part
}

export function version(box: Part) {
  const v = box.u8(0)
  if (v > 1) throw malformed('使用了未知 MP4 版本')
  return v
}

export function tableLength(box: Part, width: number, maximum: number) {
  const count = box.u32(4)
  if (count > maximum || box.size !== 8 + count * width) throw malformed('的 MP4 索引数量或长度异常')
  return count
}

export interface TextTrack {
  track: Track; scale: number; start: number; end: number; mediaTime: number
  regular: boolean; samples: number; nextOffset: number; nextTime: number
}

export function editWindow(reader: Reader, movieScale: number, edits?: Part) {
  if (!edits) return { start: 0, end: Infinity, mediaTime: 0 }
  const list = one(boxes(reader, edits), 'elst')
  const wide = version(list), width = wide ? 20 : 12
  const count = tableLength(list, width, 2)
  if (!count) return { start: 0, end: Infinity, mediaTime: 0 }
  let start = 0
  for (let i = 0; i < count; i++) {
    const p = 8 + i * width
    const duration = (wide ? list.u64(p) : list.u32(p)) / movieScale * 1000
    const mediaTime = wide ? list.u64(p + 8, true) : list.i32(p + 4)
    if (duration > 12 * 3600000 || list.u32(p + width - 4) !== 65536) throw malformed('包含非常规时间编辑')
    if (mediaTime === -1 && i === 0 && count === 2) start = duration
    else if (mediaTime >= 0 && i === count - 1) return { start, end: duration ? start + duration : Infinity, mediaTime }
    else throw malformed('含多段剪辑或不支持的字幕时间偏移')
  }
  throw malformed('的字幕编辑表为空')
}

function sampleText(reader: Reader, data: Part, codec: string) {
  if (!data.size) return ''
  if (codec === 'tx3g' || codec === 'text') {
    const n = data.u16(0)
    const text = decode(data.sub(2, n), true)
    // Style boxes follow the text. Check boundaries, without importing styles,
    // font tables or links into the portable text output.
    if (data.size > 2 + n) boxes(reader, data.sub(2 + n), 32)
    return text
  }
  const parts = boxes(reader, data, 16)
  if (parts.length === 1 && parts[0].kind === 'vtte' && parts[0].data.size === 0) return ''
  if (parts.length !== 1 || parts[0].kind !== 'vttc') {
    throw new Error('暂不支持 MP4 内重叠或分段的 WebVTT 字幕')
  }
  const cue = boxes(reader, parts[0].data, 16)
  if (optional(cue, 'ctim')) throw new Error('暂不支持带独立分段时间的 MP4 字幕')
  return decode(one(cue, 'payl'))
}

export function emit(
  reader: Reader, ranges: Part[], target: TextTrack, offset: number, size: number, time: number, duration: number,
) {
  if (++target.samples > 15000 || !Number.isSafeInteger(time + duration) || !Number.isSafeInteger(offset) ||
      offset < target.nextOffset || time < target.nextTime || duration < 0) throw malformed('样本时间、数量或偏移异常')
  reader.sample(size)
  // Every subtitle sample must be entirely contained by one local mdat. No
  // external data references, container headers or adjacent boxes are read.
  let lo = 0, hi = ranges.length
  while (lo < hi) {
    const middle = (lo + hi) >>> 1
    if (ranges[middle].at <= offset) lo = middle + 1
    else hi = middle
  }
  const region = ranges[lo - 1]
  if (!region) throw malformed('字幕样本未指向媒体数据')
  const block = region.sub(offset - region.at, size)
  const body = sampleText(reader, block, target.track.codec)
  target.nextOffset = offset + size
  target.nextTime = time + duration
  if (!body) return
  if (!duration) throw malformed('含没有时长的文字字幕')
  const start = target.start + (time - target.mediaTime) / target.scale * 1000
  const end = target.start + (time + duration - target.mediaTime) / target.scale * 1000
  if (end <= target.start || start >= target.end) return
  reader.cue(target.track, Math.max(start, target.start), Math.min(end, target.end), body, target.track.codec === 'wvtt')
}
