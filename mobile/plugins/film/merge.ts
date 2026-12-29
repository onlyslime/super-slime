import type {
  EncodedPacket, EncodedAudioPacketSource, EncodedVideoPacketSource, Input, InputAudioTrack, InputVideoTrack, Output, Rotation,
} from 'mediabunny'
import type { MobileContext, MobileResult } from '../../plugin.js'
import { MiB, turn, unique } from '../files/shared.js'
import { sizeText, stem } from '../images/core.js'
import { destination, drainCodecs, loadEngine } from './io.js'
import { inspect, openInput, tooLarge, type Engine, type Source } from './plan.js'

interface Clip {
  name: string; info: Source; video: InputVideoTrack; videoCodec: 'avc' | 'vp8' | 'vp9'; videoConfig: VideoDecoderConfig
  audio?: InputAudioTrack; audioCodec?: 'aac' | 'opus'; audioConfig?: AudioDecoderConfig
  rotation: Rotation; origin: number; length: number; offset: number
}
interface Sources { video: EncodedVideoPacketSource; audio?: EncodedAudioPacketSource }
interface Counts { video: number; audio: number }
const incompatible = (reason: string) => new Error(reason + '，请先将所有片段统一转换为同一规格')
const invalid = () => new Error('合并结果的画面或音轨校验未通过，请先统一转换原片')
const timing = () => incompatible('音画边界相差过大或时间戳不连续')

// Decoder configuration records can differ even for H.264 files of identical
// dimensions. Compare the actual bytes, including the codec initialization data.
function matches(a: VideoDecoderConfig | AudioDecoderConfig, b: VideoDecoderConfig | AudioDecoderConfig) {
  const bytes = (description: typeof a.description) => {
    if (!description) return new Uint8Array()
    return ArrayBuffer.isView(description)
      ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
      : new Uint8Array(description)
  }
  const { description: left, ...x } = a, { description: right, ...y } = b
  if (JSON.stringify(x) !== JSON.stringify(y)) return false
  const first = bytes(left), second = bytes(right)
  return first.length === second.length && first.every((n, i) => n === second[i])
}

async function examine(m: Engine, input: Input, file: File, offset: number, first?: Clip): Promise<Clip> {
  if (!file.size) throw new Error('不能合并空视频')
  const info = await inspect(input, true)
  const type = await input.getFormat()
  const mp4 = type === m.MP4
  const [video] = await input.getVideoTracks()
  const [audio] = await input.getAudioTracks()
  const [videoCodec, audioCodec, videoConfig, audioConfig, rotation, flip, aspect] = await Promise.all([
    video.getCodec(), audio?.getCodec(), video.getDecoderConfig(), audio?.getDecoderConfig(),
    video.getRotation(), video.getFlip(), video.getPixelAspectRatio(),
  ])
  if (!videoCodec || (videoCodec !== 'avc' && videoCodec !== 'vp8' && videoCodec !== 'vp9') ||
      (mp4 ? videoCodec !== 'avc' : type !== m.WEBM || videoCodec === 'avc') ||
      (audio && audioCodec !== (mp4 ? 'aac' : 'opus'))) {
    throw incompatible('仅接受 MP4 内的 H.264 / AAC 或 WebM 内的 VP8、VP9 / Opus')
  }
  if (flip || aspect.num !== aspect.den || (!mp4 && rotation)) throw incompatible('不支持镜像、非方形像素或旋转的 WebM')
  if (await video.canBeTransparent()) throw incompatible('不支持带透明通道的片段')
  if (!videoConfig || (mp4 && !videoConfig.description?.byteLength) || (audio && !audioConfig) ||
      (videoConfig.description?.byteLength ?? 0) > 65536 || (audioConfig?.description?.byteLength ?? 0) > 65536) {
    throw incompatible('缺少有效的编码参数')
  }
  if (first) {
    if (first.videoCodec !== videoCodec) throw incompatible('视频容器或编码不一致')
    if (first.rotation !== rotation || first.info.width !== info.width || first.info.height !== info.height) {
      throw incompatible('视频尺寸或方向不一致')
    }
    if (!matches(first.videoConfig, videoConfig)) throw incompatible('视频编码参数或颜色信息不一致')
    if (first.audioCodec !== audioCodec || (!!first.audio !== !!audio) ||
        (first.audioConfig && audioConfig && !matches(first.audioConfig, audioConfig))) {
      throw incompatible('音轨数量、采样率、声道或编码参数不一致')
    }
  }
  const track = info.audio
  if (track && (Math.abs(track.start - info.start) > .045 || Math.abs(track.end - info.end) > .045)) throw timing()
  const origin = Math.min(info.start, track?.start ?? Infinity)
  const length = Math.max(info.end, track?.end ?? -Infinity) - origin
  if (offset + length > 60.05) throw new Error('所有片段合计不能超过 60 秒')
  const key = await new m.EncodedPacketSink(video).getFirstPacket({ verifyKeyPackets: true })
  if (key?.type !== 'key' || Math.abs(key.timestamp - info.start) > .002) throw incompatible('片段必须从完整关键帧开始')
  return {
    name: file.name, video, info, videoCodec, videoConfig, rotation, origin, length, offset,
    ...(audio ? { audio, audioCodec: mp4 ? 'aac' : 'opus', audioConfig: audioConfig! } : {}),
  }
}

async function append(m: Engine, ctx: MobileContext, signal: AbortSignal, clip: Clip, total: number, out: Sources, counts: Counts) {
  const videos = new m.EncodedPacketSink(clip.video).packets(undefined, undefined, { verifyKeyPackets: true })
  const sounds = clip.audio && new m.EncodedPacketSink(clip.audio).packets()
  let lastSound = clip.info.audio?.start, lastTime = 0, frames = 0
  function shift(p: EncodedPacket) {
    const time = p.timestamp - clip.origin
    if (p.sideData.alpha) throw incompatible('不支持带透明通道的片段')
    if (!Number.isFinite(time) || time < -.0001 || !Number.isFinite(p.duration) || p.duration < 0 ||
        time + p.duration > clip.length + .045 || !p.byteLength) throw timing()
    lastTime = Math.min(clip.length, Math.max(lastTime, time))
    return p.clone({ timestamp: clip.offset + Math.max(0, time) })
  }
  try {
    // Preserve decode order within each track. Interleave packets so the muxer
    // doesn't have to keep a whole audio or video track waiting in memory.
    let v = await videos.next(), a = await sounds?.next()
    while (!v.done || (a && !a.done)) {
      signal.throwIfAborted()
      if (a && !a.done && (v.done || a.value.timestamp <= v.value.timestamp)) {
        const p = a.value
        if (!out.audio || lastSound === undefined || Math.abs(p.timestamp - lastSound) > .025 || counts.audio >= 12000) throw timing()
        lastSound = p.timestamp + p.duration
        await out.audio.add(shift(p), counts.audio++ === 0 ? { decoderConfig: clip.audioConfig } : undefined)
        a = await sounds!.next()
      } else if (!v.done) {
        if (++frames > clip.info.frames || (frames === 1 && v.value.type !== 'key')) throw timing()
        await out.video.add(shift(v.value), counts.video++ === 0 ? { decoderConfig: clip.videoConfig } : undefined)
        v = await videos.next()
      }
      if ((counts.audio + counts.video) % 48 === 0) {
        ctx.progress(.2 + .62 * (clip.offset + lastTime) / total, clip.name + ' · 合并音视频')
        await turn(signal)
      }
    }
    if (frames !== clip.info.frames || (clip.info.audio && Math.abs(lastSound! - clip.info.audio.end) > .025)) throw timing()
  } finally {
    await Promise.allSettled([videos.return(), sounds?.return()])
  }
}

async function verify(m: Engine, input: Input, clips: Clip[], counts: Counts, total: number, signal: AbortSignal) {
  const { info, videoCodec, audioCodec, rotation } = clips[0]
  const videos = await input.getVideoTracks(), audios = await input.getAudioTracks()
  if (videos.length !== 1 || audios.length !== Number(!!audioCodec)) throw invalid()
  const video = videos[0], audio = audios[0]
  const [width, height, direction, codec, end, stats] = await Promise.all([
    video.getDisplayWidth(), video.getDisplayHeight(), video.getRotation(), video.getCodec(),
    video.computeDuration(), video.computePacketStats(2401),
  ])
  if (width !== info.width || height !== info.height || direction !== rotation || codec !== videoCodec ||
      !Number.isFinite(end) || Math.abs(end - total) > .08 || stats.packetCount !== counts.video) throw invalid()
  if (audio) {
    const [codec, count, end, channels] = await Promise.all([
      audio.getCodec(), audio.computePacketStats(12001), audio.computeDuration(), audio.getNumberOfChannels(),
    ])
    if (codec !== audioCodec || count.packetCount !== counts.audio || !Number.isFinite(end) ||
        Math.abs(end - total) > .08 || channels !== info.audio?.channels) throw invalid()
  }
  const pictures = new m.VideoSampleSink(video)
  const sounds = audio && new m.AudioSampleSink(audio)
  for (const clip of clips) {
    signal.throwIfAborted()
    // Decode immediately after each seam, including the beginning. A correct
    // container duration alone would miss bad keyframes and a broken audio track.
    const t = clip.offset + .08
    const frame = await pictures.getSample(t)
    try {
      if (!frame || frame.timestamp < clip.offset - .01 || frame.timestamp > t + .01) throw invalid()
    } finally { frame?.close() }
    signal.throwIfAborted()
    if (sounds) {
      const sample = await sounds.getSample(t)
      try {
        if (!sample || !sample.numberOfFrames || sample.timestamp < clip.offset - .025 ||
            sample.timestamp + sample.duration < t - .025) throw invalid()
      } finally { sample?.close() }
    }
  }
  return end
}

export async function merge(ctx: MobileContext): Promise<MobileResult> {
  const m = await loadEngine()
  if (typeof VideoDecoder !== 'function') throw new Error('设备缺少 WebCodecs 解码能力，不能核对合并结果')
  const clips: Clip[] = [], inputs: Input[] = []
  let output: Output | undefined
  let verifying: Promise<number> | undefined
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(new Error('合并超过 3 分钟，请缩短片段')), 180000)
  const signal = AbortSignal.any([ctx.signal, timeout.signal])
  async function join() {
    let total = 0, frames = 0
    for (const [i, file] of ctx.files.entries()) {
      await turn(signal)
      ctx.progress(.2 * i / ctx.files.length, file.name + ' · 检查编码和音画边界')
      const input = openInput(m, file)
      inputs.push(input)
      try {
        const clip = await examine(m, input, file, total, clips[0])
        if ((frames += clip.info.frames) > 2400) throw new Error('所有片段合计最多 2400 帧')
        clips.push(clip)
        total += clip.length
      } catch (err) {
        signal.throwIfAborted()
        throw new Error(file.name + ' · ' + (err instanceof Error && /[\u4E00-\u9FFF]/u.test(err.message) ? err.message : '无法读取视频片段'))
      }
    }
    signal.throwIfAborted()
    const first = clips[0], mp4 = first.videoCodec === 'avc'
    const target = destination(m, { video: first.videoCodec, maxBytes: 24 * MiB })
    output = target.output
    const out = {
      video: new m.EncodedVideoPacketSource(first.videoCodec),
      audio: first.audioCodec && new m.EncodedAudioPacketSource(first.audioCodec),
    }
    output.addVideoTrack(out.video, { rotation: first.rotation })
    if (out.audio) output.addAudioTrack(out.audio)
    await output.start()
    const counts = { video: 0, audio: 0 }
    for (const [i, clip] of clips.entries()) {
      signal.throwIfAborted()
      ctx.progress(.2 + .62 * clip.offset / total, clip.name + ' · 写入片段')
      await append(m, ctx, signal, clip, total, out, counts)
      inputs[i].dispose()
    }
    signal.throwIfAborted()
    ctx.progress(.83, '完成视频封装')
    out.video.close()
    out.audio?.close()
    await output.finalize()
    signal.throwIfAborted()
    const blob = target.blob()
    if (!blob.size || blob.size > 24 * MiB) throw tooLarge()
    ctx.progress(.89, '逐段回读并核对画面与声音')
    signal.throwIfAborted()
    const result = openInput(m, blob)
    inputs.push(result)
    verifying = verify(m, result, clips, counts, total, signal)
    const duration = await verifying
    signal.throwIfAborted()
    ctx.progress(.99, '校验通过')
    const name = unique(ctx.files)(stem(ctx.files[0]) + '_合并.' + (mp4 ? 'mp4' : 'webm'))
    return {
      outputs: [{ name, blob }],
      table: {
        columns: ['片段', '原文件', '合并起点', '片段时长', '画面', '音轨'],
        rows: clips.map((c, i) => [
          i + 1, c.name, c.offset.toFixed(3) + ' 秒', c.length.toFixed(3) + ' 秒',
          `${c.info.width} × ${c.info.height}`, c.audioCodec?.toUpperCase() ?? '无声',
        ]),
      },
      summary: `已合并 ${clips.length} 段 · ${duration.toFixed(2)} 秒 · ${sizeText(blob.size)} · 保留原编码`,
    }
  }
  let interrupt: () => void
  const stopped = new Promise<never>((_, reject) => {
    interrupt = () => reject(signal.reason)
    signal.addEventListener('abort', interrupt, { once: true })
  })
  try {
    signal.throwIfAborted()
    return await Promise.race([join(), stopped])
  } catch (err) {
    signal.throwIfAborted()
    if (err instanceof Error && /[\u4E00-\u9FFF]/u.test(err.message)) throw err
    throw new Error('无法完整合并音视频，请先统一转换片段')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', interrupt!)
    if (signal.aborted && verifying) await drainCodecs(verifying)
    for (const input of inputs) input.dispose()
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {})
  }
}
