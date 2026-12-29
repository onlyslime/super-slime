import type { StreamTargetChunk } from 'mediabunny'
import { tooLarge, type Engine } from './plan.js'

// A single-frame probe may still be flushing a native decoder. Disposing its
// input first wakes the reader immediately, before the decoder's finally runs.
// Wait for that operation, with a hard stop for an unresponsive device driver.
export async function drainCodecs(operation: Promise<unknown>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, 1500) })
  try { await Promise.race([operation.catch(() => {}), limit]) }
  finally { clearTimeout(timer) }
}

export async function loadEngine() {
  // A split esbuild chunk for the local vendor bridge exposes its ESM namespace
  // as default, while a direct dynamic import returns the named exports.
  const module = await import('mediabunny') as Engine & { default?: Engine }
  const m = typeof module.Input === 'function' ? module : module.default
  if (!m?.BlobSource || !m.Conversion?.init) throw new Error('视频组件未就绪，请在「设置 → 工具缓存」检查安装状态')
  return m
}

export function destination(m: Engine, spec: { video: string; maxBytes: number }) {
  const mp4 = spec.video === 'avc'
  const mime = mp4 ? 'video/mp4' : 'video/webm'
  let data = new Blob()
  // MP4 and WebM both patch their headers after the last sample. Keep bounded
  // immutable slices and honour positional writes instead of concatenating them.
  const writable = new WritableStream<StreamTargetChunk>({
    write(chunk) {
      const offset = chunk.position, end = offset + chunk.data.byteLength
      if (!Number.isSafeInteger(end) || offset < 0 || end > spec.maxBytes) throw tooLarge()
      const parts: BlobPart[] = [data.slice(0, offset)]
      if (offset > data.size) parts.push(new Uint8Array(offset - data.size))
      parts.push(chunk.data)
      if (end < data.size) parts.push(data.slice(end))
      data = new Blob(parts, { type: mime })
    },
  })
  const target = new m.StreamTarget(writable, { chunked: true, chunkSize: 256 * 1024 })
  const format = mp4 ? new m.Mp4OutputFormat({ fastStart: false }) : new m.WebMOutputFormat()
  return { output: new m.Output({ format, target }), blob: () => data }
}
