import type { MobileContext, MobileResult } from '../../plugin.js'
import { maxSeconds, rate, speechSource } from './source.js'
import { turn, unique } from '../files/shared.js'
import { stamp, webvtt, type Cue } from '../subtitles/parse.js'
import { recognize, type Segment } from './client.js'

let active = false

async function prepare(ctx: MobileContext, kind: 'audio' | 'video') {
  const { signal } = ctx, file = ctx.files[0]
  ctx.progress(.02, '检查媒体长度')
  const { source, seconds } = await speechSource(file, kind, signal, () => ctx.progress(.06, '读取音轨并转换为 16 kHz'))
  const left = source.getChannelData(0)
  const right = source.numberOfChannels === 2 ? source.getChannelData(1) : left
  const pcm = new Float32Array(Math.min(source.length, maxSeconds * rate))
  let energy = 0, peak = 0
  for (let start = 0; start < pcm.length; start += 131072) {
    ctx.progress(.09 + .04 * start / pcm.length, '检查单声道波形')
    await turn(signal)
    const end = Math.min(start + 131072, pcm.length)
    for (let i = start; i < end; i++) {
      const value = (left[i] + right[i]) / 2
      if (!Number.isFinite(value)) throw new Error('音轨包含无效采样值')
      pcm[i] = Math.max(-1, Math.min(1, value))
      energy += pcm[i] ** 2
      peak = Math.max(peak, Math.abs(pcm[i]))
    }
  }
  if (peak < .002 || energy / pcm.length < 1e-8) throw new Error('音轨接近静音，请检查音量和双声道混音')
  return { pcm, duration: Math.round(1000 * Math.min(seconds, pcm.length / rate)) }
}

function cuesFrom(segments: Segment[], duration: number) {
  const cues: Cue[] = []
  let previous = 0, chars = 0
  const invalid = () => new Error('识别结果的时间或内容无效，请换用更短的清晰录音')
  if (segments.length > 240) throw invalid()
  for (const item of segments) {
    if (!Number.isSafeInteger(item?.start) || !Number.isSafeInteger(item.end) ||
        item.start < 0 || item.end < item.start || typeof item.text !== 'string') throw invalid()
    const text = item.text.replace(/\s+/g, ' ').trim()
    if (!text || !/[\p{L}\p{N}]/u.test(text) || /^\[(?:BLANK_AUDIO|SILENCE|MUSIC)\]$/i.test(text)) continue
    if ((item.noSpeechProb ?? 0) > .8 && (item.avgLogprob ?? 0) < -1) continue
    if (text.length > 4096 || (chars += text.length) > 16384 || /[\x00-\x1f\x7f]/.test(text)) throw invalid()
    // Whisper uses an audio window padded with silence. Never let a cue extend
    // beyond the actual sound, or emit a zero-duration segment.
    const start = Math.max(previous, item.start), end = Math.min(duration, item.end)
    if (start >= duration) continue
    if (end <= start || item.start + 100 < previous) throw invalid()
    cues.push({ start, end, text })
    previous = end
  }
  if (!cues.length) throw new Error('未识别出有效人声，请手动选择讲话语言并检查录音')
  return cues
}

function formatText(cues: Cue[], format: string) {
  if (format === 'txt') return cues.map(cue => cue.text).join('\n') + '\n'
  const safe = cues.map(cue => ({
    ...cue, text: cue.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
  }))
  if (format === 'vtt') return webvtt(safe)
  const clock = (value: number) => stamp(value).replace('.', ',')
  return safe.map(({ start, end, text }, i) =>
    `${i + 1}\n${clock(start)} --> ${clock(end)}\n${text}`).join('\n\n') + '\n'
}

export async function run(ctx: MobileContext, kind: 'audio' | 'video'): Promise<MobileResult> {
  if (active) throw new Error('已有转写任务运行中，请等待完成或先取消')
  active = true
  try {
    const { pcm, duration } = await prepare(ctx, kind)
    const segments = await recognize(ctx, pcm)
    ctx.progress(.96, '整理文字和时间码')
    const cues = cuesFrom(segments, duration)
    const format = String(ctx.options.format)
    const content = formatText(cues, format)
    const type = format === 'srt' ? 'application/x-subrip' : format === 'vtt' ? 'text/vtt' : 'text/plain'
    const title = ctx.files[0].name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').trim() || '讲话'
    const name = unique(ctx.files)(title + '_转写.' + format)
    const blob = new Blob([content], { type: type + ';charset=utf-8' })
    await turn(ctx.signal)
    return {
      outputs: [{ name, blob }], text: cues.map(cue => cue.text).join('\n'),
      table: { columns: ['起点', '终点', '识别文字'], rows: cues.map(cue => [stamp(cue.start), stamp(cue.end), cue.text]) },
      summary: `已转写 ${cues.length} 段 · ${format.toUpperCase()} · 文字和时间码需核对`,
    }
  } finally { active = false }
}
