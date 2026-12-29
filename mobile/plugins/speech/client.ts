import type { MobileContext } from '../../plugin.js'
import { workerCode } from './worker.js'

const pins = {
  'whisper-js': [128967, '6c8c1b9ac89e65e6da97016672d74808c42b5592d5e67b922dd4460c20ecf349'],
  'whisper-wasm': [4732910, 'b59f45402049480b1ecc697cacb1ea1cdbe47022e0db74d5bdcd0b194e27ab72'],
  'whisper-model': [32152673, '818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7'],
} as const
type SpeechAsset = keyof typeof pins
type Host = { __slimeSpeechAsset?: (id: SpeechAsset) => Blob | Promise<Blob> }
export type Segment = { text: string; start: number; end: number; noSpeechProb?: number; avgLogprob?: number }

const unavailable = () => new Error('无法启动本地语音识别，请检查可用内存和 WebView 对 WebAssembly 的支持')
const missing = () => new Error('语音识别组件未就绪，请在「设置 → 工具缓存」准备 Whisper 引擎和多语言模型')
async function verified(id: SpeechAsset) {
  const getter = (globalThis as Host).__slimeSpeechAsset
  if (typeof getter !== 'function') throw missing()
  const part = await getter(id)
  const [size, hash] = pins[id]
  const invalid = () => new Error('语音识别组件校验失败，请重新下载或导入当前版本')
  if (!(part instanceof Blob) || part.size !== size) throw invalid()
  const bytes = await part.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') !== hash) throw invalid()
  return bytes
}

async function waitFor<T>(signal: AbortSignal, work: Promise<T>, timeout: number, label: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: (() => void) | undefined
  const interrupted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    timer = setTimeout(() => reject(new Error(label + '超时，请缩短片段或稍后再试')), timeout)
  })
  try { return await Promise.race([work, interrupted]) }
  finally {
    clearTimeout(timer)
    if (stop) signal.removeEventListener('abort', stop)
  }
}

export async function recognize(ctx: MobileContext, samples: Float32Array<ArrayBuffer>) {
  const { signal, progress } = ctx
  if (typeof Worker !== 'function' || typeof WebAssembly !== 'object' || !globalThis.crypto?.subtle ||
      typeof URL.createObjectURL !== 'function') throw unavailable()
  const load = (id: SpeechAsset) => waitFor(signal, verified(id), 30000, '检查语音组件')
  progress(.14, '校验本地识别引擎')
  const glue = await load('whisper-js')
  progress(.17, '校验语音处理模块')
  const binary = await load('whisper-wasm')
  progress(.2, '校验多语言模型')
  const model = await load('whisper-model')
  progress(.25, '启动离线语音识别')
  const source = URL.createObjectURL(new Blob([glue], { type: 'text/javascript' }))
  let address: string | undefined, worker: Worker | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  try {
    address = URL.createObjectURL(new Blob([
      'import createEngine from ' + JSON.stringify(source) + '\n', workerCode,
    ], { type: 'text/javascript' }))
    try { worker = new Worker(address, { type: 'module' }) }
    catch { throw unavailable() }
    const current = worker
    let previous = 0
    const pending = new Promise<Segment[]>((resolve, reject) => {
      current.onerror = event => { event.preventDefault(); reject(unavailable()) }
      current.onmessageerror = () => reject(new Error('无法读取语音识别结果'))
      current.onmessage = ({ data }) => {
        try {
          signal.throwIfAborted()
          if (data?.type === 'model') progress(.3, '载入 Whisper Tiny 多语言模型')
          else if (data?.type === 'speech') {
            const start = performance.now()
            progress(.35, '正在本机识别，请保持应用在前台')
            heartbeat = setInterval(() => {
              try {
                const seconds = Math.floor((performance.now() - start) / 1000)
                progress(.35 + .58 * previous / 100, '正在本机识别 · 已用时 ' + seconds + ' 秒')
              } catch (error) { reject(error) }
            }, 1500)
          } else if (data?.type === 'progress' && Number.isFinite(data.value)) {
            previous = Math.min(100, Math.max(previous, data.value))
            progress(.35 + .58 * previous / 100, '正在本机识别，请保持应用在前台')
          } else if (data?.type === 'result' && Array.isArray(data.segments)) resolve(data.segments)
          else if (data?.phase === 'speech') reject(new Error('语音识别失败，请使用较短、清晰的单人讲话'))
          else reject(unavailable())
        } catch (err) { reject(err) }
      }
      current.postMessage({ binary, model, samples, language: ctx.options.language },
        [binary, model, samples.buffer])
    })
    return await waitFor(signal, pending, 120000, '离线语音识别')
  } finally {
    clearInterval(heartbeat)
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    }
    if (address) URL.revokeObjectURL(address)
    URL.revokeObjectURL(source)
  }
}
