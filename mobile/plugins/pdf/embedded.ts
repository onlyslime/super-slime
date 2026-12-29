import type { PDFPageProxy } from 'pdfjs-dist'
import type { MobileContext, MobileResult } from '../../plugin.js'
import type { Session } from './engine.js'
import { encode, paint, release, surface } from './canvas.js'
import { Results } from './page.js'
import { check, integer, maxOutputs, MiB, pages, pause, stem } from './shared.js'

type Region = { x: number; y: number; w: number; h: number }
type Raster = {
  width: number; height: number; kind: number
  data?: Uint8Array | Uint8ClampedArray
}
const unsupported = () => new Error('PDF 内含无法完整解码的位图，请使用桌面版提取或用「PDF 转图片」保留整页外观')

async function imageObject(session: Session, page: PDFPageProxy, id: string): Promise<Raster | null> {
  const cache = id.startsWith('g_') ? page.commonObjs : page.objs
  if (cache.has(id)) return cache.get(id) as Raster | null
  // A page's operator list may resolve before its large images finish decoding.
  return session.wait(new Promise<Raster | null>((resolve, reject) => cache.get(id, resolve, reject)), 30_000)
}

function valid(area: Region, image: Raster) {
  const { x, y, w, h } = area
  return [x,y,w,h].every(Number.isSafeInteger) && x >= 0 && y >= 0 && w > 0 && h > 0 &&
    x + w <= image.width && y + h <= image.height
}

async function png(session: Session, image: Raster, region: Region) {
  const { x, y, w, h } = region
  const { data, kind, width, height } = image
  const { kinds } = session
  const channels = kind === kinds.RGBA_32BPP ? 4 : kind === kinds.RGB_24BPP ? 3
    : kind === kinds.GRAYSCALE_1BPP ? 1 : 0
  const stride = channels === 1 ? Math.ceil(width / 8) : width * channels
  if (!channels || !data || data.byteLength < stride * height) throw unsupported()
  if (w > 8192 || h > 8192 || w * h > 6_000_000) throw new Error('内嵌图片尺寸过大，请在桌面版处理')

  const pixels = new ImageData(w, h)
  const out = pixels.data
  let alpha = false
  for (let row = 0; row < h; row++) {
    const begin = (row + y) * stride
    let to = row * w * 4
    if (channels === 4) {
      const from = begin + x * 4
      out.set(data.subarray(from, from + 4 * w), to)
      if (!alpha) for (let p = to + 3, end = to + 4 * w; p < end; p += 4) {
        if (out[p] !== 255) { alpha = true; break }
      }
      continue
    }
    for (let col = x; col < x + w; col++) {
      if (channels === 1) {
        const value = (data[begin + (col >> 3)] & (128 >> (col & 7))) !== 0 ? 255 : 0
        out[to++] = value
        out[to++] = value
        out[to++] = value
      } else {
        const from = begin + col * 3
        out[to++] = data[from]
        out[to++] = data[from + 1]
        out[to++] = data[from + 2]
      }
      out[to++] = 255
    }
  }
  if (alpha) {
    // Canvas premultiplies translucent pixels, which can silently change their RGB.
    if (w * h > 3_000_000) throw new Error('半透明图片超过 300 万像素，请使用桌面版保留透明通道')
    const { default: upng } = await import('@pdf-lib/upng')
    return new Blob([upng.encode([out.buffer as ArrayBuffer], w, h, 0)], { type: 'image/png' })
  }
  const canvas = surface(w, h)
  try {
    paint(canvas).putImageData(pixels, 0, 0)
    return await session.wait(encode(canvas, 'image/png'))
  } finally { release(canvas) }
}

export async function extractImages(ctx: MobileContext, session: Session): Promise<MobileResult> {
  const min = integer(ctx.options.minSize, 1, 1, 5000)
  const outputs = new Results(32 * MiB)
  const { ops } = session
  let scanned = 0, totalPixels = 0
  for (const [index, file] of ctx.files.entries()) {
    await session.read(file, async pdf => {
      const selected = pages(ctx.options.pages, pdf.numPages)
      scanned += selected.length
      if (scanned > 80) throw new Error('每次最多检查 80 页，请指定页码范围')
      for (const [offset, n] of selected.entries()) {
        const fraction = (index + (offset + 0.1) / selected.length) / ctx.files.length
        ctx.progress(fraction, `${file.name} · 第 ${n} 页 (${offset + 1}/${selected.length})`)
        await pause(ctx)
        const page = await session.wait(pdf.getPage(n))
        const seen = new Set<string>()
        let number = 0, pagePixels = 0
        try {
          const list = await session.wait(page.getOperatorList())
          for (const [i, operation] of list.fnArray.entries()) {
            check(ctx)
            const args = list.argsArray[i]
            let image: Raster | null
            if (operation === ops.paintImageXObject || operation === ops.paintImageXObjectRepeat) {
              const id = String(args[0])
              if (seen.has(id)) continue
              seen.add(id)
              image = await imageObject(session, page, id)
            } else if (operation === ops.paintInlineImageXObject || operation === ops.paintInlineImageXObjectGroup) {
              image = args[0] as Raster
            } else continue
            if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
                image.width <= 0 || image.height <= 0) throw unsupported()
            if ((pagePixels += image.width * image.height) > 12_000_000) {
              throw new Error('单页内嵌图片超过 1200 万像素，请使用桌面版提取')
            }
            const regions: Region[] = operation === ops.paintInlineImageXObjectGroup
              ? args[1] : [{x:0, y:0, w:image.width, h:image.height}]
            for (const region of regions) {
              if (!valid(region, image)) throw unsupported()
              if (region.w < min || region.h < min) continue
              if (outputs.outputs.length >= maxOutputs) throw new Error('每批最多导出 80 张图片，请缩小页码范围或提高最短边限制')
              if ((totalPixels += region.w * region.h) > 24_000_000) {
                throw new Error('导出图片超过 2400 万像素，请分批提取')
              }
              await pause(ctx)
              const blob = await png(session, image, region)
              const name = `${stem(file.name)}_第${String(n).padStart(3, '0')}页_图${String(++number).padStart(2, '0')}`
              outputs.add(name, 'png', blob)
            }
          }
        } finally { page.cleanup() }
        await session.releaseImages(pdf)
      }
    })
  }
  if (!outputs.outputs.length) throw new Error('没有找到符合条件的内嵌位图。可降低最短边限制，或用「PDF 转图片」渲染矢量图。')
  return {
    outputs: outputs.outputs,
    summary: `已检查 ${scanned} 页，导出 ${outputs.outputs.length} 张内嵌位图`,
  }
}
