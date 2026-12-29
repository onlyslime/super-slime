import type { MobileContext } from '../../plugin.js'
import { blank, check, choice, Exports, integer, MiB, pause, stem } from './common.js'
import { encode, paint, release, surface } from './canvas.js'
import { checkPdfImage, validateSize } from './image-input.js'

async function picture(ctx: MobileContext, file: File, edge: number, quality: number) {
  await checkPdfImage(file)
  check(ctx)
  if (typeof createImageBitmap !== 'function') throw new Error('当前系统不支持本地图片解码，请更新浏览器或系统 WebView')
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error(`无法解码 ${file.name}，请检查图片是否损坏`)
  })
  try {
    check(ctx)
    const { width, height } = bitmap
    validateSize(width, height, file.name)
    const scale = Math.min(1, edge / Math.max(width, height))
    const canvas = surface(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    try {
      const brush = paint(canvas)
      brush.fillStyle = '#fff'
      brush.fillRect(0, 0, canvas.width, canvas.height)
      brush.imageSmoothingEnabled = true
      brush.imageSmoothingQuality = 'high'
      brush.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      return await encode(canvas, 'image/jpeg', quality / 100)
    } finally { release(canvas) }
  } finally { bitmap.close() }
}

export async function fromImages(ctx: MobileContext, out: Exports) {
  const paper = choice(ctx.options.paper, ['a4', 'fit', 'letter'])
  const margin = paper === 'fit' ? 0 : integer(ctx.options.margin, 18, 0, 120)
  const quality = integer(ctx.options.quality, 85, 30, 96)
  const edge = Number(choice(ctx.options.longEdge, ['1920', '1280', '2560']))
  const pdf = await blank()
  let total = 0
  for (const [i, file] of ctx.files.entries()) {
    ctx.progress(i / ctx.files.length * 0.94, `第 ${i + 1}/${ctx.files.length} 页 · ${file.name}`)
    await pause(ctx)
    const jpg = await picture(ctx, file, edge, quality)
    check(ctx)
    total += jpg.size
    if (total > 31 * MiB) throw new Error('图册接近 32 MiB 上限，请降低图片质量或减少数量')
    const image = await pdf.embedJpg(await jpg.arrayBuffer())
    let [width, height] = paper === 'a4' ? [595.28,841.89] : [612,792]
    if (paper === 'fit') [width, height] = [image.width * 0.75, image.height * 0.75]
    else if (image.width > image.height) [width, height] = [height, width]
    const fit = image.scaleToFit(width - margin * 2, height - margin * 2)
    pdf.addPage([width, height]).drawImage(image, { ...fit, x: (width - fit.width) / 2, y: (height - fit.height) / 2 })
  }
  ctx.progress(0.96, '正在保存图册')
  await out.add(pdf, stem(ctx.files[0].name) + '_图册')
  return `已生成 ${pdf.getPageCount()} 页 PDF 图册`
}
