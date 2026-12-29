import { basename } from 'node:path'
import type { Context, Field, Plugin } from '../../shared/plugin.js'
import { each, media, mib, num, outputs, select, stem, type Tick } from './shared.js'

export const videos = ['mp4', 'mkv', 'mov', 'webm', 'm4v', 'avi', 'mpeg', 'mpg', 'ts', 'm2ts', 'mts', 'flv', 'wmv', '3gp']
export const audios = ['mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg', 'opus', 'wma', 'aiff', 'aif', 'mka', 'ac3', 'mp2', 'w64']
export const baseVideo = { category: 'video', input: 'files', extensions: videos, output: 'files', engines: ['ffmpeg', 'ffprobe'] } satisfies Partial<Plugin>
export const baseAudio = { ...baseVideo, category: 'audio', extensions: audios } satisfies Partial<Plugin>

// No URL protocols or playlist demuxers. Reapply input options to each source in a multi-file command.
const demuxers = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,asf,mp3,wav,aac,flac,ogg,aiff,ac3,w64'
const guard = (formats = demuxers) => ['-protocol_whitelist', 'file', '-format_whitelist', formats, '-max_streams', '128']
export function input(file: string, start = 0, duration = 0, subtitle = false): string[] {
  return [
    ...guard(subtitle ? 'srt,webvtt,ass' : demuxers),
    ...(start > 0 ? ['-ss', String(start)] : []),
    ...(duration > 0 ? ['-t', String(duration)] : []),
    '-threads', '2', '-i', file,
  ]
}
interface Stream {
  index: number
  codec_name?: string
  codec_type?: string
  width?: number
  height?: number
  pix_fmt?: string
  channels?: number
  sample_rate?: string
  avg_frame_rate?: string
  duration?: string
  bit_rate?: string
  disposition?: { attached_pic?: number }
  side_data_list?: { rotation?: number }[]
  tags?: { language?: string }
}
interface ProbeResult {
  streams?: Stream[]
  format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string }
}
export interface Details {
  file: string
  duration: number
  videoDuration: number
  width: number
  height: number
  video?: Stream
  audio?: Stream
  subtitles: Stream[]
  source: ProbeResult
}

const numberOrZero = (raw?: string) => Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : 0
export async function probe(ctx: Context, file: string, kind: 'audio' | 'video'): Promise<Details> {
  const fields = [
    'format=format_name,duration,size,bit_rate',
    'stream=index,codec_name,codec_type,width,height,pix_fmt,channels,sample_rate,avg_frame_rate,duration,bit_rate',
    'stream_tags=language', 'stream_disposition=attached_pic', 'stream_side_data=rotation',
  ].join(':')
  let source: ProbeResult
  try {
    const { stdout } = await ctx.exec('ffprobe', [
      '-hide_banner', '-v', 'error', '-of', 'json', '-show_entries', fields, ...guard(), '-i', file,
    ], { timeout: 60000, maxBuffer: 1024 * 1024 })
    source = JSON.parse(stdout)
  } catch (e) {
    ctx.signal.throwIfAborted()
    throw new Error(`无法读取音视频参数，请检查文件格式和 FFprobe 版本。${e instanceof Error ? e.message : ''}`, { cause: e })
  }
  const streams = source.streams ?? []
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find(s => s.codec_type === 'audio')
  const subtitles = streams.filter(s => s.codec_type === 'subtitle')
  if (kind === 'audio' && !audio) throw new Error('文件中没有可用的音轨')
  if (kind === 'video' && !video) throw new Error('文件中没有可用的视频轨道')
  const duration = numberOrZero(source.format?.duration) || Math.max(0, ...streams.map(s => numberOrZero(s.duration)))
  const videoDuration = numberOrZero(video?.duration) || duration
  const rotation = video?.side_data_list?.find(s => s.rotation != null)?.rotation ?? 0
  const swap = Math.abs(rotation) % 180 === 90
  return {
    file, duration, videoDuration, video, audio, subtitles, source,
    width: (swap ? video?.height : video?.width) ?? 0,
    height: (swap ? video?.width : video?.height) ?? 0,
  }
}

export async function ffmpeg(ctx: Context, args: string[], tick: Tick, duration: number, cwd = ctx.tempDir) {
  if (args.join(' ').length > 30000) throw new Error('文件路径总长度过长，请减少一次拼接的数量')
  await ctx.exec('ffmpeg', [
    '-hide_banner', '-nostdin', '-n', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1',
    '-filter_threads', '2', '-filter_complex_threads', '2', ...args,
  ], {
    cwd, timeout: 12 * 3600 * 1000,
    onLine(line) {
      const match = /^out_time_us=(\d+)/.exec(line)
      if (match && duration > 0) {
        const fraction = Math.min(0.99, Number(match[1]) / 1_000_000 / duration)
        tick(fraction, `${Math.floor(fraction * 100)}%`)
      }
    },
  }).catch(error => {
    ctx.signal.throwIfAborted()
    const message = error instanceof Error ? error.message : String(error)
    if (/unknown encoder|encoder .*not found|no such filter|filter not found/i.test(message)) {
      throw new Error('当前 FFmpeg 缺少所需的编码器或滤镜，请改用含常用编解码器的构建。' + message, { cause: error })
    }
    if (/invalid utf-?8/i.test(message)) throw new Error('字幕编码不正确，请先转换为 UTF-8', { cause: error })
    if (/no space left on device/i.test(message)) throw new Error('磁盘剩余空间不足，请检查输出目录和临时目录', { cause: error })
    throw error
  })
}

export const mapVideo = ['-map', '0:V:0', '-map', '0:a:0?', '-sn', '-dn']
export const mapAudio = ['-map', '0:a:0', '-vn', '-sn', '-dn']
export const stripMetadata = ['-map_metadata', '-1', '-map_chapters', '-1']
export const evenPad = 'pad=ceil(iw/2)*2:ceil(ih/2)*2'
export const videoHint = '处理首条视频轨和首条音轨，导出副本不含字幕、章节和附件。'
export const audioHint = '只处理首条音轨，导出副本不含封面和章节。'
export const audioFormats = { mp3: 'MP3', wav: 'WAV · PCM 16 位', m4a: 'M4A · AAC', flac: 'FLAC', opus: 'Opus', ogg: 'Ogg · Vorbis' }
export const audioFormat = (format: string) => select('format', '输出格式', audioFormats, format)
export const bitrate: Field = {
  ...select('bitrate', '音频码率', { 96: '96 kbps', 128: '128 kbps', 192: '192 kbps', 256: '256 kbps', 320: '320 kbps' }, '192'),
  showIf: { key: 'format', value: ['mp3', 'm4a', 'opus', 'ogg'] },
}
export const crf = (quality: number) => num('crf', '压缩强度（CRF）', quality, 15, 38, '数值越小画质越高，文件通常越大')
export const range: Field[] = [
  num('start', '起始时间（秒）', 0, 0, 864000, '从文件开头计时', 0.01),
  num('duration', '截取时长（秒）', 10, 0, 864000, '填 0 截取到结尾', 0.01),
]
export function segment(ctx: Context, duration: number) {
  const start = Number(ctx.options.start ?? 0)
  const length = Number(ctx.options.duration ?? 0)
  if (duration > 0 && start >= duration) throw new Error(`起始时间超出文件时长 ${duration.toFixed(2)} 秒`)
  return { start, length, expected: duration ? Math.min(length || duration, duration - start) : length }
}

export function videoCodec(format = 'mp4', quality = 21, preset = 'fast') {
  const codecs = format === 'webm'
    ? ['-c:v', 'libvpx-vp9', '-b:v', '0', '-row-mt', '1', '-cpu-used', '4', '-c:a', 'libopus']
    : ['-c:v', 'libx264', '-preset', preset, '-c:a', 'aac']
  return [
    ...stripMetadata, ...codecs, '-threads:v', '4', '-crf', String(quality), '-pix_fmt', 'yuv420p', '-b:a', '160k',
    ...(['mp4', 'mov'].includes(format) ? ['-movflags', '+faststart'] : []),
  ]
}
export function audioCodec(format: string, rate = '192', channels = 2) {
  const encoders: Record<string, string> = {
    mp3: 'libmp3lame', m4a: 'aac', wav: 'pcm_s16le', flac: 'flac', opus: 'libopus', ogg: 'libvorbis',
  }
  if (!Object.hasOwn(encoders, format)) throw new Error('不支持该音频格式')
  const args = [...stripMetadata, '-c:a', encoders[format]]
  if (!['wav', 'flac'].includes(format)) {
    if (channels > 2 && format !== 'ogg') args.push('-ac', '2')
    // libvorbis rejects high target bitrates for mono recordings.
    if (format === 'ogg') args.push('-ar', '48000', '-ac', '2')
    args.push('-b:a', `${rate}k`)
  }
  return args
}

interface ExportPlan { name: string; args: string[]; duration?: number }
export function transcode(kind: 'video' | 'audio', plan: (ctx: Context, data: Details) => ExportPlan, compareSize = false) {
  return async (ctx: Context) => {
    const files = await each(ctx, async (file, tick) => {
      const data = await probe(ctx, file, kind)
      const task = plan(ctx, data)
      const path = ctx.output(`${stem(file)}_${task.name}`)
      await ffmpeg(ctx, [...task.args, path], tick, task.duration ?? data.duration)
      return path
    })
    return outputs(files, compareSize ? ctx.files : undefined)
  }
}

function frameRate(value?: string) {
  const [a, b] = (value ?? '').split('/').map(Number)
  if (!a || !b) return '—'
  return `${Number((a / b).toFixed(3))} fps`
}
function durationLabel(seconds: number) {
  if (!seconds) return '未知'
  const ms = Math.round(seconds * 1000)
  return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
    .map(x => String(x).padStart(2, '0')).join(':') + '.' + String(ms % 1000).padStart(3, '0')
}
export function inspectAv(kind: 'audio' | 'video'): Plugin {
  const audio = kind === 'audio'
  return media({
    ...(audio ? baseAudio : baseVideo), id: `${kind}.info`, engines: ['ffprobe'],
    name: audio ? '音频信息' : '视频参数分析', icon: audio ? 'AudioLines' : 'Film', output: 'table',
    description: audio ? '查看编码、时长、采样率、声道和码率' : '查看分辨率、帧率、编解码器和字幕轨',
    keywords: ['ffprobe', '媒体信息', '码率', '轨道', 'info', 'metadata'],
    async run(ctx) {
      const rows = await each(ctx, async file => {
        const { source, duration } = await probe(ctx, file, kind)
        const info = source.format ?? {}
        return (source.streams ?? []).map(stream => {
          const type = stream.disposition?.attached_pic ? '封面' : stream.codec_type === 'video' ? '视频'
            : stream.codec_type === 'audio' ? '音频' : stream.codec_type === 'subtitle' ? '字幕' : '其他'
          const params = stream.codec_type === 'video'
            ? `${stream.width} × ${stream.height} · ${frameRate(stream.avg_frame_rate)} · ${stream.pix_fmt ?? '—'}`
            : stream.codec_type === 'audio' ? `${stream.sample_rate ?? '—'} Hz · ${stream.channels ?? '—'} 声道`
              : `${stream.tags?.language ?? '—'}`
          return [
            basename(file), durationLabel(duration), `${stream.index} · ${type}`, stream.codec_name ?? '—', params,
            stream.bit_rate ? Math.round(Number(stream.bit_rate) / 1000) : '—',
            info.bit_rate ? Math.round(Number(info.bit_rate) / 1000) : '—',
            mib(Number(info.size ?? 0)),
          ]
        })
      })
      return {
        table: { columns: ['文件', '文件时长', '轨道', '编码', '参数', '轨道 kbps', '总 kbps', '大小'], rows: rows.flat() },
        summary: `${rows.length} 个文件 · ${rows.reduce((n, r) => n + r.length, 0)} 条轨道`,
      }
    },
  })
}
