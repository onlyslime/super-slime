import type { EncodedPacket, Input, InputTrack, Output } from 'mediabunny'
import type { MobileContext, MobileResult } from '../../plugin.js'
import { MiB, turn, unique } from '../files/shared.js'
import { sizeText, stem } from '../images/core.js'
import { destination, loadEngine } from '../film/io.js'
import { inspect, openInput, type Engine, type Source } from '../film/plan.js'
import { parse, subtitlePair, webvtt, type Cue } from './parse.js'

const invalid = () => new Error('无法核对字幕、画面或音轨，已停止导出')
type Copy = (packet: EncodedPacket) => Promise<void>
async function copyPackets(
  m: Engine, track: InputTrack, write: Copy, signal: AbortSignal, origin: number,
  duration: number, limit: number, report: (value: number) => void,
) {
  const video = track.type === 'video'
  let count = 0, previous = 0
  for await (const p of new m.EncodedPacketSink(track).packets(undefined, undefined, { verifyKeyPackets: video })) {
    signal.throwIfAborted()
    if (count === 0 && video && p.type !== 'key') throw new Error('WebM 视频必须从关键帧开始')
    const time = p.timestamp - origin
    if (++count > limit || !p.byteLength || p.sideData.alpha || !Number.isFinite(time + p.duration) ||
        time < -.0001 || time > duration + .05 || p.duration < 0) throw new Error('视频或音频数据异常，请先统一转为 WebM')
    await write(p.clone({ timestamp: Math.max(0, time) }))
    if (count % 24 === 0) {
      previous = Math.max(previous, Math.min(1, time / duration))
      report(previous)
      await turn(signal)
    }
  }
  if (!count) throw invalid()
  report(1)
  return count
}

// The installed Mediabunny release only exposes video and audio on read.
// Check the WebM codec marker and ordered UTF-8 cue bodies in bounded chunks.
// Independent tests demux and compare the actual cue timestamps with FFmpeg.
async function checkText(blob: Blob, cues: Cue[], signal: AbortSignal) {
  const expected = ['D_WEBVTT/SUBTITLES', ...cues.map(cue => '\n\n' + cue.text)]
  const decoder = new TextDecoder()
  const block = 256 * 1024
  let index = 0, tail = ''
  for (let p = 0; p < blob.size; p += block) {
    signal.throwIfAborted()
    const bytes = await blob.slice(p, p + block).arrayBuffer()
    const text = tail + decoder.decode(bytes, { stream: p + block < blob.size })
    let from = 0
    while (index < expected.length) {
      const pos = text.indexOf(expected[index], from)
      if (pos < 0) break
      from = pos + expected[index++].length
    }
    if (index === expected.length) return
    tail = text.slice(Math.max(from, text.length - expected[index].length + 1))
  }
  throw invalid()
}

async function verify(
  m: Engine, result: Input, blob: Blob, info: Source, expectedVideo: string, sounds: number, signal: AbortSignal,
  cues: Cue[],
) {
  await checkText(blob, cues, signal)
  const videos = await result.getVideoTracks(), audios = await result.getAudioTracks()
  if (videos.length !== 1 || audios.length !== Number(!!info.audio)) throw invalid()
  const video = videos[0], audio = audios[0]
  const [codec, width, height, stats, start, end] = await Promise.all([
    video.getCodec(), video.getDisplayWidth(), video.getDisplayHeight(), video.computePacketStats(2401),
    video.getFirstTimestamp(), video.computeDuration(),
  ])
  if (codec !== expectedVideo || width !== info.width || height !== info.height || stats.packetCount !== info.frames ||
      !Number.isFinite(end - start) || Math.abs(end - start - (info.end - info.start)) > .08) throw invalid()
  signal.throwIfAborted()
  const first = await new m.VideoSampleSink(video).getSample(start + .05)
  if (!first) throw invalid()
  first.close()
  if (info.audio) {
    const [params, channels, codec, start, end] = await Promise.all([
      audio.computePacketStats(12001), audio.getNumberOfChannels(), audio.getCodec(),
      audio.getFirstTimestamp(), audio.computeDuration(),
    ])
    if (params.packetCount !== sounds || channels !== info.audio.channels || codec !== 'opus' ||
        !Number.isFinite(end - start) || Math.abs(end - start - (info.audio.end - info.audio.start)) > .08) throw invalid()
    signal.throwIfAborted()
    const sample = await new m.AudioSampleSink(audio).getSample(start + Math.min(.05, (end - start) / 2))
    if (!sample) throw invalid()
    sample.close()
  }
}

export async function run(ctx: MobileContext): Promise<MobileResult> {
  const { file, text } = subtitlePair(ctx.files)
  if (typeof VideoDecoder !== 'function') throw new Error('当前 WebView 缺少核对视频所需的 WebCodecs')
  ctx.progress(.02, '检查字幕编码与时间码')
  const cues = await parse(text)
  ctx.signal.throwIfAborted()
  const m = await loadEngine()
  const input = openInput(m, file)
  let output: Output | undefined, check: Input | undefined
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(new Error('封装字幕超时，请缩短视频或减少字幕条数')), 60000)
  const signal = AbortSignal.any([ctx.signal, timeout.signal])
  async function mux() {
    await turn(signal)
    ctx.progress(.08, '检查视频和音轨')
    const info = await inspect(input, true)
    const video = (await input.getVideoTracks())[0]
    const audio = (await input.getAudioTracks())[0]
    const [codec, videoConfig, audioConfig, rotation, flip, alpha, aspect] = await Promise.all([
      video.getCodec(), video.getDecoderConfig(), audio?.getDecoderConfig(), video.getRotation(),
      video.getFlip(), video.canBeTransparent(), video.getPixelAspectRatio(),
    ])
    if (await input.getFormat() !== m.WEBM || !videoConfig || (codec !== 'vp8' && codec !== 'vp9') ||
        (audio && (!audioConfig || await audio.getCodec() !== 'opus'))) {
      throw new Error('仅支持 VP8 或 VP9 视频与可选 Opus 音轨，请先转为 WebM')
    }
    if (rotation || flip || alpha || aspect.num !== aspect.den) throw new Error('请先将旋转、镜像、透明或非方形像素的视频转成普通 WebM')
    const origin = Math.min(info.start, info.audio?.start ?? Infinity)
    const seconds = Math.max(info.end, info.audio?.end ?? -Infinity) - origin
    if (seconds > 60.05) throw new Error('完整音视频时长超过 60 秒，请先裁剪视频')
    if (cues[cues.length - 1].end > Math.round(1000 * (info.end - info.start))) {
      throw new Error('最后一条字幕超过视频时长，请修改结束时间')
    }
    signal.throwIfAborted()
    const target = destination(m, { video: codec, maxBytes: 24 * MiB })
    output = target.output
    const pictures = new m.EncodedVideoPacketSource(codec)
    const sound = audio && new m.EncodedAudioPacketSource('opus')
    const subtitles = new m.TextSubtitleSource('webvtt')
    output.addVideoTrack(pictures, { decoderConfig: videoConfig })
    if (sound) output.addAudioTrack(sound, { decoderConfig: audioConfig! })
    output.addSubtitleTrack(subtitles, { languageCode: String(ctx.options.language) })
    await output.start()
    signal.throwIfAborted()
    ctx.progress(.2, '封装字幕时间轴')
    await subtitles.add(webvtt(cues))
    subtitles.close()
    signal.throwIfAborted()
    const progress = [0, 0]
    const report = (i: number) => (v: number) => {
      progress[i] = v
      ctx.progress(.25 + .55 * (progress[0] + progress[1]) / (sound ? 2 : 1), '保留原始音视频编码')
    }
    const [frames, sounds] = await Promise.all([
      copyPackets(m, video, p => pictures.add(p), signal, origin, seconds, info.frames, report(0)),
      sound ? copyPackets(m, audio, p => sound.add(p), signal, origin, seconds, 12000, report(1)) : 0,
    ])
    if (frames !== info.frames) throw invalid()
    signal.throwIfAborted()
    pictures.close()
    sound?.close()
    ctx.progress(.83, '完成 WebM 封装')
    await output.finalize()
    signal.throwIfAborted()
    input.dispose()
    const blob = target.blob()
    ctx.progress(.9, '逐条核对字幕内容并解码音视频')
    check = openInput(m, blob)
    await verify(m, check, blob, info, codec, sounds, signal, cues)
    signal.throwIfAborted()
    ctx.progress(.99, '核对完成')
    const name = unique(ctx.files)(stem(file!) + '_带字幕.webm')
    return {
      outputs: [{ name, blob }],
      table: {
        columns: ['输出文件', '画面', '声音', '字幕条数', '文件大小'],
        rows: [[name, codec.toUpperCase(), sound ? 'Opus' : '原片无声', cues.length, sizeText(blob.size)]],
      },
      summary: `已封装 ${cues.length} 条 WebVTT 字幕 · 请使用支持 WebM 内封字幕的播放器`,
    }
  }
  let stop: () => void
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    signal.throwIfAborted()
    return await Promise.race([mux(), stopped])
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && /[\u4E00-\u9FFF]/u.test(error.message)) throw error
    throw new Error('无法封装字幕，请先将视频转为 WebM 并检查字幕内容')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop!)
    input.dispose()
    check?.dispose()
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {})
  }
}
