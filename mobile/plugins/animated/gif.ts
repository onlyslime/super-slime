/// <reference path="./worker.d.ts" />
import workerText from 'gif.js/dist/gif.worker.js'
import type { MobileContext, MobileOutput } from '../../plugin.js'
import { MiB } from '../files/shared.js'
import { preview, type Size } from '../images/canvas.js'
import { sizeText } from '../images/core.js'

export interface Budget { pixels: number; bytes: number; frames: number }
export const budget = (): Budget => ({ pixels: 12_000_000, bytes: 16 * MiB, frames: 90 })
export function frameSize(size: Size, maximum: number, frames: number, left: Budget) {
  if (frames < 2) throw new Error('至少需要 2 帧，请增加时长或每秒帧数')
  if (frames > 60 || (left.frames -= frames) < 0) throw new Error('单份动图最多 60 帧，每批合计最多 90 帧')
  const width = Math.min(size.width, maximum)
  const height = Math.max(1, Math.round(width * size.height / size.width))
  if (height > 1080 || width * height > 520000 || (left.pixels -= width * height * frames) < 0) {
    throw new Error('画面过大，请降低宽度、时长或帧率。高度最多 1080，单帧 52 万像素，每批 1200 万像素')
  }
  return { width, height }
}

interface Packet {
  data: Uint8Array<ArrayBuffer>[]
  index: number
  cursor: number
  pageSize: number
}
const unavailable = () => new Error('当前浏览器无法启动本地 GIF 编码线程，请使用新版 WebView')

// gif.js 0.2.0 receives exactly one frame at a time. The transferred RGBA array is
// detached here, and the worker transfers only encoded pages back to this task.
export class Movie {
  private readonly thread: Worker
  private readonly url: string
  private readonly parts: Blob[] = []
  private poster?: string
  private closed = false
  constructor(
    private readonly signal: AbortSignal, readonly size: Size, private readonly count: number,
    private readonly loop: number, private readonly left: Budget,
  ) {
    signal.throwIfAborted()
    if (typeof Worker !== 'function' || typeof workerText !== 'string') throw unavailable()
    this.url = URL.createObjectURL(new Blob([workerText], { type: 'text/javascript' }))
    try { this.thread = new Worker(this.url) }
    catch { URL.revokeObjectURL(this.url); throw unavailable() }
  }

  private async send(index: number, data: Uint8ClampedArray, delay: number) {
    const thread = this.thread, signal = this.signal
    // gif.js encodes repeats after the first play. -1 omits the looping extension.
    const repeat = this.loop === 0 ? 0 : this.loop === 1 ? -1 : this.loop - 1
    const packet = {
      ...this.size, data, index, delay, repeat, last: index === this.count - 1,
      quality: 10, transparent: null, canTransfer: true, globalPalette: false, dither: false,
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let abort: (() => void) | undefined
    try {
      return await new Promise<Packet>((resolve, reject) => {
        signal.throwIfAborted()
        abort = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
        signal.addEventListener('abort', abort, { once: true })
        timer = setTimeout(() => reject(new Error('单帧编码超过 12 秒，请缩小画面')), 12000)
        thread.onmessage = e => resolve(e.data)
        thread.onmessageerror = () => reject(new Error('无法接收 GIF 帧'))
        thread.onerror = e => { e.preventDefault(); reject(new Error('GIF 编码失败，请降低宽度或减少帧数')) }
        thread.postMessage(packet, [data.buffer])
      })
    } finally {
      if (abort) signal.removeEventListener('abort', abort)
      clearTimeout(timer)
      thread.onmessage = thread.onmessageerror = thread.onerror = null
    }
  }

  async frame(g: CanvasRenderingContext2D, delay: number) {
    this.signal.throwIfAborted()
    const index = this.parts.length
    if (index === 0) this.poster = await preview(g.canvas)
    this.signal.throwIfAborted()
    const image = g.getImageData(0, 0, this.size.width, this.size.height)
    const reply = await this.send(index, image.data, delay)
    this.signal.throwIfAborted()
    if (!reply || reply.index !== index || !Array.isArray(reply.data) || !reply.data.length ||
      !Number.isInteger(reply.cursor) || reply.cursor < 0 || reply.cursor > reply.pageSize ||
      !reply.data.every(page => page instanceof Uint8Array && page.byteLength === reply.pageSize)) {
      throw new Error('GIF 帧数据不完整')
    }
    const last = reply.data.length - 1
    const bytes = last * reply.pageSize + reply.cursor
    if (!bytes || (this.left.bytes -= bytes) < 0) throw new Error('动图合计超过 16 MB，请缩短片段或降低分辨率')
    const parts = reply.data.map((page, i) => i === last ? page.subarray(0, reply.cursor) : page)
    this.parts.push(new Blob(parts))
  }
  finish() {
    this.signal.throwIfAborted()
    if (this.parts.length !== this.count) throw new Error('GIF 帧数不完整')
    const pixels = this.count * this.size.width * this.size.height
    return { blob: new Blob(this.parts, { type: 'image/gif' }), poster: this.poster, pixels }
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.thread.terminate()
    URL.revokeObjectURL(this.url)
    this.parts.length = 0
  }
}

async function dataUrl(blob: Blob, signal: AbortSignal) {
  const reader = new FileReader()
  const abort = () => reader.abort()
  try {
    return await new Promise<string>((resolve, reject) => {
      signal.throwIfAborted()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('无法生成动图预览'))
      reader.onabort = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
      signal.addEventListener('abort', abort, { once: true })
      reader.readAsDataURL(blob)
    })
  } finally {
    signal.removeEventListener('abort', abort)
    reader.onload = reader.onerror = reader.onabort = null
  }
}

export async function result(ctx: MobileContext, outputs: MobileOutput[], cover: { poster?: string; pixels: number }, frames: number) {
  const bytes = outputs.reduce((v, item) => v + item.blob.size, 0)
  // A tiny file can still have a large decoded animation, especially for flat-colour frames.
  const animate = outputs[0].blob.size <= 768 * 1024 && cover.pixels <= 3_000_000
  const image = animate ? await dataUrl(outputs[0].blob, ctx.signal) : cover.poster
  ctx.signal.throwIfAborted()
  const hint = animate ? outputs.length > 1 ? ' · 预览第一份' : '' : ' · 预览首帧'
  return { outputs, image, summary: `已生成 ${outputs.length} 份 GIF · 共 ${frames} 帧 · ${sizeText(bytes)}${hint}` }
}
