import { checkbox, number, select, visible } from '../../src/shared/fields.js'
import type { Field, Options } from '../../src/shared/plugin.js'
import type { MobileContext, MobileOutput, MobileResult, MobileTool } from '../plugin.js'

type Kind = 'video' | 'audio'
type Tick = MobileContext['progress']
const MiB = 1024 * 1024
const maxOutput = 32 * MiB
const maxSeconds = 90
const audio = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'weba']
const video = ['mp4', 'm4v', 'webm', 'mov', 'ogv']
const mime: Record<string, string> = {
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
  opus: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
}
const ext = (file: File) => /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? ''
const rounded = (value: number) => Number(value.toFixed(3))
const yieldTurn = () => new Promise<void>(done => setTimeout(done, 0))
const message = (err: unknown) => err instanceof Error ? err.message : '媒体处理失败'

function settings(fields: Field[], values: Options): Options {
  const options: Options = {}
  for (const field of fields) {
    if (!visible(field, options)) continue
    const value = values[field.key] ?? field.default
    const invalid = () => new Error(`请检查「${field.label}」的取值`)
    if (value == null || (field.required && !String(value).trim())) throw invalid()
    if (field.type === 'number') {
      const n = Number(value)
      if (typeof value === 'boolean' || !Number.isFinite(n) || (field.step === 1 && !Number.isInteger(n))) throw invalid()
      if (n < (field.min ?? -Infinity) || n > (field.max ?? Infinity)) throw invalid()
      options[field.key] = n
    } else {
      if (field.type === 'select' && !field.choices?.some(c => c.value === value)) throw invalid()
      if (field.type === 'checkbox' && typeof value !== 'boolean') throw invalid()
      options[field.key] = value
    }
  }
  return options
}

type Spec = Omit<MobileTool, 'input' | 'category' | 'extensions'> & { category: Kind }
function tool(spec: Spec): MobileTool {
  const extensions = spec.category === 'video' ? video : audio
  const min = spec.minFiles ?? 1, max = spec.maxFiles ?? 6
  const decode = spec.produces?.includes('wav')
  const fileMB = decode ? 16 : 96, batchMB = decode ? 32 : 160
  return {
    ...spec, input: 'files', extensions, maxFiles: max, version: '1.0.0',
    async run(ctx) {
      const progress: Tick = (fraction, label) => {
        ctx.signal.throwIfAborted()
        ctx.progress(fraction, label)
        ctx.signal.throwIfAborted()
      }
      progress(0, '检查本地文件')
      if (ctx.files.length < min || ctx.files.length > max) throw new Error(`请选择 ${min} 至 ${max} 份媒体文件`)
      let total = 0
      for (const file of ctx.files) {
        if (!extensions.includes(ext(file))) throw new Error(`不支持文件格式 · ${file.name}`)
        if (!file.size || file.size > fileMB * MiB) throw new Error(`${file.name} 为空或超过 ${fileMB} MB`)
        if ((total += file.size) > batchMB * MiB) throw new Error(`单次任务最多 ${batchMB} MB，请分批处理`)
      }
      const result = await spec.run({ ...ctx, progress, options: settings(spec.fields ?? [], ctx.options) })
      progress(1, result.summary ?? '处理完成')
      return result
    },
  }
}

async function each(ctx: MobileContext, action: (file: File, tick: Tick) => Promise<void>) {
  for (const [index, file] of ctx.files.entries()) {
    const tick: Tick = (v, label) => ctx.progress((index + v) / ctx.files.length, `${index + 1}/${ctx.files.length} · ${label ?? file.name}`)
    tick(0)
    await yieldTurn()
    ctx.signal.throwIfAborted()
    try { await action(file, tick) }
    catch (err) {
      ctx.signal.throwIfAborted()
      throw new Error(`${file.name} · ${message(err)}`)
    }
    tick(1)
  }
}

class Outputs {
  readonly outputs: MobileOutput[] = []
  private readonly names: Set<string>
  private size = 0
  constructor(files: File[]) { this.names = new Set(files.map(file => file.name.toLowerCase())) }
  add(file: File, label: string, format: string, blob: Blob) {
    if (!blob.size) throw new Error('未生成有效的文件')
    if ((this.size += blob.size) > maxOutput) throw new Error('结果合计超过 32 MB，请降低采样率、图片尺寸或文件数量')
    const raw = file.name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()
    const stem = (Array.from(raw).slice(0, 48).join('') || '媒体') + '_' + label
    let name = `${stem}.${format}`
    for (let i = 2; this.names.has(name.toLowerCase()); i++) name = `${stem} (${i}).${format}`
    this.names.add(name.toLowerCase())
    this.outputs.push({ name, blob })
  }
}

// The browser may finish its native decoder later. An aborted or timed-out result is never used.
function bounded<T>(promise: Promise<T>, signal: AbortSignal, operation: string, ms = 12000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      clear()
      reject(new Error(operation + '超时，请换用较短的文件或检查浏览器格式支持'))
    }, ms)
    const abort = () => { clear(); reject(signal.reason ?? new DOMException('已取消', 'AbortError')) }
    const clear = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
    signal.addEventListener('abort', abort, { once: true })
    promise.then(value => { clear(); resolve(value) }, error => { clear(); reject(error) })
    if (signal.aborted) abort()
  })
}

async function mediaEvent(
  media: HTMLMediaElement, event: 'loadedmetadata' | 'loadeddata' | 'seeked',
  signal: AbortSignal, begin?: () => void,
) {
  signal.throwIfAborted()
  let off = () => {}
  const pending = new Promise<void>((resolve, reject) => {
    const done = () => resolve()
    const failed = () => reject(new Error('无法读取媒体，请确认文件完整、格式和编码受当前浏览器支持'))
    media.addEventListener(event, done, { once: true })
    media.addEventListener('error', failed, { once: true })
    off = () => {
      media.removeEventListener(event, done)
      media.removeEventListener('error', failed)
    }
    if (media.error) failed()
    else begin?.()
  })
  try { await bounded(pending, signal, event === 'seeked' ? '定位视频画面' : '加载媒体') }
  finally { off() }
}

interface Metadata { seconds: number; width: number; height: number }
async function inspect(
  file: File, kind: Kind, signal: AbortSignal, limit: number,
  capture?: (element: HTMLVideoElement, meta: Metadata) => Promise<void>,
): Promise<Metadata> {
  signal.throwIfAborted()
  const element = kind === 'video' ? document.createElement('video') : document.createElement('audio')
  element.preload = capture ? 'auto' : 'metadata'
  element.muted = true
  if (element instanceof HTMLVideoElement) element.playsInline = true
  const url = URL.createObjectURL(file.slice(0, file.size, mime[ext(file)]))
  try {
    await mediaEvent(element, 'loadedmetadata', signal, () => {
      element.src = url
      element.load()
    })
    const seconds = element.duration
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('无法确定媒体时长，请使用有明确时长的本地文件')
    if (seconds > limit + .01) throw new Error(`单个文件时长超过 ${limit} 秒，请先截取较短片段`)
    const meta = { seconds, width: 0, height: 0 }
    if (element instanceof HTMLVideoElement) {
      const width = element.videoWidth, height = element.videoHeight
      if (!width || !height) throw new Error('没有可读取的视频画面')
      if (width > 4096 || height > 4096 || width * height > 9_000_000) throw new Error('视频超过 900 万像素或单边超过 4096，请先降低分辨率')
      Object.assign(meta, { width, height })
      if (capture) await capture(element, meta)
    }
    return meta
  } finally {
    try {
      element.pause()
      element.removeAttribute('src')
      element.load()
    } finally { URL.revokeObjectURL(url) }
  }
}

function wavInfo(bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  if (bytes.byteLength < 36 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) return
  for (let p = 12; p + 8 <= bytes.byteLength;) {
    const length = view.getUint32(p + 4, true)
    if (view.getUint32(p) === 0x666d7420 && length >= 16 && p + 24 <= bytes.byteLength) {
      return { channels: view.getUint16(p + 10, true), rate: view.getUint32(p + 12, true), bits: view.getUint16(p + 22, true) }
    }
    p += 8 + length + (length % 2)
  }
}

const metadataHint = '每份最多 96 MB，合计最多 160 MB。码率按文件总大小估算，格式支持取决于浏览器。'
function info(kind: Kind) {
  const isVideo = kind === 'video'
  return tool({
    id: kind + '.info', category: kind, name: isVideo ? '视频参数分析' : '音频信息', icon: isVideo ? 'Film' : 'AudioLines',
    description: isVideo ? '查看画面尺寸、时长、体积与估算总码率' : '查看时长、体积、估算码率和 WAV 采样参数',
    keywords: ['媒体信息', '分辨率', '码率', '时长', 'info', 'metadata'], output: 'table',
    hint: metadataHint + '每份最多 1 小时。' + (isVideo ? '' : '采样率、位深和声道仅对可识别的 WAV 头部显示。'),
    async run(ctx) {
      const columns = ['文件', '扩展名', '时长（秒）', ...(isVideo ? ['显示宽度', '显示高度'] : ['采样率 Hz', '声道', '位深']), '估算 kbps', '大小（字节）']
      const rows: NonNullable<MobileResult['table']>['rows'] = []
      await each(ctx, async file => {
        const meta = await inspect(file, kind, ctx.signal, 3600)
        const wav = ext(file) === 'wav' ? wavInfo(await bounded(file.slice(0, 4096).arrayBuffer(), ctx.signal, '读取音频头部')) : undefined
        const values = isVideo ? [meta.width, meta.height] : [wav?.rate ?? null, wav?.channels ?? null, wav?.bits ?? null]
        rows.push([file.name, ext(file).toUpperCase(), rounded(meta.seconds), ...values, Math.round(file.size * 8 / (meta.seconds * 1000)), file.size])
      })
      return { table: { columns, rows }, summary: `已读取 ${rows.length} 份${isVideo ? '视频' : '音频'}信息` }
    },
  })
}

// Standard RIFF/WAVE header for little-endian, signed 16-bit interleaved PCM.
function waveHeader(rate: number, channels: number, bytes: number): ArrayBuffer {
  const header = new ArrayBuffer(44), data = new DataView(header)
  const put = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) data.setUint8(offset + i, value.charCodeAt(i))
  }
  put(0, 'RIFF')
  data.setUint32(4, bytes + 36, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, channels, true)
  data.setUint32(24, rate, true)
  data.setUint32(28, rate * channels * 2, true)
  data.setUint16(32, channels * 2, true)
  data.setUint16(34, 16, true)
  put(36, 'data')
  data.setUint32(40, bytes, true)
  return header
}

const rateField = select('sampleRate', 'WAV 采样率', [
  ['16000', '16 kHz · 语音'], ['24000', '24 kHz'], ['44100', '44.1 kHz'], ['48000', '48 kHz'],
], '44100')
const monoField = checkbox('mono', '输出为单声道')
const segment = [
  number('start', '开始时间（秒）', 0, 0, maxSeconds, .01),
  { ...number('length', '截取时长（秒）', 0, 0, maxSeconds, .01), hint: '填 0 截取至结尾' },
]
const gainFields = [
  { ...number('gain', '音量增益（dB）', 3, -60, 24, .5), hint: '正数放大，负数减小' },
  checkbox('limit', '峰值超限时等比降低整段增益', true),
]
const wavHint = '每份最多 90 秒和 16 MB，整批最多 180 秒和 32 MB。导出 16 位 PCM WAV 副本，依赖本机解码能力。'

async function decode(file: File, decoder: OfflineAudioContext, signal: AbortSignal) {
  if (ext(file) === 'wav') {
    const wav = wavInfo(await bounded(file.slice(0, 4096).arrayBuffer(), signal, '读取音频头部'))
    if (wav && wav.channels > 2) throw new Error('仅支持单声道或双声道的音频')
  }
  const bytes = await bounded(file.arrayBuffer(), signal, '读取音频')
  signal.throwIfAborted()
  const buffer = await bounded(decoder.decodeAudioData(bytes).catch(() => {
    throw new Error('没有可解码的音轨，请检查文件编码和浏览器支持')
  }), signal, '解码音频', 20000)
  signal.throwIfAborted()
  if (!buffer.length || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 2) throw new Error('仅支持单声道或双声道的音频')
  if (buffer.duration > maxSeconds + .1 || buffer.sampleRate !== decoder.sampleRate) throw new Error('实际解码时长或采样率超出限制')
  return buffer
}

type Effect = 'trim' | 'volume' | 'merge' | 'convert' | 'audio'
async function encode(
  ctx: MobileContext, samples: AudioBuffer, merge: boolean, available: number, tick: Tick,
) {
  const from = Math.round(Number(ctx.options.start ?? 0) * samples.sampleRate)
  const length = Number(ctx.options.length ?? 0)
  const to = length ? Math.min(from + Math.round(length * samples.sampleRate), samples.length) : samples.length
  if (from >= to) throw new Error('开始时间超出音轨或片段过短，请调整截取范围')
  const channels = ctx.options.mono ? 1 : merge ? 2 : samples.numberOfChannels
  const count = to - from
  const size = count * channels * 2
  if (size > available) throw new Error('WAV 输出合计将超过 32 MB，请降低采样率、选择单声道或缩短片段')
  const left = samples.getChannelData(0), right = samples.numberOfChannels > 1 ? samples.getChannelData(1) : left
  const read = (i: number, c: number) => channels === 1 ? (left[i] + right[i]) / 2 : c === 0 ? left[i] : right[i]
  const block = 131072
  let gain = 10 ** (Number(ctx.options.gain ?? 0) / 20)
  let limited = false, clipped = false
  if (ctx.options.limit) {
    let peak = 0
    for (let p = from; p < to; p += block) {
      tick(.4 + .2 * (p - from) / count, '分析音量峰值')
      await yieldTurn()
      ctx.signal.throwIfAborted()
      const end = Math.min(to, p + block)
      for (let i = p; i < end; i++) {
        for (let c = 0; c < channels; c++) peak = Math.max(peak, Math.abs(read(i, c)))
      }
    }
    if (peak * gain > .98) { gain = .98 / peak; limited = true }
  }
  const parts: ArrayBuffer[] = []
  for (let p = from; p < to; p += block) {
    tick(.6 + .39 * (p - from) / count, '生成 WAV')
    await yieldTurn()
    ctx.signal.throwIfAborted()
    const end = Math.min(to, p + block)
    const bytes = new ArrayBuffer((end - p) * channels * 2), view = new DataView(bytes)
    let position = 0
    for (let i = p; i < end; i++) {
      for (let c = 0; c < channels; c++) {
        const value = read(i, c) * gain
        if (!Number.isFinite(value)) throw new Error('解码产生无效音频样本')
        if (value < -1 || value > 1) clipped = true
        const sample = Math.min(1, Math.max(-1, value))
        view.setInt16(position, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
        position += 2
      }
    }
    parts.push(bytes)
  }
  return { parts, channels, size, count, limited, clipped }
}

const audioJobs: Record<Effect, [string, string, string, string, string[]]> = {
  convert: ['音频转 WAV', 'Music', '批量转换采样率和声道，导出 WAV', '转换', ['转码', '转换', 'convert', 'mp3']],
  trim: ['音频裁剪', 'Scissors', '按起始时间和时长截取音频片段', '片段', ['截取', '剪辑', 'trim']],
  volume: ['音量调整', 'Volume2', '按分贝增减音量，可自动限制峰值', '调音', ['音量', '增益', 'volume', 'dB']],
  merge: ['音频合并', 'ListMusic', '按列表顺序拼接多段录音，统一声道和采样率', '合并', ['合成', '拼接', 'merge']],
  audio: ['视频提取音频', 'AudioWaveform', '从短视频中提取浏览器可解码的音轨', '音轨', ['提取音轨', '音频', 'audio', 'wav']],
}

function wave(job: Effect) {
  const [name, icon, description, label, keywords] = audioJobs[job]
  const kind = job === 'audio' ? 'video' : 'audio'
  const merge = job === 'merge'
  const extra = job === 'volume' ? gainFields : job === 'trim' || job === 'audio' ? segment : []
  return tool({
    id: kind + '.' + job, name, description, keywords: [...keywords, 'WAV'], icon, category: kind,
    output: 'files', produces: ['wav'], minFiles: merge ? 2 : 1,
    fields: [...extra, rateField, monoField],
    hint: (merge ? '按列表顺序拼接，默认双声道。' : '') + wavHint,
    async run(ctx) {
      if (typeof OfflineAudioContext === 'undefined') throw new Error('此浏览器缺少离线音频解码支持')
      const rate = Number(ctx.options.sampleRate)
      const decoder = new OfflineAudioContext(2, 1, rate)
      const output = new Outputs(ctx.files), joined: ArrayBuffer[] = []
      let seconds = 0, decoded = 0, count = 0, pcmBytes = 0, limited = 0, clipped = 0
      const headers = 44 * (merge ? 1 : ctx.files.length)
      await each(ctx, async (file, tick) => {
        const meta = await inspect(file, kind, ctx.signal, maxSeconds)
        if ((seconds += meta.seconds) > 180.02) throw new Error('本批媒体总时长超过 180 秒，请分批处理')
        if (Number(ctx.options.start ?? 0) >= meta.seconds) throw new Error('开始时间超出音轨，请调整截取范围')
        tick(.15, '解码音轨')
        const samples = await decode(file, decoder, ctx.signal)
        if ((decoded += samples.duration) > 180.1) throw new Error('解码后的媒体总时长超过 180 秒')
        tick(.4, '整理音频')
        const result = await encode(ctx, samples, merge, maxOutput - headers - pcmBytes, tick)
        count += result.count
        pcmBytes += result.size
        if (result.limited) limited++
        if (result.clipped) clipped++
        if (merge) joined.push(...result.parts)
        else {
          const header = waveHeader(rate, result.channels, result.size)
          output.add(file, label, 'wav', new Blob([header, ...result.parts], { type: 'audio/wav' }))
        }
      })
      if (merge) {
        const header = waveHeader(rate, ctx.options.mono ? 1 : 2, pcmBytes)
        output.add(ctx.files[0], label, 'wav', new Blob([header, ...joined], { type: 'audio/wav' }))
      }
      const warnings = (limited ? ` · ${limited} 份已限制峰值` : '') + (clipped ? ` · ${clipped} 份出现削波，建议降低增益` : '')
      return { outputs: output.outputs, summary: `${output.outputs.length} 份 WAV · ${rounded(count / rate)} 秒 · ${rate} Hz` + warnings }
    },
  })
}

async function frameAt(media: HTMLVideoElement, time: number, signal: AbortSignal) {
  if (time > 0) await mediaEvent(media, 'seeked', signal, () => { media.currentTime = time })
  if (media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await mediaEvent(media, 'loadeddata', signal)
  signal.throwIfAborted()
  if (media.seeking || media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) throw new Error('当前时间没有可读取的画面')
}

function preview(frame: HTMLCanvasElement): string {
  const small = document.createElement('canvas')
  try {
    const ratio = Math.min(1, 480 / Math.max(frame.width, frame.height))
    small.width = Math.max(1, Math.round(frame.width * ratio))
    small.height = Math.max(1, Math.round(frame.height * ratio))
    const context = small.getContext('2d')
    if (!context) throw new Error('浏览器无法生成缩略图')
    context.drawImage(frame, 0, 0, small.width, small.height)
    return small.toDataURL('image/jpeg', .82)
  } finally { small.width = small.height = 1 }
}

const frame = tool({
  id: 'video.frame', name: '视频抽帧', icon: 'ImagePlay', category: 'video',
  description: '在指定秒数截取画面，或按间隔导出一组图片',
  keywords: ['截图', '提取帧', '封面', 'frame'], output: 'files', produces: ['png', 'jpg'],
  fields: [
    select('mode', '抽帧方式', [['one', '指定时刻'], ['interval', '按间隔连续抽帧']]),
    number('start', '开始时间（秒）', 0, 0, 900, .01),
    { ...number('interval', '抽帧间隔（秒）', 2, .1, 900, .1), showIf: { key: 'mode', value: 'interval' } },
    { ...number('limit', '每个视频最多抽取', 6, 1, 12), showIf: { key: 'mode', value: 'interval' } },
    number('edge', '最长边上限（像素）', 1920, 64, 2048),
    select('format', '图片格式', [['png', 'PNG'], ['jpg', 'JPEG']]),
    { ...number('quality', 'JPEG 质量', 90, 1, 100), showIf: { key: 'format', value: 'jpg' } },
  ],
  hint: '每份最多 15 分钟，单次任务最多 24 张图，共 32 MB。浏览器按时间定位，可能落在邻近视频帧。' + metadataHint,
  async run(ctx) {
    const start = Number(ctx.options.start), interval = Number(ctx.options.interval ?? 0)
    const count = Number(ctx.options.limit ?? 1), format = String(ctx.options.format)
    if (count * ctx.files.length > 24) throw new Error('单次任务最多抽取 24 张图片，请减少每份抽帧数量或文件数')
    const output = new Outputs(ctx.files)
    let image: string | undefined
    await each(ctx, async (file, tick) => {
      await inspect(file, 'video', ctx.signal, 900, async (media, meta) => {
        if (start >= meta.seconds) throw new Error('开始时间超出视频时长')
        const scale = Math.min(1, Number(ctx.options.edge) / Math.max(meta.width, meta.height))
        const canvas = document.createElement('canvas')
        try {
          canvas.width = Math.max(1, Math.round(meta.width * scale))
          canvas.height = Math.max(1, Math.round(meta.height * scale))
          const context = canvas.getContext('2d', { alpha: false })
          if (!context) throw new Error('浏览器无法分配画布，请降低尺寸')
          for (let i = 0; i < count; i++) {
            const time = start + i * interval
            if (time >= meta.seconds) break
            tick(.1 + .88 * i / count, `截取第 ${rounded(time)} 秒`)
            await frameAt(media, time, ctx.signal)
            context.drawImage(media, 0, 0, canvas.width, canvas.height)
            if (!image) image = preview(canvas)
            const type = format === 'jpg' ? 'image/jpeg' : 'image/png'
            const blob = await bounded(new Promise<Blob | null>(resolve => {
              canvas.toBlob(resolve, type, Number(ctx.options.quality ?? 90) / 100)
            }), ctx.signal, '生成图片')
            if (!blob || blob.type !== type) throw new Error('无法生成指定格式，请尝试减小图片尺寸')
            output.add(file, '帧_' + String(Math.round(time * 1000)).padStart(6, '0') + 'ms', format, blob)
          }
        } finally { canvas.width = canvas.height = 1 }
      })
    })
    return { outputs: output.outputs, image, summary: `${ctx.files.length} 份视频 · 提取 ${output.outputs.length} 张图片` }
  },
})

const av: MobileTool[] = [
  wave('convert'), wave('trim'), wave('merge'), wave('volume'), info('audio'),
  wave('audio'), frame, info('video'),
]
export default av

export { inspect, mediaEvent, waveHeader, decode }
