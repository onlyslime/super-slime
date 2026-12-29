import type { MobileContext } from '../../plugin.js'
import { extension } from '../files/shared.js'
import { encode, fill, surface } from '../images/canvas.js'
import { each, Outputs, stem } from '../images/core.js'
import { vector } from './vector.js'

async function render(ctx: MobileContext, file: File, source: Awaited<ReturnType<typeof vector>>, out: Outputs) {
  const image = new Image()
  const url = URL.createObjectURL(source.blob)
  const signal = ctx.signal
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted()
      abort = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
      timer = setTimeout(() => reject(new Error('SVG 渲染超过 8 秒，请简化图形')), 8000)
      signal.addEventListener('abort', abort, { once: true })
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('无法渲染 SVG，请检查内容和浏览器支持'))
      image.src = url
    })
    clearTimeout(timer)
    signal.throwIfAborted()
    if (image.naturalWidth !== source.width || image.naturalHeight !== source.height) throw new Error('SVG 解码尺寸不符')
    await surface(source, async g => {
      const format = String(ctx.options.format)
      if (format === 'jpg') fill(g, String(ctx.options.background))
      g.drawImage(image, 0, 0)
      await encode(ctx, out, g.canvas, stem(file) + '_矢量', format, Number(ctx.options.quality ?? 92))
    })
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
    clearTimeout(timer)
    image.onload = image.onerror = null
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

export async function raster(ctx: MobileContext) {
  const out = new Outputs()
  let pixels = 0
  await each(ctx, async (file, _index, tick) => {
    if (extension(file) !== 'svg') throw new Error('请选择 SVG 文件')
    const source = await vector(file, Number(ctx.options.width))
    if ((pixels += source.width * source.height) > 16_000_000) throw new Error('每批最多 1600 万像素，请减少图片或降低宽度')
    tick(.35, '渲染已检查的图形')
    await render(ctx, file, source, out)
  })
  return out.done()
}
