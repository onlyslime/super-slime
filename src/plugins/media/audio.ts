import { constants } from 'node:fs'
import { copyFile, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context, Plugin } from '../../shared/plugin.js'
import {
  audioCodec, audioFormat, audioFormats, audioHint, baseAudio, baseVideo, bitrate, ffmpeg, input,
  inspectAv, mapAudio, probe, range, segment, stripMetadata, transcode,
} from './engine.js'
import { each, media, num, outputs, select, stem, withScratch } from './shared.js'

export function convertAudio(kind: 'video' | 'audio'): Plugin {
  const video = kind === 'video'
  return media({
    ...(video ? baseVideo : baseAudio),
    id: video ? 'video.audio' : 'audio.convert', name: video ? '视频提取音频' : '音频格式转换',
    description: video ? '从本地视频提取首条音轨，另存为 MP3 或 WAV 等' : '批量转换 MP3、WAV、M4A、FLAC、Opus 和 Ogg',
    icon: video ? 'AudioWaveform' : 'Music', keywords: ['转码', '音乐', '提取音轨', 'mp3', 'wav', 'convert'],
    produces: Object.keys(audioFormats),
    fields: [
      audioFormat('mp3'), bitrate,
      select('sampleRate', '采样率', { same: '由编码器自动匹配', 16000: '16 kHz · 语音', 44100: '44.1 kHz', 48000: '48 kHz' }, 'same',
        'Ogg 使用 48 kHz 双声道，Opus 使用 48 kHz'),
      { type: 'checkbox', key: 'mono', label: '转换为单声道（Ogg 除外）', default: false },
    ],
    hint: audioHint,
    run: transcode(kind, (ctx, data) => {
      if (!data.audio) throw new Error('视频没有可提取的音轨')
      const { format, sampleRate, mono } = ctx.options
      const args = [
        ...input(data.file), ...mapAudio,
        ...audioCodec(String(format), String(ctx.options.bitrate ?? 192), data.audio.channels),
      ]
      if (mono && format !== 'ogg') args.push('-ac', '1')
      if (sampleRate !== 'same' && format !== 'ogg' && format !== 'opus') args.push('-ar', String(sampleRate))
      return { name: `${video ? '音轨' : '转换'}.${format}`, args }
    }),
  })
}

const trim = media({
  ...baseAudio, id: 'audio.trim', name: '音频裁剪', icon: 'Scissors',
  description: '按秒精确截取录音或播客片段', keywords: ['剪辑', '截取', '分段', 'trim'],
  fields: [...range, audioFormat('wav'), bitrate], produces: Object.keys(audioFormats), hint: audioHint,
  run: transcode('audio', (ctx, data) => {
    const { start, length, expected } = segment(ctx, data.duration)
    return {
      name: `片段.${ctx.options.format}`, duration: expected,
      args: [
        ...input(data.file, start, length), ...mapAudio,
        ...audioCodec(String(ctx.options.format), String(ctx.options.bitrate ?? 192), data.audio?.channels),
      ],
    }
  }),
})

const merge = media({
  ...baseAudio, id: 'audio.merge', name: '音频合并', icon: 'ListMusic',
  description: '按顺序拼接多个音频文件，自动统一采样率', keywords: ['拼接', '组合', 'concat', 'merge'],
  minFiles: 2, maxFiles: 32, produces: Object.keys(audioFormats),
  fields: [audioFormat('mp3'), bitrate],
  hint: '最多 32 段，按列表顺序拼接首条音轨，统一为 48 kHz 双声道。',
  async run(ctx) {
    const inputs: string[] = [], graph: string[] = [], labels: string[] = []
    let duration = 0
    for (const [i, file] of ctx.files.entries()) {
      ctx.signal.throwIfAborted()
      ctx.progress(0.1 * i / ctx.files.length, `读取第 ${i + 1} 段`)
      const data = await probe(ctx, file, 'audio')
      duration += data.duration
      inputs.push(...input(file))
      graph.push(`[${i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`)
      labels.push(`[a${i}]`)
    }
    graph.push(`${labels.join('')}concat=n=${ctx.files.length}:v=0:a=1[a]`)
    const out = ctx.output(`${stem(ctx.files[0])}_合并.${ctx.options.format}`)
    await ffmpeg(ctx, [
      ...inputs, '-filter_complex', graph.join(';'), '-map', '[a]',
      ...audioCodec(String(ctx.options.format), String(ctx.options.bitrate ?? 192)), out,
    ], v => ctx.progress(0.1 + v * 0.89, '正在合并音轨'), duration)
    return outputs([out])
  },
})

const gain = media({
  ...baseAudio, id: 'audio.volume', name: '音量调整', icon: 'Volume2',
  description: '按分贝批量放大或减小音量，可限制峰值', keywords: ['增益', '音量', 'volume', 'dB'],
  fields: [
    num('gain', '音量增益（dB）', 3, -60, 24, '正值放大，负值减小', 0.5),
    { type: 'checkbox', key: 'limit', label: '启用峰值限制，降低爆音风险', default: true },
    audioFormat('wav'), bitrate,
  ],
  produces: Object.keys(audioFormats), hint: audioHint,
  run: transcode('audio', (ctx, data) => {
    const limit = ctx.options.limit ? ',alimiter=limit=0.98:level=false:latency=true' : ''
    return {
      name: `调音.${ctx.options.format}`,
      args: [
        ...input(data.file), ...mapAudio, '-af', `volume=${ctx.options.gain}dB${limit}`,
        ...audioCodec(String(ctx.options.format), String(ctx.options.bitrate ?? 192), data.audio?.channels),
      ],
    }
  }),
})

const denoise = media({
  ...baseAudio, id: 'audio.denoise', name: '音频降噪', icon: 'MicVocal',
  description: '用频谱滤波减弱录音中的持续背景噪声', keywords: ['录音', '去噪', 'afftdn', 'denoise'],
  fields: [
    num('reduction', '降噪幅度（dB）', 12, 1, 36, '过强可能损失声音细节'),
    num('floor', '初始噪声底（dB）', -50, -80, -20),
    { type: 'checkbox', key: 'track', label: '自动跟踪噪声变化', default: true },
    audioFormat('wav'), bitrate,
  ],
  produces: Object.keys(audioFormats), hint: '适合风扇声、空调声等平稳噪声。' + audioHint,
  run: transcode('audio', (ctx, data) => ({
    name: `降噪.${ctx.options.format}`,
    args: [
      ...input(data.file), ...mapAudio, '-af',
      `afftdn=nr=${ctx.options.reduction}:nf=${ctx.options.floor}:tn=${ctx.options.track ? 1 : 0}`,
      ...audioCodec(String(ctx.options.format), String(ctx.options.bitrate ?? 192), data.audio?.channels),
    ],
  })),
})

export function recognize(kind: 'audio' | 'video'): Plugin {
  const video = kind === 'video'
  return media({
    ...(video ? baseVideo : baseAudio),
    id: `${kind}.transcribe`, name: video ? '视频语音转字幕' : '音频转文字',
    description: video ? '用本地 Whisper 模型生成 SRT 或 VTT 字幕' : '离线转写录音，导出文本或带时间轴的字幕',
    keywords: ['语音识别', '转写', '录音', '字幕', 'whisper', 'speech', 'ASR'], icon: video ? 'Captions' : 'Mic',
    produces: video ? ['srt', 'vtt'] : ['txt', 'srt', 'vtt'], engines: ['ffmpeg', 'ffprobe', 'whisper', 'whisper-model'],
    fields: [
      select('language', '录音语言', {
        auto: '自动检测', zh: '中文', en: '英语', ja: '日语', ko: '韩语', fr: '法语', es: '西班牙语', de: '德语',
      }, 'auto'),
      select('format', '导出格式', {
        ...(video ? {} : { txt: 'TXT 纯文本' }), srt: 'SRT 字幕', vtt: 'WebVTT 字幕',
      }, video ? 'srt' : 'txt'),
      num('threads', '处理线程数', 4, 1, 16),
    ],
    hint: '仅在本机运行 whisper.cpp。中文请使用多语言模型，英文专用模型无法转写中文。结果需要人工校对。',
    async run(ctx: Context) {
      const model = ctx.engine('whisper-model')
      const format = String(ctx.options.format)
      const files = await each(ctx, (file, tick) => withScratch(ctx, async scratch => {
        const data = await probe(ctx, file, kind)
        if (!data.audio) throw new Error('文件中没有可转写的音轨')
        // Relative ASCII names avoid Unicode issues in older whisper-cli Windows builds.
        const wav = join(scratch, 'input.wav')
        await ffmpeg(ctx, [
          ...input(file), ...mapAudio, ...stripMetadata, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav,
        ], v => tick(0.15 * v, '准备音轨'), data.duration)
        tick(0.15, '本地识别中')
        await ctx.exec('whisper', [
          '-m', model, '-f', 'input.wav', '-l', String(ctx.options.language),
          '-t', String(ctx.options.threads), '-ng', '-pp', '-of', 'result', `-o${format}`,
        ], {
          cwd: scratch, timeout: 12 * 3600 * 1000,
          onLine(line) {
            const n = /progress\s*=\s*(\d+)%/.exec(line)
            if (n) tick(0.15 + 0.84 * Number(n[1]) / 100, '本地识别中')
          },
        })
        const source = join(scratch, `result.${format}`)
        const info = await stat(source).catch(() => undefined)
        if (!info?.size || (info.size < 1024 && !(await readFile(source, 'utf8')).replace(/^WEBVTT/, '').trim())) {
          throw new Error('未识别出语音，请检查音量、语言及模型设置')
        }
        const out = ctx.output(`${stem(file)}_转写.${format}`)
        await copyFile(source, out, constants.COPYFILE_EXCL)
        return out
      }))
      return outputs(files)
    },
  })
}

export const audioTools: Plugin[] = [convertAudio('audio'), trim, merge, gain, denoise, recognize('audio'), inspectAv('audio')]
