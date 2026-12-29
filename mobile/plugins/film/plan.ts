import type { ConversionVideoOptions, Input, InputAudioTrack } from 'mediabunny'
import type { Options } from '../../../src/shared/plugin.js'
import { MiB } from '../files/shared.js'

export type Action = 'convert' | 'compress' | 'trim' | 'resize' | 'crop' | 'speed'
export type Engine = typeof import('mediabunny')
export interface Budget { pixels: number; bytes: number }
export interface Source {
  width: number; height: number; start: number; end: number
  codedPixels: number; frames: number; fps: number; bitrate: number
  missingMatrix: boolean
  audio?: { channels: number; start: number; end: number }
}
export interface Plan {
  width: number; height: number; fps: number; bitrate: number
  fit: ConversionVideoOptions['fit']; crop?: ConversionVideoOptions['crop']
  start: number; end: number; clipped: boolean; maxBytes: number
  video: 'avc' | 'vp9'; audio?: 'aac' | 'opus'; audioBitrate: number; channels: number
  audioSeconds: number; rate: number; seconds: number
}
const rounded = (n: number) => 2 * Math.round(n / 2)
const down = (n: number) => 2 * Math.floor(n / 2)
const maximumFrames = 2400
export const tooLarge = () => new Error('输出超过单份 24 MB 或本批合计 32 MB，请缩短片段或降低分辨率')

export function openInput(m: Engine, file: Blob) {
  // Explicit local containers only. Playlists and URL-based sources are excluded.
  return new m.Input({ formats: [m.MP4, m.QTFF, m.WEBM, m.MATROSKA], source: new m.BlobSource(file, { maxCacheSize: 2 * MiB }) })
}

function size(width: number, height: number, label: string) {
  if (![width, height].every(n => Number.isInteger(n) && n >= 16 && n <= 1920) || Math.min(width, height) > 1080) {
    throw new Error(label + '每边至少 16 像素，长边最多 1920，短边最多 1080')
  }
}

async function audioInfo(track: InputAudioTrack, remux: boolean) {
  if (typeof AudioDecoder !== 'function' || (!remux && typeof AudioEncoder !== 'function')) {
    throw new Error('当前浏览器缺少音频编解码器，已停止以避免丢失声音')
  }
  const [channels, sampleRate, codec, start, end] = await Promise.all([
    track.getNumberOfChannels(), track.getSampleRate(), track.getCodec(), track.getFirstTimestamp(), track.computeDuration(),
  ])
  if (![1, 2].includes(channels) || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) {
    throw new Error('仅支持单声道或双声道音轨，采样率 8 至 96 kHz')
  }
  if (![start, end].every(Number.isFinite) || end <= start || end - start > 61) throw new Error('音轨时长异常')
  if (!codec || !['aac', 'opus'].includes(codec) || !await track.canDecode()) {
    throw new Error('当前设备无法解码此音轨，请使用 AAC 或 Opus。已停止以避免丢失声音')
  }
  return { channels, start, end }
}

export async function inspect(input: Input, remux = false): Promise<Source> {
  if (!await input.canRead()) throw new Error('无法读取容器，请选择完整的 MP4、MOV、WebM 或 MKV 视频')
  const [videos, audios] = await Promise.all([input.getVideoTracks(), input.getAudioTracks()])
  if (videos.length !== 1) throw new Error('请选择包含一条视频轨道的文件')
  if (audios.length > 1) throw new Error('检测到多条音轨，请先选择需要保留的一条音轨')
  const video = videos[0]
  const [width, height, codedWidth, codedHeight, codec, start, end] = await Promise.all([
    video.getDisplayWidth(), video.getDisplayHeight(), video.getCodedWidth(), video.getCodedHeight(),
    video.getCodec(), video.getFirstTimestamp(), video.computeDuration(),
  ])
  size(width, height, '原始画面')
  if (![codedWidth, codedHeight].every(n => Number.isInteger(n) && n > 0 && n <= 2048) || codedWidth * codedHeight > 2_200_000) {
    throw new Error('原始编码分辨率过大，请先降低至 1080p')
  }
  if (![start, end].every(Number.isFinite) || end - start < .25 || end - start > 60.05) {
    throw new Error('每个视频需有明确时长，限 0.25 至 60 秒')
  }
  if (!codec || !['avc', 'vp8', 'vp9'].includes(codec) || !await video.canDecode()) {
    throw new Error('当前设备无法解码此视频，请使用 H.264、VP8 或 VP9')
  }
  const color = await video.getColorSpace()
  // Some MP4 streams carry BT.2020 matrix metadata without a readable transfer function.
  if (await video.hasHighDynamicRange() || String(color.matrix) === 'bt2020-ncl' || String(color.primaries) === 'bt2020') {
    throw new Error('暂不支持 HDR 或 BT.2020 视频，请先转换为标准动态范围')
  }
  const missingMatrix = !color.matrix
  const stats = await video.computePacketStats(maximumFrames + 1)
  const { packetCount: frames, averagePacketRate: fps, averageBitrate: bitrate } = stats
  if (frames < 2 || frames > maximumFrames || !Number.isFinite(fps) || fps < 1 || fps > 60.5 || !Number.isFinite(bitrate) || bitrate <= 0) {
    throw new Error('仅支持 1 至 60 帧/秒、总计 2 至 2400 帧的短视频')
  }
  const audio = audios[0] ? await audioInfo(audios[0], remux) : undefined
  return { width, height, start, end, codedPixels: codedWidth * codedHeight, frames, fps, bitrate, audio, missingMatrix }
}

function geometry(source: Source, action: Action, options: Options) {
  const w = Number(options.width ?? 0), h = Number(options.height ?? 0)
  if (w % 2 || h % 2) throw new Error('宽高请填写偶数')
  let width = down(source.width), height = down(source.height)
  let fit: Plan['fit'] = 'fill', crop: Plan['crop']
  if (action === 'resize') {
    if (!w && !h) throw new Error('宽度和高度不能同时为 0')
    width = w || rounded(h * source.width / source.height)
    height = h || rounded(w * source.height / source.width)
    if (w && h && options.fit !== 'stretch') fit = options.fit === 'contain' ? 'contain' : 'cover'
  } else if (action === 'crop') {
    const x = Number(options.x ?? 0), y = Number(options.y ?? 0)
    const short = down(Math.min(source.width - x, source.height - y))
    width = w || short
    height = h || short
    const left = options.origin === 'custom' ? x : Math.floor((source.width - width) / 2)
    const top = options.origin === 'custom' ? y : Math.floor((source.height - height) / 2)
    if (left < 0 || top < 0 || left + width > source.width || top + height > source.height || width <= 0 || height <= 0) {
      throw new Error('裁切区域超出原始画面，请检查位置和宽高')
    }
    crop = { left, top, width, height }
  } else if (action === 'compress') {
    const limit = Number(options.maxSide)
    const scale = limit / Math.max(width, height)
    if (limit && scale < 1) { width = rounded(width * scale); height = rounded(height * scale) }
  }
  size(width, height, '输出画面')
  return { width, height, fit, crop }
}

export function plan(source: Source, action: Action, options: Options, left: Budget): Plan {
  const mp4 = options.format === 'mp4'
  const start = Math.max(0, source.start) + Number(options.start ?? 0)
  const length = Number(options.duration ?? 0)
  const end = length > 0 ? Math.min(source.end, start + length) : source.end
  if (start >= source.end) throw new Error('开始时间已超出视频时长')
  if (end - start < .25 - 1e-5) throw new Error('截取片段至少需要 0.25 秒')
  const rate = action === 'speed' ? Number(options.rate) : 1
  const seconds = (end - start) / rate, fps = source.fps * rate
  if (seconds < .25 - 1e-5 || seconds > 60.05) throw new Error('变速后视频需为 0.25 至 60 秒，请换一个倍速或先裁剪')
  if (fps > 60.5) throw new Error('变速后平均帧率超过 60 帧/秒，请降低倍速')
  const { width, height, fit, crop } = geometry(source, action, options)
  // Count the full source so variable frame rates and keyframe pre-roll cannot exceed the budget.
  if ((left.pixels -= source.frames * Math.max(width * height, source.codedPixels)) < 0) {
    throw new Error('本批画面总量超过 10 亿像素，请选择更短、分辨率更低的视频或分批处理')
  }
  const channels = source.audio?.channels ?? 0
  const audioBitrate = channels === 2 ? 128000 : channels ? 96000 : 0
  const audioSeconds = source.audio ? (Math.min(source.audio.end, end) - Math.max(source.audio.start, start)) / rate : 0
  if (source.audio && audioSeconds < .05) throw new Error('所选时段几乎没有音轨数据，已停止以避免丢失声音')
  const base = Math.max(240000, Math.min(6000000, width * height * fps * .14))
  const desired = action === 'compress' ? Math.max(80000, Math.min(base, source.bitrate * Number(options.ratio) / 100)) : base
  const maxBytes = Math.min(left.bytes, 24 * MiB)
  const bitrate = Math.round(desired)
  if ((bitrate + audioBitrate) * seconds / 8 > maxBytes) throw tooLarge()
  return {
    width, height, fit, crop, bitrate, fps, maxBytes, channels, audioBitrate, audioSeconds, rate, seconds,
    video: mp4 ? 'avc' : 'vp9', audio: channels ? (mp4 ? 'aac' : 'opus') : undefined,
    start, end, clipped: length > 0 && start + length > source.end + .005,
  }
}
