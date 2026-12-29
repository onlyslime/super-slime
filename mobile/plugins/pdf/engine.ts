import type { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist'
import type { MobileContext } from '../../plugin.js'
import { check, maxPages } from './shared.js'

type Assets = { main: Blob; worker: Blob }
type Library = typeof import('pdfjs-dist')
type Guard = <T>(operation: Promise<T>, timeout?: number) => Promise<T>
type Mode = 'standard' | 'images' | 'visual'
const limits = { standard: 16_000_000, images: 6_000_000, visual: 10_000_000 }
export type Session = {
  ops: Library['OPS']
  kinds: Library['ImageKind']
  read<T>(file: File, visit: (pdf: PDFDocumentProxy) => Promise<T>): Promise<T>
  wait: Guard
  releaseImages(pdf: PDFDocumentProxy): Promise<void>
}

declare global {
  // The application supplies the two locally verified PDF.js legacy ESM artifacts.
  var __slimePdfJs: (() => Promise<Assets>) | undefined
}

const unsupported = () => new Error('当前浏览器无法运行 PDF 阅读组件，请使用 Android System WebView 125 及以上版本')
const unavailable = () => new Error('PDF 阅读组件尚未就绪，请检查组件缓存或重新打开工具')
const cancelled = () => new Error('任务已取消')
const tooLarge = (mode: Mode) => new Error('PDF 内嵌图片超过 ' + limits[mode] / 10_000 + ' 万像素，请在桌面版处理')
const exceedsImageLimit = (message: string) => message.includes('Image exceeded maximum allowed size')
const javascript = (blob: Blob) => blob.slice(0, blob.size, 'text/javascript')

// On file://, creating a type:module Worker directly from a page Blob fails in
// Chromium. Transfer the verified module as a Blob and import it in its own realm.
const bootstrap = `
self.onmessage = async ({ data }) => {
  self.onmessage = null
  const url = URL.createObjectURL(data)
  try {
    await import(url)
    self.postMessage('slime-pdf-ready')
  } catch {
    self.postMessage('slime-pdf-unavailable')
  } finally { URL.revokeObjectURL(url) }
}
`

let library: Promise<Library> | undefined
async function load(blob: Blob): Promise<Library> {
  const url = URL.createObjectURL(javascript(blob))
  try {
    const api = await import(url) as Library
    if (typeof api.getDocument !== 'function' || typeof api.PDFWorker?.create !== 'function') throw unsupported()
    return api
  } catch { throw unsupported() }
  finally { URL.revokeObjectURL(url) }
}

function guard(signal: AbortSignal): Guard {
  return async <T>(operation: Promise<T>, timeout = 45_000) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop: (() => void) | undefined
    const limit = new Promise<never>((_,reject) => {
      stop = () => reject(signal.reason ?? cancelled())
      if (signal.aborted) return stop()
      signal.addEventListener('abort', stop, { once:true })
      timer = setTimeout(()=>reject(new Error('读取 PDF 超时，请缩小页码范围或改用桌面版')),timeout)
    })
    try { return await Promise.race([operation,limit]) }
    finally {
      clearTimeout(timer)
      if (stop) signal.removeEventListener('abort',stop)
    }
  }
}

async function read<T>(api: Library, worker: PDFWorker, wait: Guard, ctx: MobileContext, mode: Mode, file: File,
  visit: (pdf: PDFDocumentProxy) => Promise<T>): Promise<T> {
  check(ctx)
  const bytes = new Uint8Array(await wait(file.arrayBuffer()))
  const invalid = () => new Error(file.name + ' 无法读取，请检查文档完整性或改用桌面版')
  if (!new TextDecoder().decode(bytes.subarray(0,1024)).includes('%PDF-')) throw invalid()
  let needsMap = false
  class OfflineOnly {
    async fetch({kind}: {kind:string}): Promise<never> {
      if (kind === 'cMapUrl') needsMap = true
      throw new Error('当前文档需要外部资源')
    }
  }
  const task = api.getDocument({
    data: bytes, worker, verbosity:0, stopAtErrors:true, enableXfa:false,
    disableAutoFetch:true, disableRange:true, disableStream:true,
    useWorkerFetch:false, BinaryDataFactory:OfflineOnly, useSystemFonts:true, useWasm:false,
    // No renderer.mjs or auxiliary network assets. Rasterization uses the page canvas.
    disableWorkerRendering:true, maxImageSize:limits[mode], canvasMaxAreaInBytes:32_000_000,
    // Request raw image samples, avoiding bitmap premultiplication and automatic resizing.
    ...(mode === 'images' ? { isOffscreenCanvasSupported: false, isImageDecoderSupported: false } : {}),
  })
  const mapError = () => new Error(file.name + ' 需要额外的字符映射表，请使用桌面版处理')
  try {
    const doc = await wait(task.promise)
    if (!doc.numPages || doc.numPages > maxPages) throw new Error(file.name + ' 请提供 1 至 400 页的 PDF')
    const value = await visit(doc)
    if (needsMap) throw mapError()
    return value
  } catch (error) {
    check(ctx)
    if (needsMap) throw mapError()
    if (error instanceof Error) {
      if (error.name === 'PasswordException') throw new Error(file.name + ' 受密码保护，请先提供未加密副本')
      if (exceedsImageLimit(error.message)) throw tooLarge(mode)
      if (/[\u4e00-\u9fff]/.test(error.message)) throw error
    }
    throw invalid()
  } finally {
    // A failed or cancelled worker might never acknowledge teardown.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        task.destroy().catch(()=>{}),
        new Promise<void>(resolve=>{timer=setTimeout(resolve,600)}),
      ])
    } finally { clearTimeout(timer) }
  }
}

export async function withReader<T>(ctx: MobileContext, run: (session: Session) => Promise<T>, mode: Mode = 'standard'): Promise<T> {
  check(ctx)
  if (typeof globalThis.__slimePdfJs !== 'function') throw unavailable()
  if (typeof Worker !== 'function' || typeof URL.createObjectURL !== 'function' ||
      typeof AbortSignal.any !== 'function') throw unsupported()
  const failures = new AbortController()
  const signal = AbortSignal.any([ctx.signal,failures.signal])
  const wait = guard(signal)
  const assets = await wait(globalThis.__slimePdfJs())
  if (!(assets?.main instanceof Blob) || !assets.main.size ||
      !(assets.worker instanceof Blob) || !assets.worker.size) throw unavailable()
  library ??= load(assets.main).catch(error=>{library=undefined;throw error})
  const api = await wait(library)
  check(ctx)
  const url = URL.createObjectURL(new Blob([bootstrap],{type:'text/javascript'}))
  let thread: Worker | undefined
  let worker: PDFWorker | undefined
  try {
    try { thread = new Worker(url) }
    catch { throw unsupported() }
    const port = thread
    port.onerror = event => {event.preventDefault();failures.abort(unsupported())}
    port.onmessageerror = () => failures.abort(unsupported())
    await wait(new Promise<void>((resolve,reject)=>{
      port.onmessage = ({data})=>{
        if (data === 'slime-pdf-ready') resolve()
        if (data === 'slime-pdf-unavailable') reject(unsupported())
      }
      port.postMessage(javascript(assets.worker))
    }),15_000)
    // PDF.js can dispatch decoded image buffers before getOperatorList() resolves.
    // Bound a page's images while they arrive, before all of them can accumulate.
    let decoded = 0
    const limit = mode === 'images' ? 12_000_000 : 16_000_000
    async function releaseImages(pdf: PDFDocumentProxy) {
      // Large images reused across pages may also be in the document's common cache.
      if (decoded >= 1_000_000) await wait(pdf.cleanup())
      decoded = 0
    }
    // In 6.5.438 a rejected operator stream can mark the last chunk complete
    // before RenderTask.promise sees the rejection. Reject incomplete renders.
    port.onmessage = ({data}) => {
      if (mode !== 'standard' && Array.isArray(data?.data)) {
        const args = data.data
        const raster = data.action === 'obj' && args[2] === 'Image' ? args[3]
          : data.action === 'commonobj' && args[1] === 'Image' ? args[2] : null
        if (raster && (decoded += raster.width * raster.height) > limit) {
          failures.abort(new Error('单页内嵌图片超过 ' + limit / 10_000 + ' 万像素，请在桌面版处理'))
          port.terminate()
          return
        }
      }
      if (typeof data?.stream !== 'number' || typeof data?.reason?.message !== 'string') return
      if (exceedsImageLimit(data.reason.message)) failures.abort(tooLarge(mode))
      else if (data.reason.name !== 'AbortException') failures.abort(new Error('PDF 页面读取不完整，请在桌面版处理'))
    }
    const active = worker = api.PDFWorker.create({port,verbosity:0})
    const result = await run({ wait, releaseImages, ops: api.OPS, kinds: api.ImageKind,
      read: (file,visit) => read(api,active,wait,ctx,mode,file,visit) })
    signal.throwIfAborted()
    return result
  } catch (error) {
    if (ctx.signal.aborted) throw cancelled()
    if (failures.signal.aborted) throw failures.signal.reason
    throw error
  } finally {
    try { worker?.destroy() }
    finally {
      thread?.terminate()
      URL.revokeObjectURL(url)
    }
  }
}
