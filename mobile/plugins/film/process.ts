import type { Conversion, ConversionAudioOptions, ConversionVideoOptions, Input, Output } from 'mediabunny'
import { destination, drainCodecs, loadEngine } from './io.js'
import type { MobileContext, MobileOutput } from '../../plugin.js'
import { MiB, turn, unique } from '../files/shared.js'
import { sizeText, stem } from '../images/core.js'
import { inspect, openInput, plan, tooLarge, type Action, type Budget, type Engine, type Plan } from './plan.js'

const labels: Record<Action, string> = { convert: '转换', compress: '压缩', trim: '片段', resize: '缩放', crop: '裁切', speed: '变速' }
const alternative = (spec: Plan) => spec.video === 'avc' ? 'WebM' : 'MP4'
const unsupported = () => new Error('当前 WebView 缺少视频编解码支持，请改用支持 WebCodecs 的新版浏览器')
const invalid = () => new Error('输出轨道、尺寸或时长校验未通过，已停止导出')

async function codecs(m: Engine, spec: Plan) {
  const video: ConversionVideoOptions = {
    codec: spec.video, quality: new m.Quality({ bitrate: spec.bitrate }),
    width: spec.width, height: spec.height, fit: spec.fit, crop: spec.crop,
    forceTranscode: true, allowTransformationMetadata: false,
  }
  if (spec.rate !== 1) {
    video.process = sample => {
      sample.setTimestamp(sample.timestamp / spec.rate)
      sample.setDuration(sample.duration / spec.rate)
      return sample
    }
  }
  if (!await m.canEncodeVideo(spec.video, { width: spec.width, height: spec.height, quality: video.quality, frameRate: spec.fps })) {
    throw new Error('设备无法按所选尺寸编码视频，请降低分辨率或改用 ' + alternative(spec))
  }
  if (!spec.audio) return { video }
  const audio: ConversionAudioOptions = {
    codec: spec.audio, sampleRate: 48000, numberOfChannels: spec.channels, forceTranscode: true,
    quality: new m.Quality({ bitrate: spec.audioBitrate }),
  }
  if (!await m.canEncodeAudio(spec.audio, { numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate, quality: audio.quality })) {
    throw new Error('设备无法编码 ' + spec.audio.toUpperCase() + ' 音轨，已停止以保留声音。请尝试 ' + alternative(spec))
  }
  if (spec.rate !== 1) {
    // The streaming resampler prepares the right number of PCM frames for
    // playback at 48 kHz. Changing their playback rate shifts pitch too.
    const sourceRate = 48000 / spec.rate
    audio.sampleRate = sourceRate
    audio.processedSampleRate = 48000
    audio.processedNumberOfChannels = spec.channels
    audio.process = sample => {
      // The upstream resampler emits up to five seconds at the intermediate rate.
      if (sample.sampleRate !== sourceRate || sample.numberOfChannels !== spec.channels || sample.numberOfFrames > sourceRate * 5) {
        throw new Error('设备无法按指定倍速处理本段音轨')
      }
      const data = new Float32Array(sample.numberOfFrames * spec.channels)
      sample.copyTo(data, { format: 'f32', planeIndex: 0 })
      return new m.AudioSample({
        data, format: 'f32', numberOfChannels: spec.channels,
        sampleRate: 48000, timestamp: sample.timestamp / spec.rate,
      })
    }
  }
  return { video, audio }
}

async function verify(input: Input, spec: Plan) {
  const [videos, audios] = await Promise.all([input.getVideoTracks(), input.getAudioTracks()])
  if (videos.length !== 1 || audios.length !== Number(!!spec.audio)) throw invalid()
  const video = videos[0], audio = audios[0]
  const [width, height, codec, start, end, stats] = await Promise.all([
    video.getDisplayWidth(), video.getDisplayHeight(), video.getCodec(), video.getFirstTimestamp(),
    video.computeDuration(), video.computePacketStats(spec.rate !== 1 ? 2401 : 2),
  ])
  const seconds = end - start
  if (width !== spec.width || height !== spec.height || codec !== spec.video || stats.packetCount < 1 ||
      !Number.isFinite(seconds) || seconds <= 0 || Math.abs(start) > .2 ||
      Math.abs(seconds - spec.seconds) > Math.max(.15, 1.5 / spec.fps) ||
      (spec.rate !== 1 && Math.abs(stats.packetCount - spec.seconds * spec.fps) > 1.2)) throw invalid()
  if (audio) {
    const [format, channels, first, last, packets, sampleRate] = await Promise.all([
      audio.getCodec(), audio.getNumberOfChannels(), audio.getFirstTimestamp(), audio.computeDuration(), audio.computePacketStats(2), audio.getSampleRate(),
    ])
    if (format !== spec.audio || channels !== spec.channels || sampleRate !== 48000 || !Number.isFinite(last - first) || last <= first ||
      Math.abs(last - first - spec.audioSeconds) > .2 || packets.packetCount < 1) throw invalid()
  }
  return seconds
}

async function processFile(m: Engine, ctx: MobileContext, action: Action, file: File, index: number, left: Budget) {
  let previous = 0
  const tick = (fraction: number, message: string) => {
    if (!Number.isFinite(fraction)) return
    previous = Math.max(previous, Math.min(1, fraction))
    ctx.progress((index + previous) / ctx.files.length, file.name + ' · ' + message)
  }
  tick(0, '检查视频和音轨')
  if (!file.size) throw new Error('不能处理空视频')
  const input = openInput(m, file)
  let conversion: Conversion | undefined, output: Output | undefined, check: Input | undefined
  let initializing: Promise<Conversion> | undefined, executing: Promise<void> | undefined
  let failure: Error | undefined
  // Capability checks can stall. Interrupt the caller immediately, but keep
  // ownership of any SDK operations that started opening codecs.
  let interrupt: (reason: Error) => void
  const stopped = new Promise<never>((_, reject) => { interrupt = reject })
  const wait = <T>(operation: Promise<T>) => Promise.race([operation, stopped])
  const release = async () => {
    // init() probes the first frame with a separate temporary output. It has
    // no cancel handle until it settles. Never start a late conversion.
    if (!conversion && initializing) conversion = await initializing.catch(() => undefined)
    if (conversion && conversion.state !== 'done' && conversion.state !== 'canceled') {
      await conversion.cancel().catch(() => {})
    }
    // execute() can start canceling internally on error. Output.cancel() is
    // idempotent and joins that close, while the track pumps unwind separately.
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {})
    await executing?.catch(() => {})
  }
  const stop = (err: Error) => {
    failure ??= err
    interrupt(failure)
  }
  const abort = () => stop(new DOMException('已取消', 'AbortError'))
  const timeout = setTimeout(() => stop(new Error('单份转码超过 3 分钟，请降低分辨率或缩短视频')), 180000)
  const ensure = () => { if (failure) throw failure; ctx.signal.throwIfAborted() }
  ctx.signal.addEventListener('abort', abort, { once: true })
  try {
    ensure()
    const source = await wait(inspect(input))
    ensure()
    const spec = plan(source, action, ctx.options, left)
    tick(.05, '检查本机编解码能力')
    ensure()
    const config = await wait(codecs(m, spec))
    ensure()
    const target = destination(m, spec)
    output = target.output
    initializing = m.Conversion.init({
      input, output, ...config, copy: false, tags: {}, showWarnings: false,
      trim: { start: spec.start, end: spec.end },
    })
    conversion = await wait(initializing)
    ensure()
    if (!conversion.isValid || conversion.discardedTracks.length || conversion.utilizedTracks.length !== (spec.audio ? 2 : 1)) {
      throw new Error('设备无法完整保留所选视频和音轨，请尝试 ' + alternative(spec))
    }
    conversion.onProgress = fraction => {
      if (failure) return
      try { tick(.08 + Math.min(1, fraction) * .84, spec.audio ? '转码视频与音频' : '转码视频') }
      catch (err) { stop(err instanceof Error ? err : new Error('进度回调失败')) }
    }
    executing = conversion.execute()
    await wait(executing)
    ensure()
    input.dispose()
    const blob = target.blob()
    if (!blob.size || blob.size > spec.maxBytes) throw tooLarge()
    tick(.94, '回读并核对轨道、尺寸与时长')
    ensure()
    check = openInput(m, blob)
    const duration = await wait(verify(check, spec))
    ensure()
    left.bytes -= blob.size
    tick(1, '校验通过')
    return { blob, spec, duration, missingMatrix: source.missingMatrix }
  } catch (err) {
    ensure()
    if (err instanceof Error && /[\u4E00-\u9FFF]/u.test(err.message)) throw err
    throw new Error('无法完成短视频转码，请检查文件是否完整、设备是否支持所选格式，或降低分辨率')
  } finally {
    clearTimeout(timeout)
    ctx.signal.removeEventListener('abort', abort)
    if (output && output.state !== 'finalized') {
      await drainCodecs(release())
      if (output.state === 'pending' || output.state === 'started') void output.cancel().catch(() => {})
    }
    check?.dispose()
    input.dispose()
  }
}

function savings(before: number, after: number) {
  const change = 100 * (after - before) / before
  return (change > 0 ? '增加 ' : '减少 ') + Math.abs(change).toFixed(1) + '%'
}

export async function runFilm(ctx: MobileContext, action: Action) {
  if (typeof VideoDecoder !== 'function' || typeof VideoEncoder !== 'function') throw unsupported()
  const m = await loadEngine()
  const left: Budget = { pixels: 1_000_000_000, bytes: 32 * MiB }
  const outputs: MobileOutput[] = [], allocate = unique(ctx.files), rows: string[][] = []
  let inputBytes = 0, outputBytes = 0, clipped = false, untagged = false
  for (const [index, file] of ctx.files.entries()) {
    await turn(ctx.signal)
    try {
      const { blob, spec, duration, missingMatrix } = await processFile(m, ctx, action, file, index, left)
      untagged ||= missingMatrix
      inputBytes += file.size
      outputBytes += blob.size
      clipped ||= spec.clipped
      const name = allocate(stem(file) + '_' + (action === 'speed' ? spec.rate + '倍速' : labels[action]) + '.' + ctx.options.format)
      outputs.push({ name, blob })
      rows.push([
        name, `${spec.width} × ${spec.height}`, duration.toFixed(2) + ' 秒',
        spec.audio ? spec.audio.toUpperCase() + (spec.channels === 1 ? ' · 单声道' : ' · 双声道') : '原片无声',
        sizeText(file.size), sizeText(blob.size), savings(file.size, blob.size),
      ])
    } catch (err) {
      ctx.signal.throwIfAborted()
      throw new Error(file.name + ' · ' + (err instanceof Error ? err.message : '视频处理失败'))
    }
  }
  return {
    outputs, table: { columns: ['输出文件', '分辨率', '时长', '音轨', '原始大小', '副本大小', '体积变化'], rows },
    summary: `已生成 ${outputs.length} 份视频 · ${sizeText(outputBytes)}` +
      (action === 'compress' ? ' · ' + savings(inputBytes, outputBytes) : '') + (clipped ? ' · 已按片尾截短' : '') +
      (action === 'speed' ? ' · ' + ctx.options.rate + ' 倍速，声音随速度变调' : '') +
      (untagged ? ' · 原片缺少色彩矩阵标记，设备解码可能产生色差' : ''),
  }
}
