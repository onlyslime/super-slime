import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { MobileContext } from '../../plugin.js'
import { decode, fill, surface } from '../images/canvas.js'
import { encode } from '../pdf/canvas.js'
import type { Session } from '../pdf/engine.js'
import { drawPage } from '../pdf/page.js'

export interface Picture { png: Blob; width: number; height: number; dpi: number }
export interface Budget { pixels: number; count: number }
const maxPixels = 4_000_000
const maxEdge = 3200

function reserve(width: number, height: number, left: Budget) {
  const pixels = width * height
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= maxEdge) || pixels > maxPixels) {
    throw new Error('每页最多 400 万像素、单边 3200 像素，请降低 PDF 识别精度')
  }
  if ((left.pixels -= pixels) < 0) throw new Error('本批画面超过 1800 万像素，请减少页数或调低 DPI')
}

export async function photo(ctx: MobileContext, file: File, left: Budget): Promise<Picture> {
  return decode(ctx, file, async source => {
    const factor = Math.min(1, maxEdge / Math.max(source.width, source.height), Math.sqrt(maxPixels / (source.width * source.height)))
    const width = Math.max(1, Math.floor(source.width * factor)), height = Math.max(1, Math.floor(source.height * factor))
    reserve(width, height, left)
    return surface({ width, height }, async g => {
      fill(g, '#ffffff')
      g.drawImage(source.element, 0, 0, width, height)
      return { png: await encode(g.canvas, 'image/png'), dpi: 180, width, height }
    })
  })
}

export async function sheet(ctx: MobileContext, pdf: PDFDocumentProxy, session: Session, n: number, left: Budget): Promise<Picture> {
  const page = await session.wait(pdf.getPage(n))
  const dpi = Number(ctx.options.dpi)
  try {
    const viewport = page.getViewport({ scale: dpi / 72 })
    const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height)
    reserve(width, height, left)
    return await surface({ width, height }, async g => {
      await drawPage(page, session, ctx, g.canvas, viewport)
      return { png: await session.wait(encode(g.canvas, 'image/png')), dpi, width, height }
    })
  } finally {
    page.cleanup()
    await session.releaseImages(pdf)
  }
}
