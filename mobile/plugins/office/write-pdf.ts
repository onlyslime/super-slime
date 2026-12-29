import { PDFDocument, PageSizes } from 'pdf-lib'
import type { MobileContext } from '../../plugin.js'
import { MiB, turn } from '../files/shared.js'
import type { Block } from './model.js'
import { paginate } from './pdf-layout.js'

const maxBytes = 16 * MiB
const tooLarge = () => new Error('单份 PDF 超过 16 MB，请拆分文档')

function jpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.size && blob.type === 'image/jpeg') resolve(blob)
      else reject(new Error('无法压缩页面，请释放内存后重试'))
    }, 'image/jpeg', quality)
  })
}

// Only loaded for PDF output. No live source HTML, font downloads or external
// image URLs enter this path. One scratch canvas is reused across all pages.
export async function writePdf(blocks: Block[], { signal, options }: MobileContext, report: MobileContext['progress']) {
  signal.throwIfAborted()
  const [a, b] = options.paper === 'letter' ? PageSizes.Letter : PageSizes.A4
  const [width, height] = options.orientation === 'landscape' ? [b, a] : [a, b]
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * 2)
  canvas.height = Math.round(height * 2)
  try {
    const g = canvas.getContext('2d', { alpha: false })
    if (!g) throw new Error('无法创建页面画布，请释放内存后重试')
    const pages = await paginate(blocks, g, signal, n => report(n * .42, '排版正文与表格'))
    const pdf = await PDFDocument.create({ updateMetadata: false })
    pdf.setCreator('super-slime')
    pdf.setProducer('super-slime / pdf-lib')
    let bytes = 0
    for (const [i, draw] of pages.entries()) {
      report(.42 + i / pages.length * .55, `生成 PDF 第 ${i + 1} / ${pages.length} 页`)
      await turn(signal)
      g.fillStyle = '#ffffff'
      g.fillRect(0, 0, canvas.width, canvas.height)
      for (const command of draw) command()
      draw.length = 0
      if (g.isContextLost?.()) throw new Error('页面画布已失效，请释放内存后重试')
      let blob = await jpeg(canvas, .9)
      signal.throwIfAborted()
      if (blob.size > maxBytes) throw tooLarge()
      // Share the remaining budget across pages, allowing space for PDF objects.
      // On dense pages try one lower quality without reducing text resolution.
      const budget = Math.max(1, (maxBytes - 96 * 1024 - bytes) / (pages.length - i))
      if (blob.size > budget) {
        const ratio = blob.size / budget
        const compact = await jpeg(canvas, ratio < 1.2 ? .82 : ratio < 1.5 ? .76 : .72)
        signal.throwIfAborted()
        if (compact.size < blob.size) blob = compact
      }
      if ((bytes += blob.size) > maxBytes) throw tooLarge()
      const image = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()))
      if (image.width !== canvas.width || image.height !== canvas.height || g.isContextLost?.()) {
        throw new Error('页面渲染不完整，请释放内存后重试')
      }
      pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height })
    }
    // Release the raster surface before allocating the serialized document.
    canvas.width = canvas.height = 1
    report(.98, '封装图像型 PDF')
    await turn(signal)
    const data = await pdf.save({ objectsPerTick: 20, addDefaultPage: false })
    signal.throwIfAborted()
    if (data.length > maxBytes) throw tooLarge()
    return new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
  } finally {
    if (canvas.width !== 1) canvas.width = canvas.height = 1
  }
}
