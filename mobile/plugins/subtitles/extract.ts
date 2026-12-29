import type { MobileContext, MobileOutput, MobileResult } from '../../plugin.js'
import { MiB, turn, unique } from '../files/shared.js'
import { loadEngine } from '../film/io.js'
import { matroska } from './matroska.js'
import { mp4 } from './mp4.js'
import { Part, Reader, type Track } from './reader.js'
import { stamp, webvtt } from './parse.js'

type Engine = Awaited<ReturnType<typeof loadEngine>>
type Report = (value: number, label: string) => void

async function readBytes(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  const stream = new FileReader()
  const stop = () => stream.abort()
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      stream.onload = () => resolve(stream.result as ArrayBuffer)
      stream.onerror = () => reject(new Error('本地文件读取失败，请重新选择'))
      stream.onabort = () => reject(signal.reason)
      stream.readAsArrayBuffer(file)
    })
  } finally {
    stream.onload = stream.onerror = stream.onabort = null
    signal.removeEventListener('abort', stop)
  }
}

async function read(file: File, m: Engine, number: number, parent: AbortSignal, report: Report) {
  if (!file.size) throw new Error('视频文件为空')
  const timer = new AbortController()
  const alarm = setTimeout(() => timer.abort(new Error('读取字幕超时，请缩短视频后重试')), 30000)
  const signal = AbortSignal.any([parent, timer.signal])
  try {
    const raw = await readBytes(file, signal)
    signal.throwIfAborted()
    report(.08, '识别视频容器')
    const input = new m.Input({
      formats: [m.MP4, m.QTFF, m.WEBM, m.MATROSKA], source: new m.BufferSource(raw),
    })
    let iso: boolean
    try {
      if (!await input.canRead()) throw new Error()
      const type = await input.getFormat()
      iso = type === m.MP4 || type === m.QTFF
    } catch {
      signal.throwIfAborted()
      throw new Error('无法识别文件，请检查是否为完整的 MP4、MOV、WebM 或 MKV 视频')
    } finally { input.dispose() }
    const reader = new Reader(new Part(new Uint8Array(raw)), signal, number,
      progress => report(.12 + .7 * progress, '读取内封文字与时间码'))
    await reader.step(0)
    await (iso ? mp4(reader) : matroska(reader))
    await reader.step(1)
    if (!reader.tracks.length) throw new Error('视频没有内封字幕轨，画面中的硬字幕无法直接提取')
    if (number > reader.tracks.length) throw new Error(`视频仅有 ${reader.tracks.length} 条字幕轨，请调整序号`)
    const tracks = reader.tracks.filter(t => !number || t.index === number)
    if (!tracks.some(t => t.cues.length)) {
      const details = new Set(tracks.map(t => t.reason || '字幕轨为空'))
      throw new Error('没有可提取的文字字幕，' + [...details].join('、'))
    }
    return tracks
  } finally { clearTimeout(alarm) }
}

function render(track: Track, vtt: boolean) {
  track.cues.sort((a, b) => a.start - b.start)
  const safe = (text: string) => (vtt ? text.replaceAll('&', '&amp;') : text)
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  if (vtt) return webvtt(track.cues.map(c => ({ ...c, text: safe(c.text) })))
  const clock = (n: number) => stamp(n).replace('.', ',')
  return track.cues.map(({ start, end, text }, i) =>
    `${i + 1}\n${clock(start)} --> ${clock(end)}\n${safe(text)}`).join('\n\n') + '\n'
}

export async function extract(ctx: MobileContext): Promise<MobileResult> {
  const m = await loadEngine()
  const nameOf = unique(ctx.files)
  const selection = ctx.options.mode === 'one' ? Number(ctx.options.track) : 0
  const vtt = ctx.options.format === 'vtt'
  const type = vtt ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8'
  const outputs: MobileOutput[] = [], rows: (string | number)[][] = []
  let count = 0, size = 0, text: string | undefined
  for (const [i, file] of ctx.files.entries()) {
    const report: Report = (value, label) => ctx.progress((i + value) / ctx.files.length, label + ' · ' + file.name)
    report(.01, '读取本地文件')
    try {
      const tracks = await read(file, m, selection, ctx.signal, report)
      const stem = file.name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').trim() || '视频'
      for (const [j, track] of tracks.entries()) {
        report(.86 + .12 * j / tracks.length, '整理字幕')
        const { index, lang, codec, cues } = track
        let status = track.reason || '字幕轨为空'
        if (cues.length) {
          const body = render(track, vtt)
          const blob = new Blob([body], { type })
          if ((size += blob.size) > 4 * MiB) throw new Error('本批字幕输出超过 4 MB，请减少轨道或分批处理')
          status = nameOf(`${stem}_字幕${index}_${lang}.${vtt ? 'vtt' : 'srt'}`)
          text = !outputs.length && body.length <= 40000 ? body : undefined
          outputs.push({ name: status, blob })
          count += cues.length
        }
        rows.push([file.name, index, lang, codec, cues.length, status])
        await turn(ctx.signal)
      }
    } catch (error) {
      ctx.signal.throwIfAborted()
      throw new Error(file.name + ' · ' + (error instanceof Error ? error.message : '字幕读取失败'))
    }
    report(.99, '完成字幕提取')
  }
  const skipped = rows.length - outputs.length
  return {
    outputs, text, table: { columns: ['原文件', '字幕轨', '语言', '编码', '条数', '输出文件或跳过原因'], rows },
    summary: `已提取 ${outputs.length} 条文字轨，共 ${count} 条字幕` + (skipped ? `，跳过 ${skipped} 条轨道` : ''),
  }
}
