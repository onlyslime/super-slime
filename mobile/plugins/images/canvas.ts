import type { MobileContext } from '../../plugin.js'
import { check, Outputs } from './core.js'
import { rasterInfo } from './header.js'

export interface Size { width: number; height: number }
export interface Source extends Size {
  element: ImageBitmap | HTMLImageElement
  format: 'jpg' | 'png' | 'webp' | 'gif'
}
export const pixelLimit = 12_800_000
export function dimensions(width: number, height: number, source = false) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 8192 || height > 8192 || width * height > (source ? 24_000_000 : pixelLimit)) {
    throw new Error(source ? '原图尺寸超出 2400 万像素或单边 8192 像素的限制' : '请将结果缩小到 1280 万像素以内，单边不超过 8192 像素')
  }
  return { width, height }
}

export async function imageInfo(file: File) {
  return rasterInfo(file, (w, h) => dimensions(w, h, true))
}

export async function header(file: File) {
  return (await imageInfo(file)).format
}

async function fallback<T>(ctx: MobileContext, file: File, format: Source['format'], work: (source: Source) => Promise<T>) {
  const url = URL.createObjectURL(file)
  const image = new Image()
  image.decoding = 'async'
  let abort: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(new DOMException('已取消处理', 'AbortError'))
      ctx.signal.addEventListener('abort', abort, { once: true })
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('浏览器无法读取图片'))
      image.src = url
    })
    check(ctx)
    return await work({ element: image, format, ...dimensions(image.naturalWidth, image.naturalHeight, true) })
  } finally {
    if (abort) ctx.signal.removeEventListener('abort', abort)
    image.onload = image.onerror = null
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

export async function decode<T>(ctx: MobileContext, file: File, work: (source: Source) => Promise<T>): Promise<T> {
  check(ctx)
  const format = await header(file)
  check(ctx)
  if (typeof createImageBitmap !== 'function') return fallback(ctx, file, format, work)
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(file) }
  catch (e) {
    check(ctx)
    if (e instanceof DOMException && e.name === 'NotSupportedError') return fallback(ctx, file, format, work)
    throw new Error('图片解码失败，请检查文件是否完整或先降低分辨率')
  }
  try {
    check(ctx)
    return await work({ element: bitmap, format, ...dimensions(bitmap.width, bitmap.height, true) })
  } finally { bitmap.close() }
}

export async function surface<T>(size: Size, work: (g: CanvasRenderingContext2D) => Promise<T>, read = false) {
  dimensions(size.width, size.height)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  try {
    const g = canvas.getContext('2d', { willReadFrequently: read })
    if (!g) throw new Error('浏览器无法分配画布，请缩小图片或关闭其他页面')
    g.imageSmoothingEnabled = true
    g.imageSmoothingQuality = 'high'
    return await work(g)
  } finally {
    canvas.width = 1
    canvas.height = 1
  }
}

export function box(source: Size, maxWidth: number, maxHeight: number, enlarge = false): Size {
  const scale = Math.min(enlarge ? Infinity : 1, maxWidth / source.width, maxHeight / source.height)
  return { width: Math.max(1, Math.round(scale * source.width)), height: Math.max(1, Math.round(scale * source.height)) }
}
export function fill(g: CanvasRenderingContext2D, color = '#ffffff') {
  g.fillStyle = color
  g.fillRect(0, 0, g.canvas.width, g.canvas.height)
}
export function place(g: CanvasRenderingContext2D, source: Source, mode: 'cover' | 'contain' | 'fill' = 'fill') {
  const w = g.canvas.width, h = g.canvas.height
  if (mode === 'fill') { g.drawImage(source.element, 0, 0, w, h); return }
  const k = (mode === 'cover' ? Math.max : Math.min)(w / source.width, h / source.height)
  const width = source.width * k, height = source.height * k
  g.drawImage(source.element, (w - width) / 2, (h - height) / 2, width, height)
}

export async function preview(canvas: HTMLCanvasElement) {
  return surface(box(canvas, 320, 320), async g => {
    g.drawImage(canvas, 0, 0, g.canvas.width, g.canvas.height)
    const data = g.canvas.toDataURL('image/png')
    return data.startsWith('data:image/png;') ? data : undefined
  })
}

export function outputType(ctx: MobileContext, source: Source) {
  const selected = String(ctx.options.format ?? 'same')
  return selected === 'same' ? source.format === 'gif' ? 'png' : source.format : selected
}

export async function encode(
  ctx: MobileContext, out: Outputs, canvas: HTMLCanvasElement, name: string, format: string, quality = 92,
) {
  check(ctx)
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/' + format
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mime, quality / 100))
  check(ctx)
  if (!blob) throw new Error('浏览器编码失败，请先缩小分辨率')
  if (blob.type.toLowerCase() !== mime) throw new Error('浏览器不支持此输出格式，请改用 JPEG 或 PNG')
  out.add(name + '.' + format, blob)
  if (!out.image) out.image = await preview(canvas)
}
