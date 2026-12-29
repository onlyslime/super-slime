import type { MobileContext } from '../../plugin.js'
import { check } from '../images/core.js'
import { workerCode } from './worker.js'

// Treat all three assets as a single versioned unit. Verify the bytes again at
// the execution boundary, including material imported from an offline copy.
const pins = {
  'ort-js': [77024, '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd'],
  'ort-wasm': [14848852, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'],
  u2netp: [4574861, '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'],
} as const

declare global {
  var __slimeMatteAsset: ((id: keyof typeof pins) => Blob) | undefined
}

const notReady = () => new Error('抠图组件未就绪，请在「设置 → 工具缓存」下载或导入本版本的引擎和模型')
const corrupt = () => new Error('抠图组件完整性校验失败，请重新下载或导入本版本的组件')
const unavailable = () => new Error('抠图引擎无法启动，请更新支持 WebAssembly SIMD 和模块 Worker 的系统 WebView')
const outOfMemory = () => new Error('抠图引擎内存不足，请关闭其他应用后重试，或改用桌面版')
const failed = () => new Error('无法生成有效的主体蒙版，请换用主体与背景对比更清晰的照片')

async function verified(ctx: MobileContext, id: keyof typeof pins) {
  check(ctx)
  let blob: Blob
  try { blob = globalThis.__slimeMatteAsset!(id) }
  catch { throw notReady() }
  const [size, digest] = pins[id]
  if (!(blob instanceof Blob) || blob.size !== size) throw corrupt()
  const bytes = await blob.arrayBuffer()
  check(ctx)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  check(ctx)
  if (Array.from(hash, v => v.toString(16).padStart(2, '0')).join('') !== digest) throw corrupt()
  return bytes
}

function command(worker: Worker, signal: AbortSignal, message: { kind: 'init' | 'run' | 'release'; [key: string]: unknown },
  transfer: ArrayBuffer[] = []) {
  const init = message.kind === 'init', predict = message.kind === 'run'
  const timeout = predict ? 90000 : init ? 45000 : 5000
  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    signal.throwIfAborted()
    const finish = (error?: Error, mask?: Uint8ClampedArray) => {
      worker.onerror = worker.onmessage = worker.onmessageerror = null
      signal.removeEventListener('abort', stop)
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(mask ?? new Uint8ClampedArray(0))
    }
    const stop = () => finish(new DOMException('已取消抠图', 'AbortError'))
    const timer = setTimeout(() => finish(new Error('本机抠图超时，请关闭其他应用或改用桌面版')), timeout)
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = e => {
      e.preventDefault()
      finish(init ? unavailable() : outOfMemory())
    }
    worker.onmessageerror = () => finish(failed())
    worker.onmessage = ({ data }) => {
      if (data?.kind === 'error') {
        if (data.code === 'memory') return finish(outOfMemory())
        if (data.code === 'init') return finish(unavailable())
        return finish(failed())
      }
      if (init && data?.kind === 'ready' || message.kind === 'release' && data?.kind === 'released') return finish()
      if (predict && data?.kind === 'result' && data.mask instanceof Uint8ClampedArray && data.mask.length === 320 * 320) {
        return finish(undefined, data.mask)
      }
      finish(failed())
    }
    try { worker.postMessage(message, transfer) }
    catch { finish(unavailable()) }
  })
}

export async function masks(ctx: MobileContext, frames: Uint8ClampedArray<ArrayBuffer>[]) {
  check(ctx)
  if (typeof globalThis.__slimeMatteAsset !== 'function') throw notReady()
  if (typeof Worker !== 'function' || typeof WebAssembly !== 'object' || typeof URL.createObjectURL !== 'function'
    || !globalThis.crypto?.subtle) throw unavailable()
  ctx.progress(.13, '核对本地抠图组件')
  const js = await verified(ctx, 'ort-js')
  const wasm = await verified(ctx, 'ort-wasm')
  const model = await verified(ctx, 'u2netp')
  const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }))
  let entry: string | undefined, current: Worker | undefined
  try {
    entry = URL.createObjectURL(new Blob(['import * as ort from ' + JSON.stringify(url) + '\n', workerCode],
      { type: 'text/javascript' }))
    ctx.progress(.18, '启动本机抠图引擎')
    check(ctx)
    try { current = new Worker(entry, { type: 'module' }) }
    catch { throw unavailable() }
    await command(current, ctx.signal, { kind: 'init', wasm, model }, [wasm, model])
    const result: Uint8ClampedArray[] = []
    for (const [i, rgba] of frames.entries()) {
      ctx.progress(.24 + .46 * i / frames.length, `${i + 1}/${frames.length} · 正在识别主体`)
      try {
        result.push(await command(current, ctx.signal, { kind: 'run', rgba, clear: ctx.options.edge === 'clear' }, [rgba.buffer]))
      } catch (error) {
        check(ctx)
        throw new Error(ctx.files[i].name + ' · ' + (error instanceof Error ? error.message : failed().message))
      }
    }
    await command(current, ctx.signal, { kind: 'release' })
    return result
  } finally {
    current?.terminate()
    if (entry) URL.revokeObjectURL(entry)
    URL.revokeObjectURL(url)
  }
}
