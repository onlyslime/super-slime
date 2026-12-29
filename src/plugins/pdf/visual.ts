import { basename } from 'node:path'
import { createCanvas, encodeOpaque } from './canvas.js'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { rgb } from 'pdf-lib'
import pixelmatch from 'pixelmatch'
import type { Context, Result } from '../../shared/plugin.js'
import { choice, exactBytes, integer, pageStatus, stem } from './common.js'
import { documentFont } from './marks.js'
import { blankPdf, savePdf } from './pages.js'
import { render, withPdf } from './reader.js'

async function pageImage(doc: PDFDocumentProxy, n: number, dpi: number, signal: AbortSignal) {
  if (n > doc.numPages) return null
  const page = await doc.getPage(n)
  try {
    const viewport = page.getViewport({ scale: dpi / 72 })
    if (viewport.width * viewport.height > 12_000_000) throw new Error('页面尺寸过大，请降低对比 DPI')
    return await render(page, dpi, signal)
  } finally { page.cleanup() }
}

/** Align pages by number and top-left corner. Add a white margin when the crop boxes differ. */
export async function visual(ctx: Context): Promise<Result> {
  const [left, right] = ctx.files
  if (ctx.files.length !== 2) throw new Error('请选择两份 PDF')
  const dpi = integer(ctx.options.dpi, 96, 36, 180)
  const threshold = integer(ctx.options.threshold, 8, 0, 60) / 100
  const sideBySide = choice(ctx.options.layout, ['side', 'overlay']) === 'side'
  const report = await blankPdf()
  report.setTitle(`${basename(left)} / ${basename(right)}`)
  const font = await documentFont(report, '第 页 共 相同 差异 尺寸改变 仅原版新版 较深 无此页 0123456789.% /')
  const ink = rgb(0.10, 0.17, 0.25), muted = rgb(0.32, 0.38, 0.45)
  const oldInk = rgb(220 / 255, 45 / 255, 74 / 255), newInk = rgb(7 / 255, 135 / 255, 150 / 255)
  const legend = [['原版较深', oldInk], ['新版较深', newInk]] as const
  let changed = 0, total = 0, outputBytes = 0
  await withPdf(left, a => withPdf(right, async b => {
    total = Math.max(a.numPages, b.numPages)
    for (let n = 1; n <= total; n++) {
      ctx.signal.throwIfAborted()
      ctx.progress((n - 1) / total, pageStatus(n, total))
      const prev = await pageImage(a, n, dpi, ctx.signal)
      const next = await pageImage(b, n, dpi, ctx.signal)
      const width = Math.max(prev?.width ?? 0, next?.width ?? 0)
      const height = Math.max(prev?.height ?? 0, next?.height ?? 0)
      if (width * height > 12_000_000) throw new Error('对齐后的页面过大，请降低对比 DPI')
      const padded = (page: typeof prev) => {
        const exact = page?.width === width && page.height === height
        const surface = exact ? page : createCanvas(width, height)
        const layer = surface.getContext('2d')
        if (!exact) {
          layer.fillStyle = 'white'
          layer.fillRect(0, 0, width, height)
          if (page) layer.drawImage(page, 0, 0)
        }
        const data = layer.getImageData(0, 0, width, height).data
        surface.width = 1
        surface.height = 1
        return data
      }
      const resize = prev?.width !== next?.width || prev?.height !== next?.height
      const before = padded(prev), after = padded(next)
      const pixels = Buffer.alloc(width * height * 4)
      const count = pixelmatch(before, after, pixels, width, height, {
        alpha: 0.3, threshold, includeAA: true, diffColor: [220, 45, 74], diffColorAlt: [7, 135, 150],
      })
      const changedPage = resize || count > 0
      if (changedPage) changed++
      let label = count === 0 ? '相同' : `差异 ${(100 * count / (width * height)).toFixed(3)}%`
      if (!prev || !next) label = !prev ? '仅新版' : '仅原版'
      else if (resize) label = count > 0 ? '尺寸改变 / ' + label : '尺寸改变'
      const panels: [string, Uint8Array | Uint8ClampedArray | null][] = sideBySide
        ? [['原版', prev ? before : null], ['新版', next ? after : null], ['差异', pixels]]
        : [['差异', pixels]]
      const margin = 20, gap = 14
      const w = Math.min(760, Math.max(width * 72 / dpi, 325))
      const scale = Math.min(w / width, 1050 / height)
      const h = Math.max(96, height * scale)
      const sheetW = margin * 2 + w * panels.length + gap * (panels.length - 1)
      const sheetH = h + 2 * margin + 54
      const page = report.addPage([sheetW, sheetH])
      page.drawRectangle({ x: 0, y: 0, width: sheetW, height: sheetH, color: rgb(0.956, 0.967, 0.98) })
      const title = `第 ${n} 页 / 共 ${total} 页`
      const top = sheetH - margin - 10
      page.drawText(title, { font, x: margin, y: top, size: 14, color: ink })
      page.drawText(label, { font, x: margin + font.widthOfTextAtSize(title, 14) + 20, y: top,
        size: 12, color: changedPage ? rgb(0.66, 0.12, 0.24) : rgb(0.13, 0.36, 0.31) })
      for (const [i, [name, color]] of legend.entries()) {
        const x = sheetW - margin - 142 + i * 76, y = sideBySide ? top : margin + h + 10
        page.drawRectangle({ x, y, width: 8, height: 8, color })
        page.drawText(name, { font, size: 10, x: x + 13, y, color: muted })
      }
      for (const [i, [name, data]] of panels.entries()) {
        ctx.signal.throwIfAborted()
        const x = margin + i * (w + gap)
        page.drawText(name, { x, y: margin + h + 10, size: 11, color: muted, font })
        page.drawRectangle({ x, y: margin, width: w, height: h, color: rgb(1, 1, 1) })
        if (data) {
          const jpg = await encodeOpaque(width, height, 'jpeg', pixels => pixels.set(data))
          outputBytes += jpg.length
          if (outputBytes > 300 * 1024 ** 2) throw new Error('对比结果过大，请降低 DPI 或仅输出差异图')
          const img = await report.embedJpg(exactBytes(jpg))
          page.drawImage(img, {
            x: x + (w - width * scale) / 2, y: margin + (h - height * scale) / 2,
            width: width * scale, height: height * scale,
          })
        } else page.drawText('无此页', { font, size: 12, x: x + w / 2 - 18, y: margin + h / 2, color: muted })
        page.drawRectangle({ x, y: margin, width: w, height: h, borderColor: rgb(0.8, 0.84, 0.88), borderWidth: 0.6 })
      }
    }
  }))
  const path = await savePdf(ctx, stem(left) + '_视觉差异', report)
  return { files: [path], summary: `共对比 ${total} 页，发现 ${changed} 页画面差异` }
}
