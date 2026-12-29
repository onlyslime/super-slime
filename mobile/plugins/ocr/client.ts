import type { MobileContext } from '../../plugin.js'
import { bootstrap } from './worker.js'

type Language = 'chi_sim' | 'eng'
type Models = Partial<Record<Language, Blob>>
type Assets = Models & { core: Blob; wasm: Blob }
export type Scan = { text: string; confidence: number }
type ScanProgress = (value: number) => void
type Command =
  | { type: 'init'; wasm: Blob; models: Models; psm: number }
  | { type: 'scan'; png: Blob; dpi: number }
  | { type: 'close' }

declare global {
  /** The host resolved these local dependencies after selecting the input and languages. */
  var __slimeOcrAssets: (() => Promise<Assets>) | undefined
}

const expected: Record<keyof Assets, [number, string]> = {
  core: [89271, 'e48e2f02ddae3716c8dd24bf41cd290d4efa96892d689cdc4013c2545d63f469'],
  wasm: [2857601, '34e8d50cac216427d86bf397d610fdd9f49492539bbcdfbfccc4eda20c810bea'],
  chi_sim: [1718768, 'b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c'],
  eng: [2952873, '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91'],
}
const names: Record<keyof Assets, string> = { core: 'OCR 核心脚本', wasm: 'OCR 引擎', chi_sim: '简体中文语言包', eng: '英语语言包' }
const unsupported = () => new Error('无法启动 OCR，请使用支持 WebAssembly SIMD、Worker 和 gzip 解压的新版 WebView')
const errors: Record<string, string> = {
  model: '语言包无法加载，请重新导入所选语言包',
  image: '未能读取画面，请先将文件转为清晰的静态图片',
  text: '单页识别结果超过 10 万字符，请拆分页面',
  scan: '识别失败，请缩小图片或降低 PDF 识别精度',
}

async function verify(key: keyof Assets, value: Blob | undefined) {
  if (!(value instanceof Blob)) throw new Error(names[key] + '未就绪，请在「设置 → 工具缓存」下载或导入')
  const [size, digest] = expected[key]
  const invalid = () => new Error(names[key] + '完整性校验失败，请重新下载或导入当前版本')
  if (value.size !== size) throw invalid()
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await value.arrayBuffer()))
  if (Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') !== digest) throw invalid()
  return value
}

async function bounded<T>(signal: AbortSignal, promise: Promise<T>, ms: number, label: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  const limit = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
    if (signal.aborted) return abort()
    signal.addEventListener('abort', abort, { once: true })
    timer = setTimeout(() => reject(new Error(label + '超时，请缩小图片或减少页数')), ms)
  })
  try { return await Promise.race([promise, limit]) }
  finally {
    clearTimeout(timer)
    if (abort) signal.removeEventListener('abort', abort)
  }
}

async function assets(ctx: MobileContext) {
  if (typeof globalThis.__slimeOcrAssets !== 'function') throw new Error('OCR 组件未就绪，请在「设置 → 工具缓存」检查安装状态')
  if (typeof Worker !== 'function' || typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function' ||
      typeof URL.createObjectURL !== 'function' || !globalThis.crypto?.subtle) throw unsupported()
  const supplied = await globalThis.__slimeOcrAssets()
  ctx.signal.throwIfAborted()
  const core = await verify('core', supplied?.core)
  const wasm = await verify('wasm', supplied?.wasm)
  const models: Models = {}
  for (const name of ['chi_sim', 'eng'] as const) {
    ctx.signal.throwIfAborted()
    if (String(ctx.options.language).includes(name)) models[name] = await verify(name, supplied[name])
  }
  return { core, wasm, models }
}

export type Recognize = (png: Blob, dpi: number, progress: ScanProgress) => Promise<Scan>

export async function withOcr<T>(ctx: MobileContext, run: (recognize: Recognize) => Promise<T>): Promise<T> {
  const signal = ctx.signal
  ctx.progress(.01, '核对 OCR 组件和语言包')
  const { core, wasm, models } = await bounded(signal, assets(ctx), 30000, '检查 OCR 组件')
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([core, '\n', bootstrap], { type: 'text/javascript' }))
  let thread: Worker | undefined
  try {
    try { thread = new Worker(url) }
    catch { throw unsupported() }
    const worker = thread
    async function command(data: Command, ms: number, label: string, progress?: ScanProgress) {
      let previous = 0
      const pending = new Promise<Scan>((resolve, reject) => {
        signal.throwIfAborted()
        worker.onerror = event => { event.preventDefault(); reject(unsupported()) }
        worker.onmessageerror = () => reject(new Error('无法读取 OCR 结果，请缩小图片后重试'))
        worker.onmessage = event => {
          const msg = event.data
          if (msg?.type === 'ok') resolve(msg)
          else if (msg?.type === 'progress' && Number.isFinite(msg.value)) {
            const fraction = Math.max(0, Math.min(1, msg.value / 100))
            if (fraction > previous) {
              previous = fraction
              try { progress?.(fraction) } catch (error) { reject(error) }
            }
          } else reject(errors[msg?.reason] ? new Error(errors[msg.reason]) : unsupported())
        }
        worker.postMessage(data)
      })
      try { return await bounded(signal, pending, ms, label) }
      finally { worker.onmessage = worker.onmessageerror = worker.onerror = null }
    }
    ctx.progress(.04, '初始化本地识别引擎')
    await command({ type: 'init', wasm, models, psm: Number(ctx.options.psm) }, 45000, 'OCR 初始化')
    const result = await run(async (png, dpi, progress) => {
      const info = await command({ type: 'scan', png, dpi }, 60000, '单页识别', progress)
      if (typeof info.text !== 'string' || !Number.isFinite(info.confidence)) throw new Error('识别结果不完整')
      return info
    })
    await command({ type: 'close' }, 2000, '释放 OCR 引擎').catch(() => {})
    signal.throwIfAborted()
    return result
  } finally {
    thread?.terminate()
    URL.revokeObjectURL(url)
  }
}
