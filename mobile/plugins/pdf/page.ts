import type { PDFPageProxy } from 'pdfjs-dist'
import type { MobileContext, MobileOutput } from '../../plugin.js'
import type { Session } from './engine.js'
import { check, maxOutputs, MiB } from './shared.js'

export class Results {
  outputs: MobileOutput[] = []
  private names = new Set<string>()
  private bytes = 0

  constructor(private readonly limit = 48 * MiB) {}

  add(base: string, extension: string, blob: Blob) {
    if (this.outputs.length >= maxOutputs) throw new Error('结果超过 80 份，请缩小页码范围或分批处理')
    if (blob.size > 32 * MiB) throw new Error('单份结果超过 32 MiB，请降低 DPI 或图像质量')
    if ((this.bytes += blob.size) > this.limit) throw new Error('结果总大小超过 ' + this.limit / MiB + ' MiB，请分批处理')
    let name = base + '.' + extension
    for (let i = 2; this.names.has(name.toLowerCase()); i++) name = `${base} (${i}).${extension}`
    this.names.add(name.toLowerCase())
    this.outputs.push({ name, blob })
  }
}

export async function drawPage(page: PDFPageProxy, session: Session, ctx: MobileContext,
  canvas: HTMLCanvasElement, viewport: ReturnType<PDFPageProxy['getViewport']>) {
  check(ctx)
  const task = page.render({ canvas, viewport, background: '#ffffff' })
  const cancel = () => task.cancel()
  ctx.signal.addEventListener('abort', cancel, { once: true })
  try { await session.wait(task.promise) }
  catch (error) { cancel(); throw error }
  finally { ctx.signal.removeEventListener('abort', cancel) }
  check(ctx)
  // PDF.js records a failed asynchronous image decode as a null image object
  // even when stopAtErrors is on. Avoid exporting a page with a missing scan.
  for (const objects of [page.objs, page.commonObjs]) {
    for (const [id, data] of objects) {
      if (data === null && /(?:^|_)img_/.test(id)) {
        throw new Error('PDF 内包含无法解码的图片，请用桌面版处理并核对原文')
      }
    }
  }
}
