import type { MobileContext, MobileOutput, MobileResult } from '../../plugin.js'
import { inspect, waveHeader, decode } from '../av.js'
import { turn, unique } from '../files/shared.js'
import { sizeText, stem } from '../images/core.js'
import { withModel } from './client.js'

const rate = 48000
const block = 131072
type Progress = (fraction: number) => void
async function downmix(source: AudioBuffer, signal: AbortSignal, progress: Progress) {
  const pcm = new Float32Array(source.length)
  const left = source.getChannelData(0)
  const right = source.numberOfChannels === 2 ? source.getChannelData(1) : undefined
  for (let start = 0; start < pcm.length; start += block) {
    progress(start / pcm.length)
    await turn(signal)
    const end = Math.min(start + block, pcm.length)
    if (right) {
      for (let i = start; i < end; i++) pcm[i] = (left[i] + right[i]) / 2
    } else pcm.set(left.subarray(start, end), start)
  }
  return pcm
}

async function wave(pcm: Float32Array, signal: AbortSignal, progress: Progress) {
  const parts = [waveHeader(rate, 1, pcm.length * 2)]
  for (let start = 0; start < pcm.length; start += block) {
    progress(start / pcm.length)
    await turn(signal)
    const end = Math.min(start + block, pcm.length)
    const bytes = new ArrayBuffer((end - start) * 2)
    const view = new DataView(bytes)
    for (let i = start; i < end; i++) {
      const value = pcm[i]
      if (!Number.isFinite(value) || Math.abs(value) > 1) throw new Error('降噪结果包含异常采样值')
      view.setInt16(2 * (i - start), Math.round(value * (value < 0 ? 32768 : 32767)), true)
    }
    parts.push(bytes)
  }
  return new Blob(parts, { type: 'audio/wav' })
}

export async function run(ctx: MobileContext): Promise<MobileResult> {
  if (typeof OfflineAudioContext !== 'function') throw new Error('此 WebView 缺少离线音频解码能力')
  const { files, signal } = ctx
  let seconds = 0
  for (const [i, file] of files.entries()) {
    ctx.progress(.01 + .04 * i / files.length, file.name + ' · 检查录音')
    if (!file.size) throw new Error(file.name + ' · 请选择非空录音')
    try {
      const meta = await inspect(file, 'audio', signal, 60)
      if ((seconds += meta.seconds) > 120.05) throw new Error('整批录音最多 120 秒，请分批处理')
    } catch (err) {
      signal.throwIfAborted()
      throw new Error(file.name + ' · ' + (err instanceof Error ? err.message : '无法读取录音'))
    }
  }
  return withModel(ctx, async filter => {
    const decoder = new OfflineAudioContext(1, 1, rate)
    const allocate = unique(files), outputs: MobileOutput[] = [], rows: string[][] = []
    let total = 0, limited = false
    for (const [i, file] of files.entries()) {
      const tick = (v: number, label: string) => ctx.progress(.08 + .91 * (i + v) / files.length, file.name + ' · ' + label)
      try {
        tick(.05, '解码至 48 kHz')
        const source = await decode(file, decoder, signal)
        if (source.length > 60 * rate + 480) throw new Error('每份录音最多 60 秒')
        if ((total += source.length) > 120 * rate + 1440) throw new Error('整批录音最多 120 秒，请分批处理')
        const pcm = await downmix(source, signal, v => tick(.12 + v * .08, '准备单声道音频'))
        tick(.2, '处理人声')
        const result = await filter(pcm, v => tick(.2 + .62 * v, '处理人声'))
        signal.throwIfAborted()
        const blob = await wave(result.samples, signal, v => tick(.83 + .16 * v, '写入 WAV 副本'))
        const name = allocate(stem(file) + '_人声降噪.wav')
        outputs.push({ name, blob })
        if (result.limited) limited = true
        rows.push([name, source.duration.toFixed(2) + ' 秒', source.numberOfChannels === 1 ? '单声道' : '双声道',
          sizeText(blob.size), result.limited ? '峰值已限幅' : '完成'])
        tick(1, '已生成副本')
      } catch (err) {
        signal.throwIfAborted()
        throw new Error(file.name + ' · ' + (err instanceof Error ? err.message : '人声降噪失败'))
      }
    }
    return {
      outputs, table: { columns: ['输出文件', '时长', '原声道', '文件大小', '状态'], rows },
      summary: `已生成 ${outputs.length} 份 WAV · 48 kHz 单声道 · 降噪强度 ${ctx.options.strength}%` +
        (limited ? ' · 峰值已限幅' : ''),
    }
  })
}
