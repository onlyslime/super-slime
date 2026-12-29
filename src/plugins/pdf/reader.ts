import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas } from './canvas.js'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { Context } from '../../shared/plugin.js'
import { pageList, pageStatus, pdfError, source } from './common.js'

// Import after canvas initialization even when the bundler hoists other static imports.
const local = createRequire(import.meta.url)
const managed = (globalThis as {__slimePdfEntry?:string}).__slimePdfEntry
const file = managed ?? local.resolve('pdfjs-dist/legacy/build/pdf.mjs')
if(!file)throw Error('缺少 PDF 阅读组件，请重新准备')
const entry = pathToFileURL(file).href
const { getDocument, ImageKind, OPS } = await import(entry) as typeof import('pdfjs-dist/legacy/build/pdf.mjs')
export { ImageKind, OPS }
const root = dirname(dirname(dirname(file)))
const assets = (dir: string) => join(root, dir).replaceAll('\\', '/') + '/'
const maxPixels = 48_000_000

/** All resources come from the local package, including CJK maps and standard fonts. */
export async function withPdf<T>(file: string, fn: (doc: PDFDocumentProxy) => Promise<T>) {
  const input = await source(file)
  const task = getDocument({
    data: new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
    useWorkerFetch: false, useSystemFonts: false, stopAtErrors: true, verbosity: 0,
    cMapUrl: assets('cmaps'), cMapPacked: true, standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'), iccUrl: assets('iccs'), maxImageSize: maxPixels,
  })
  try {
    const pdf = await task.promise.catch(error => { throw pdfError(file, error) })
    return await fn(pdf)
  } finally {
    await task.destroy()
  }
}

export type Report = (fraction: number, message?: string) => void

export async function eachPage(
  ctx: Context, file: string, report: Report,
  fn: (page: PDFPageProxy, total: number, renderAt: (dpi: number) => Promise<Surface>) => Promise<void>,
) {
  await withPdf(file, async pdf => {
    const pages = pageList(ctx.options.pages, pdf.numPages)
    // A high-DPI page can consume hundreds of megabytes. Reuse one surface per document.
    let surface: Surface | undefined
    try {
      for (const [i, n] of pages.entries()) {
        ctx.signal.throwIfAborted()
        report(i / pages.length, pageStatus(n, pdf.numPages))
        const page = await pdf.getPage(n)
        try {
          await fn(page, pdf.numPages, async dpi => {
            surface = await render(page, dpi, ctx.signal, surface)
            return surface
          })
        } finally {
          page.cleanup()
        }
      }
    } finally {
      if (surface) { surface.width = 1; surface.height = 1 }
    }
  })
}

type Surface = import('@napi-rs/canvas').Canvas
export async function render(page: PDFPageProxy, dpi: number, signal: AbortSignal, existing?: Surface) {
  signal.throwIfAborted()
  const viewport = page.getViewport({ scale: dpi / 72 })
  const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height)
  if (![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 16384) || width * height > maxPixels) {
    throw new Error(`第 ${page.pageNumber} 页渲染尺寸过大，请降低 DPI 后重试`)
  }
  if (existing && (existing.width !== width || existing.height !== height)) {
    existing.width = 1
    existing.height = 1
    existing = undefined
  }
  const canvas = existing ?? createCanvas(width, height)
  if (existing) existing.getContext('2d').clearRect(0, 0, width, height)
  const task = page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: '#ffffff' })
  const cancel = () => task.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    await task.promise
    return canvas
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export async function readText(ctx: Context, file: string, report: Report) {
  const parts: string[] = []
  let length = 0
  await eachPage(ctx, file, report, async page => {
    const content = await page.getTextContent()
    let text = ''
    for (const item of content.items) {
      if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '')
    }
    length += text.length
    if (length > 16 * 1024 ** 2) throw new Error('文档文本过长，请选择较少的页面')
    parts.push(text.trim())
  })
  return parts
}
