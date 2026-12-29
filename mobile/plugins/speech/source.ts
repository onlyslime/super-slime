import { decode, inspect } from '../av.js'

export const rate = 16000
export const maxSeconds = 30

// A video container can be readable while its audio is missing or unsupported.
// Check the same Web Audio path as transcription before requesting the model.
// Keep only a weak reference so a user waiting to download may reclaim the PCM.
const recent = new WeakMap<File, WeakRef<AudioBuffer>>()
export async function speechSource(
  file: File, kind: 'audio' | 'video', signal: AbortSignal, decoding?: () => void,
) {
  signal.throwIfAborted()
  if (!file.size) throw new Error('请选择非空的录音或视频')
  if (typeof OfflineAudioContext !== 'function') throw new Error('此 WebView 缺少离线音频解码能力')
  const { seconds } = await inspect(file, kind, signal, maxSeconds)
  if (seconds < 1) throw new Error('请使用至少 1 秒的清晰录音')
  decoding?.()
  signal.throwIfAborted()
  const source = recent.get(file)?.deref() ?? await decode(file, new OfflineAudioContext(1, 1, rate), signal)
  if (source.duration < 1 || source.duration > maxSeconds + .1) throw new Error('实际音轨长度应为 1 至 30 秒')
  if (kind === 'video' && Math.abs(source.duration - seconds) > .15) {
    throw new Error('音轨和视频长度相差过大，无法可靠定位字幕，请先整理音轨')
  }
  if (typeof WeakRef === 'function') recent.set(file, new WeakRef(source))
  return { source, seconds }
}
