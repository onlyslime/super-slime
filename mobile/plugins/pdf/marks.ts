import { degrees, PDFBool, PDFName, PDFStream, rgb, StandardFonts } from 'pdf-lib'
import type { PDFDocument, PDFPage } from 'pdf-lib'
import type { MobileContext } from '../../plugin.js'
import { choice, integer, pages, pause, type Report } from './common.js'
import { encode, paint, release, surface } from './canvas.js'

/** Map visible crop-box coordinates back into the original page orientation. */
function view(page: PDFPage) {
  const { x, y, width: w, height: h } = page.getCropBox()
  const angle = (page.getRotation().angle % 360 + 360) % 360
  if (![0,90,180,270].includes(angle)) throw new Error('页面旋转角度异常，请先校正方向')
  return {
    angle, width: angle % 180 ? h : w, height: angle % 180 ? w : h,
    point(u: number, v: number) {
      if (angle === 90) return { x: x + w - v, y: y + u }
      if (angle === 180) return { x: x + w - u, y: y + h - v }
      if (angle === 270) return { x: x + v, y: y + h - u }
      return { x: x + u, y: y + v }
    },
  }
}

/** Rasterize only the added non-ASCII label. No document text or page graphics are flattened. */
async function localLabel(pdf: PDFDocument, text: string, color: string, resolution = 72, tilt = 0) {
  const canvas = surface(1, 1)
  try {
    const font = (size: number) => `500 ${size}px "Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", sans-serif`
    const probe = paint(canvas)
    probe.font = font(resolution)
    const width = probe.measureText(text).width
    if (!Number.isFinite(width) || width <= 0) throw new Error('当前设备无法显示这段文字')
    const px = Math.min(resolution, Math.floor(resolution * 2016 / width))
    if (px < 16) throw new Error('水印或页码文字过长，请缩短后再试')
    probe.font = font(px)
    const w = Math.min(2048, Math.ceil(probe.measureText(text).width + 16)), h = Math.ceil(px * 1.5)
    const rad = -tilt * Math.PI / 180, cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad))
    canvas.width = Math.ceil(w * cos + h * sin)
    canvas.height = Math.ceil(h * cos + w * sin)
    const brush = paint(canvas)
    brush.translate(canvas.width / 2, canvas.height / 2)
    brush.rotate(rad)
    brush.font = font(px)
    brush.textAlign = 'center'
    brush.textBaseline = 'middle'
    brush.fillStyle = color
    brush.fillText(text, 0, 0, w - 12)
    const png = await encode(canvas, 'image/png')
    const image = await pdf.embedPng(await png.arrayBuffer())
    // Release the PNG decoder's raw buffers promptly on long batches.
    await image.embed()
    // Smooth the transparent edge of angled marks in viewers that honor PDF image interpolation.
    const obj = pdf.context.lookup(image.ref, PDFStream)
    const mask = pdf.context.lookupMaybe(obj.dict.get(PDFName.of('SMask')), PDFStream)
    for (const stream of [obj, mask]) stream?.dict.set(PDFName.of('Interpolate'), PDFBool.True)
    return { image, width: image.width / px, height: image.height / px }
  } finally { release(canvas) }
}

export async function mark(ctx: MobileContext, pdf: PDFDocument, watermark: boolean, report: Report) {
  const o = ctx.options
  const template = String(watermark ? o.watermark ?? '' : o.format ?? '{n} / {total}').trim()
  if (!template || template.length > 80 || /[\x00-\x1f]/.test(template)) throw new Error('请输入 1 至 80 个字符的单行文字')
  const hex = String(o.color ?? '#475569')
  if (!/^#[a-f\d]{6}$/i.test(hex)) throw new Error('请选择有效的文字颜色')
  const n = parseInt(hex.slice(1), 16)
  const color = rgb((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255)
  const chosen = [...new Set(pages(o.pages, pdf.getPageCount()))]
  const size = integer(o.size, watermark ? 46 : 11, 5, watermark ? 180 : 96)
  const start = watermark ? 0 : integer(o.start, 1, 0, 99999)
  const layout = watermark ? choice(o.layout, ['center','grid','dense']) : 'center'
  const position = watermark ? '' : choice(o.position, [
    'bottom-center','bottom-left','bottom-right','top-center','top-left','top-right',
  ])
  const tilt = watermark ? integer(o.tilt, 32, -90, 90) : 0
  const opacity = watermark ? integer(o.opacity, 24, 1, 100) / 100 : 1
  const face = /^[\x20-\x7e]+$/.test(template) ? await pdf.embedFont(StandardFonts.Helvetica) : undefined
  // Rotate a raster label before encoding it. PDF viewers can then resample it without diagonal aliasing.
  const shared = !face && watermark ? await localLabel(pdf, template, hex, 144, tilt) : undefined
  const rotation = shared ? 0 : tilt
  const cos = Math.cos(rotation * Math.PI / 180), sin = Math.sin(rotation * Math.PI / 180)
  for (const [i, pageNumber] of chosen.entries()) {
    report(i / chosen.length, `第 ${pageNumber} 页 · 共 ${pdf.getPageCount()} 页`)
    if (i % 6 === 0) await pause(ctx)
    const text = watermark ? template : template.replaceAll('{n}', String(start + i))
      .replaceAll('{page}', String(pageNumber)).replaceAll('{total}', String(pdf.getPageCount()))
    const page = pdf.getPage(pageNumber - 1), box = view(page)
    const label = face ? undefined : shared ?? await localLabel(pdf, text, hex)
    const unitW = label?.width ?? face!.widthOfTextAtSize(text, 1), unitH = label?.height ?? 1
    let [cols, rows] = layout === 'dense' ? [3,5] : layout === 'grid' ? [2,3] : [1,1]
    if (box.width > box.height) [cols, rows] = [rows, cols]
    const cellW = box.width / cols, cellH = box.height / rows
    const ratio = layout === 'center' ? 0.88 : 0.77
    const scale = Math.min(size, cellW * ratio / (unitW * cos + unitH * Math.abs(sin)),
      cellH * ratio / (unitW * Math.abs(sin) + unitH * cos), cellH * 0.25)
    if (!Number.isFinite(scale) || scale < 3) throw new Error('页面过小或文字过长，请缩短文字后再试')
    const width = scale * unitW, height = scale * unitH
    const rotate = degrees(box.angle + rotation)
    const draw = (cx: number, cy: number) => {
      const half = label ? height / 2 : 0.32 * scale
      const origin = box.point(cx - width * cos / 2 + half * sin, cy - width * sin / 2 - half * cos)
      if (label) page.drawImage(label.image, { ...origin, width, height, rotate, opacity })
      else page.drawText(text, { ...origin, size: scale, font: face, color, opacity, rotate })
    }
    if (watermark) {
      for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) draw((col + 0.5) * cellW, (row + 0.5) * cellH)
    } else {
      const margin = Math.min(24, box.width * 0.06, box.height * 0.06)
      const x = position.endsWith('left') ? margin + width / 2 : position.endsWith('right') ? box.width - margin - width / 2 : box.width / 2
      draw(x, position.startsWith('top') ? box.height - margin - height / 2 : margin + height / 2)
    }
  }
}
