import type { MobileContext } from '../../plugin.js'
import { workerCode } from './worker.js'

declare global {
  var __slimeNoiseAsset: (() => Promise<Blob>) | undefined
}
const sha256 = '05a553f523d59502d133a6d05dbf1878137c9e7bcff06edf5561f7001b62f95f'
const unsupported = () => new Error('无法启动降噪组件，请使用支持 WebAssembly 和模块 Worker 的新版 WebView')

async function bounded<T>(signal: AbortSignal, pending: Promise<T>, ms: number, label: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    timer = setTimeout(() => reject(new Error(label + '超时，请缩短录音或重新准备组件')), ms)
  })
  try { return await Promise.race([pending, stopped]) }
  finally {
    clearTimeout(timer)
    if (stop) signal.removeEventListener('abort', stop)
  }
}

async function asset() {
  if (typeof globalThis.__slimeNoiseAsset !== 'function') throw new Error('人声降噪组件未就绪，请在「设置 → 工具缓存」下载或导入')
  if (typeof Worker !== 'function' || typeof WebAssembly !== 'object' || typeof URL.createObjectURL !== 'function' ||
      !globalThis.crypto?.subtle) throw unsupported()
  const file = await globalThis.__slimeNoiseAsset()
  const invalid = () => new Error('人声降噪组件完整性校验失败，请重新下载或导入当前版本')
  if (!(file instanceof Blob) || file.size !== 1933102) throw invalid()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  if (Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') !== sha256) throw invalid()
  return new Blob([file], { type: 'text/javascript' })
}

type Result = { samples: Float32Array; limited: number }
export type Filter = (samples: Float32Array<ArrayBuffer>, tick: (v: number) => void) => Promise<Result>
export async function withModel<T>(ctx: MobileContext, work: (filter: Filter) => Promise<T>): Promise<T> {
  const { signal } = ctx
  ctx.progress(.05, '核对本地人声降噪组件')
  const file = await bounded(signal, asset(), 30000, '检查降噪组件')
  signal.throwIfAborted()
  const source = URL.createObjectURL(file)
  let workerUrl: string | undefined, current: Worker | undefined
  try {
    workerUrl = URL.createObjectURL(new Blob([
      'import createEngine from ' + JSON.stringify(source) + '\n', workerCode,
    ], { type: 'text/javascript' }))
    try { current = new Worker(workerUrl, { type: 'module' }) }
    catch { throw unsupported() }
    const worker = current
    async function command(samples?: Float32Array<ArrayBuffer>, tick?: (n: number) => void) {
      const length = samples?.length
      const pending = new Promise<Result>((resolve, reject) => {
        signal.throwIfAborted()
        worker.onerror = e => { e.preventDefault(); reject(unsupported()) }
        worker.onmessageerror = () => reject(new Error('无法读取降噪结果'))
        worker.onmessage = ({ data }) => {
          if (!samples) {
            if (data?.type !== 'ready') return reject(unsupported())
            return resolve({ samples: new Float32Array(), limited: 0 })
          }
          if (data?.type === 'progress' && Number.isFinite(data.fraction)) {
            try { tick?.(data.fraction) } catch (error) { reject(error) }
          } else if (data?.type === 'result' && data.samples instanceof Float32Array && data.samples.length === length &&
              Number.isInteger(data.limited) && data.limited >= 0 && data.limited <= data.samples.length) resolve(data)
          else reject(new Error('降噪失败，请检查音频内容或缩短录音'))
        }
        if (!samples) worker.postMessage({ type: 'init' })
        else worker.postMessage({ type: 'filter', samples, strength: Number(ctx.options.strength) / 100 }, [samples.buffer])
      })
      try { return await bounded(signal, pending, samples ? 60000 : 30000, samples ? '人声降噪' : '初始化降噪引擎') }
      finally { worker.onerror = worker.onmessage = worker.onmessageerror = null }
    }
    ctx.progress(.065, '准备离线降噪引擎')
    await command()
    signal.throwIfAborted()
    return await work((pcm, tick) => command(pcm, tick))
  } finally {
    current?.terminate()
    if (workerUrl) URL.revokeObjectURL(workerUrl)
    URL.revokeObjectURL(source)
  }
}
