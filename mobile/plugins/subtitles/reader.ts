import { MiB, turn } from '../files/shared.js'
import type { Cue } from './parse.js'

export const malformed = (reason = '数据区间或长度异常') => new Error('字幕容器' + reason + '，请检查视频是否完整')

// All offsets are relative to the current parent. Numeric reads cannot cross
// the parent boundary. Subranges alias one capped input buffer, never a copy.
export class Part {
  readonly view: DataView
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  }
  get size() { return this.bytes.length }
  get at() { return this.bytes.byteOffset }
  check(p: number, n: number) {
    if (!Number.isSafeInteger(p) || !Number.isSafeInteger(n) || p < 0 || n < 0 || n > this.size - p) throw malformed()
  }
  sub(p: number, n = this.size - p) {
    this.check(p, n)
    return new Part(this.bytes.subarray(p, p + n))
  }
  u8(p: number) { this.check(p, 1); return this.view.getUint8(p) }
  u16(p: number) { this.check(p, 2); return this.view.getUint16(p) }
  i16(p: number) { this.check(p, 2); return this.view.getInt16(p) }
  u32(p: number) { this.check(p, 4); return this.view.getUint32(p) }
  i32(p: number) { this.check(p, 4); return this.view.getInt32(p) }
  u64(p: number, signed = false) {
    this.check(p, 8)
    const n = Number(signed ? this.view.getBigInt64(p) : this.view.getBigUint64(p))
    if (!Number.isSafeInteger(n)) throw malformed('整数超过安全范围')
    return n
  }
  ascii(p = 0, n = this.size) {
    this.check(p, n)
    if (n > 96) throw malformed('标识过长')
    return String.fromCharCode(...this.bytes.subarray(p, p + n)).replace(/\0+$/, '')
  }
}

export interface Track {
  index: number; lang: string; codec: string; reason: string; read: boolean; cues: Cue[]
}

export class Reader {
  readonly tracks: Track[] = []
  private nodes = 0
  private raw = 0
  private total = 0
  private samples = 0
  private previous = 0
  constructor(readonly root: Part, readonly signal: AbortSignal, private track: number, private report: (v: number) => void) {}
  node() {
    if (++this.nodes > 160000) throw malformed('结构过于复杂')
  }
  async step(position: number) {
    this.previous = Math.min(1, Math.max(this.previous, position))
    this.report(this.previous)
    await turn(this.signal)
  }
  add(codec: string, lang: string, reason = '') {
    const index = this.tracks.length + 1
    if (index > 12) throw new Error('每份视频最多 12 条字幕轨')
    const item: Track = {
      index, lang: /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/.test(lang) ? lang : 'und',
      codec: /^[a-z0-9_.\/-]{1,48}$/i.test(codec) ? codec : '未知编码',
      reason, read: !reason && (this.track === 0 || this.track === index), cues: [],
    }
    this.tracks.push(item)
    return item
  }
  sample(n: number) {
    if (++this.samples > 30000 || n > 16384 || (this.raw += n) > 2 * MiB) {
      throw new Error('字幕样本超过限制，单块最多 16 KB，每份最多 3 万块、2 MB')
    }
  }
  cue(track: Track, start: number, end: number, body: string, markup = false) {
    if (markup) {
      // Remove recognized WebVTT annotations only. Never invoke an HTML parser.
      body = body
        .replace(/<\/?(?:[biu]|ruby|rt|c(?:\.[^.\s<>]{1,48}){0,4}|(?:v|lang)(?: [^<>\n]{1,128})?)>/gi, '')
        .replace(/<(?:\d{2}:)?\d{2}:\d{2}\.\d{3}>/g, '')
        .replace(/&(?:amp|lt|gt|nbsp|lrm|rlm);/g, token => entities[token])
    }
    body = body.replace(/\r\n?/g, '\n').split('\n').filter(line => line.trim()).join('\n').trim()
    if (!body) return
    if (body.length > 8192 || /[\x00-\x08\x0b-\x1f\x7f]/.test(body)) throw new Error('单条字幕过长或含控制字符')
    start = Math.round(start)
    end = Math.round(end)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > 12 * 3600000) {
      throw new Error('字幕时间无效或超过 12 小时，无法准确导出')
    }
    if (track.cues.length >= 5000 || ++this.total > 10000) throw new Error('每轨最多 5000 条字幕，每份视频合计最多 1 万条')
    track.cues.push({ start, end, text: body })
  }
}
const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': '\u00a0', '&lrm;': '\u200e', '&rlm;': '\u200f' }
export function decode(body: Part, allowUtf16 = false) {
  if (body.size > 16384) throw malformed('文字块过长')
  const mark = allowUtf16 && body.size >= 2 ? body.u16(0) : 0
  const charset = mark === 0xfeff ? 'utf-16be' : mark === 0xfffe ? 'utf-16le' : 'utf-8'
  try { return new TextDecoder(charset, { fatal: true }).decode(body.bytes) }
  catch { throw new Error('字幕文字编码无效，请使用 UTF-8 或带字节序标记的 MP4 文字字幕') }
}
