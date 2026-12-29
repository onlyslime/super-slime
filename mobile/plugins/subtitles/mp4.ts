import { Part, Reader, malformed } from './reader.js'
import { boxes, one, optional, version, tableLength, emit, editWindow, type Box, type TextTrack } from './mp4-boxes.js'

function scale(header: Part) {
  const value = header.u32(version(header) ? 20 : 12)
  if (!value || value > 1e9) throw malformed('时间基准无效')
  return value
}
function language(header: Part) {
  const bits = header.u16(version(header) ? 32 : 20)
  const chars = [bits >> 10 & 31, bits >> 5 & 31, bits & 31]
  return chars.every(n => n > 0 && n < 27) ? String.fromCharCode(...chars.map(n => n + 96)) : 'und'
}

function localMedia(reader: Reader, info: Box[]) {
  const table = one(boxes(reader, one(info, 'dinf')), 'dref')
  if (table.u32(0) || table.u32(4) !== 1) return false
  const links = boxes(reader, table.sub(8), 16)
  return links.length === 1 && links[0].kind === 'url ' && links[0].data.size === 4 && links[0].data.u32(0) === 1
}

async function sampleTable(reader: Reader, ranges: Part[], target: TextTrack, index: Box[]) {
  const sizes = one(index, 'stsz')
  const fixed = sizes.u32(4), count = sizes.u32(8)
  if (count > 15000 || sizes.size !== 12 + (fixed ? 0 : 4 * count)) throw malformed('的字幕样本表异常')
  const times = one(index, 'stts'), chunks = one(index, 'stsc')
  const narrow = optional(index, 'stco'), wide = optional(index, 'co64')
  if (!!narrow === !!wide) throw malformed('缺少唯一的字幕块偏移表')
  const offsets = (narrow ?? wide)!
  if ([sizes, times, chunks, offsets].some(box => box.u32(0))) throw malformed('含不支持的字幕样本表版本')
  const nTimes = tableLength(times, 8, count)
  const nChunks = tableLength(chunks, 12, count)
  const nOffsets = tableLength(offsets, wide ? 8 : 4, count)
  if (!count) return
  if (!nTimes || !nChunks || !nOffsets || chunks.u32(8) !== 1) throw malformed('字幕索引里缺少必要数据')
  if (optional(index, 'ctts')) throw malformed('含暂不支持的字幕合成时间偏移')
  target.regular = true
  let current = 0, sample = 0, time = 0, group = 0, repeat = 0, duration = 0
  for (let chunk = 1; chunk <= nOffsets; chunk++) {
    if (current + 1 < nChunks && chunks.u32(8 + (current + 1) * 12) === chunk) current++
    const ptr = 8 + current * 12
    const amount = chunks.u32(ptr + 4)
    if (!amount || sample + amount > count || chunks.u32(ptr + 8) !== 1) throw malformed('字幕块与样本数量不一致')
    let offset = wide ? offsets.u64(8 + (chunk - 1) * 8) : offsets.u32(8 + (chunk - 1) * 4)
    for (let j = 0; j < amount; j++) {
      if (!repeat) {
        if (group >= nTimes) throw malformed('字幕时间记录不足')
        repeat = times.u32(8 + group * 8)
        duration = times.u32(12 + group * 8)
        if (!repeat || repeat > count - sample) throw malformed('字幕时间记录数量异常')
        group++
      }
      const size = fixed || sizes.u32(12 + sample * 4)
      emit(reader, ranges, target, offset, size, time, duration)
      offset += size
      time += duration
      repeat--
      if (++sample % 256 === 0) await reader.step(offset / reader.root.size)
    }
  }
  if (current + 1 !== nChunks || group !== nTimes || repeat || sample !== count) throw malformed('字幕索引与样本数不匹配')
}

function defaults(reader: Reader, movie: Box[]) {
  const mvex = optional(movie, 'mvex')
  const result = new Map<number, Part>()
  if (mvex) for (const { kind, data } of boxes(reader, mvex)) {
    if (kind !== 'trex') continue
    const id = data.u32(4)
    if (data.size !== 24 || result.has(id)) throw malformed('分片默认参数异常')
    result.set(id, data)
  }
  return result
}

async function fragment(
  reader: Reader, ranges: Part[], target: TextTrack, entries: Box[], moof: number, first: boolean, trex?: Part,
) {
  const h = one(entries, 'tfhd'), base = one(entries, 'tfdt'), flags = h.u32(0)
  if (target.regular || optional(entries, 'senc') || optional(entries, 'saiz') ||
      (flags & ~0x03003b) || (flags & 0x10000)) throw malformed('分片加密或使用了不支持的布局')
  let p = 8
  const origin = flags & 1 ? h.u64(p) : moof
  if (flags & 1) p += 8
  else if (!(flags & 0x20000) && !first) throw malformed('没有明确的字幕分片基址')
  const record = flags & 2 ? h.u32(p) : trex?.u32(8)
  if (flags & 2) p += 4
  const defaultDuration = flags & 8 ? h.u32(p) : trex?.u32(12)
  if (flags & 8) p += 4
  const defaultSize = flags & 16 ? h.u32(p) : trex?.u32(16)
  if (flags & 16) p += 4
  if (flags & 32) p += 4
  if (h.size !== p || record !== 1 || base.size !== (version(base) ? 12 : 8)) throw malformed('字幕分片头异常')
  let time = version(base) ? base.u64(4) : base.u32(4), offset = origin, runs = 0
  for (const { kind, data } of entries) {
    if (kind !== 'trun') continue
    runs++
    const wide = version(data), flags = data.u32(0) & 0xffffff
    const count = data.u32(4)
    if (!count || count > 15000 || (flags & ~0xf05)) throw malformed('字幕分片数量异常')
    let p = 8
    if (flags & 1) { offset = origin + data.i32(p); p += 4 }
    if (flags & 4) p += 4
    const width = 4 * [0x100, 0x200, 0x400, 0x800].filter(bit => flags & bit).length
    if (data.size !== p + width * count) throw malformed('字幕分片索引长度异常')
    for (let i = 0; i < count; i++) {
      const duration = flags & 0x100 ? data.u32(p) : defaultDuration
      if (flags & 0x100) p += 4
      const size = flags & 0x200 ? data.u32(p) : defaultSize
      if (flags & 0x200) p += 4
      if (flags & 0x400) p += 4
      const delta = flags & 0x800 ? (wide ? data.i32(p) : data.u32(p)) : 0
      if (flags & 0x800) p += 4
      if (size === undefined || duration === undefined) throw malformed('字幕分片缺少样本大小或时长')
      emit(reader, ranges, target, offset, size, time + delta, duration)
      offset += size
      time += duration
      if (target.samples % 256 === 0) await reader.step(offset / reader.root.size)
    }
  }
  if (!runs) throw malformed('没有字幕分片样本')
}

export async function mp4(reader: Reader) {
  const top = boxes(reader, reader.root, 8192, true)
  const ranges = top.filter(b => b.kind === 'mdat').map(b => b.data)
  if (!ranges.length) throw malformed('没有本地媒体数据')
  const movie = boxes(reader, one(top, 'moov'))
  const movieScale = scale(one(movie, 'mvhd'))
  const targets = new Map<number, TextTrack>(), ids = new Set<number>()
  let video = false
  for (const { kind, data } of movie) {
    if (kind !== 'trak') continue
    const parts = boxes(reader, data)
    const h = one(parts, 'tkhd')
    const id = h.u32(version(h) ? 20 : 12)
    if (!id || ids.has(id) || ids.size >= 32) throw malformed('轨道编号或数量无效')
    ids.add(id)
    const media = boxes(reader, one(parts, 'mdia'))
    const type = one(media, 'hdlr').ascii(8, 4)
    if (type === 'vide') video = true
    if (!['text', 'sbtl', 'subt', 'clcp'].includes(type)) continue
    const header = one(media, 'mdhd')
    const mediaInfo = boxes(reader, one(media, 'minf'))
    const index = boxes(reader, one(mediaInfo, 'stbl'))
    const descriptions = one(index, 'stsd')
    const records = boxes(reader, descriptions.sub(8), 16)
    if (records.length !== descriptions.u32(4) || !records.length) throw malformed('字幕编码表无效')
    const codec = records[0].kind
    // FFmpeg uses "text" for MOV timed text. Only accept its 3GPP-style
    // descriptor with a font table, not arbitrary legacy chapter markers.
    const descriptor = records[0].data
    const movText = codec === 'text' && type === 'text' && descriptor.size >= 46 &&
      descriptor.ascii(42, 4) === 'ftab' && optional(boxes(reader, descriptor.sub(38), 16), 'ftab')
    let reason = movText || ['tx3g', 'wvtt'].includes(codec) ? '' : '暂不支持此字幕编码'
    if (!reason && (records.length !== 1 || records[0].data.u16(6) !== 1 || descriptions.u32(0) ||
      !localMedia(reader, mediaInfo) || optional(index, 'senc') || optional(index, 'saiz'))) {
      reason = '混合编码、外部引用或加密字幕'
    }
    const track = reader.add(codec, language(header), reason)
    if (!track.read) continue
    const target: TextTrack = {
      track, scale: scale(header), ...editWindow(reader, movieScale, optional(parts, 'edts')),
      regular: false, nextOffset: 0, nextTime: 0, samples: 0,
    }
    targets.set(id, target)
    await sampleTable(reader, ranges, target, index)
  }
  if (!video) throw new Error('文件没有视频轨道')
  if (!targets.size) return
  const trex = defaults(reader, movie)
  let fragments = 0
  for (const box of top) {
    if (box.kind !== 'moof') continue
    let first = true
    for (const item of boxes(reader, box.data)) {
      if (item.kind !== 'traf') continue
      const entries = boxes(reader, item.data)
      const id = one(entries, 'tfhd').u32(4)
      const target = targets.get(id)
      if (target) await fragment(reader, ranges, target, entries, box.offset, first, trex.get(id))
      first = false
    }
    if (++fragments % 32 === 0) await reader.step(box.offset / reader.root.size)
  }
}
