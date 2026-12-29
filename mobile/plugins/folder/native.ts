import type { MobileContext } from '../../plugin.js'
import { type Listing, parse } from './listing.js'

type Native = {
  startFolderScan(id: string, depth: number, limit: number): boolean
  cancelFolderScan(id: string): boolean
}
const host = () => (globalThis as { SuperSlimeAndroid?: Partial<Native> }).SuperSlimeAndroid
export const hasPicker = () => typeof host()?.startFolderScan === 'function' && typeof host()?.cancelFolderScan === 'function'
const event = 'super-slime-folder'
const messages = {
  denied: '请选择系统本机存储中的一个子目录',
  provider: '无法读取该目录，请检查授权或选择其他本机目录',
  timeout: '读取目录超时，请选择更小的子目录',
  paused: '应用已离开前台，目录扫描已停止',
  busy: '另一个文件操作尚未结束，请稍后重试',
  picker: '系统目录选择器不可用，可改为手动选择文件',
}

export function choose(ctx: MobileContext): Promise<Listing> {
  if (!hasPicker() || !globalThis.crypto?.randomUUID) throw new Error(messages.picker)
  const native = host() as Native
  const id = crypto.randomUUID(), depth = Number(ctx.options.depth), limit = Number(ctx.options.limit)
  ctx.progress(.02, '等待选择本机目录')
  ctx.signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    let active = true, started = false, last = 0
    let timer: ReturnType<typeof setTimeout>
    function finish(error?: unknown, result?: Listing, cancel = false) {
      if (!active) return
      active = false
      clearTimeout(timer)
      window.removeEventListener(event, receive)
      ctx.signal.removeEventListener('abort', abort)
      if (cancel) {
        try { native.cancelFolderScan(id) } catch { /* Activity has already exited. */ }
      }
      if (result) resolve(result)
      else reject(error)
    }
    function abort() { finish(ctx.signal.reason, undefined, true) }
    function timeout() { finish(new Error(messages.timeout), undefined, true) }
    function receive(e: Event) {
      const detail = (e as CustomEvent).detail
      if (!active || detail?.id !== id) return
      try {
        if (detail.state === 'progress') {
          if (!started) {
            started = true
            clearTimeout(timer)
            timer = setTimeout(timeout, 18000)
          }
          const n = Number(detail.data)
          if (!Number.isInteger(n) || n < last || n > limit) return
          last = n
          ctx.progress(.05 + .8 * n / limit, `检查目录 · 已读取 ${n} 项`)
        } else if (detail.state === 'done') {
          finish(undefined, parse(detail.data, depth, limit))
        } else if (detail.state === 'cancelled') {
          finish(new DOMException('已取消目录选择', 'AbortError'))
        } else {
          const code = detail.data
          finish(new Error(typeof code === 'string' && Object.hasOwn(messages, code)
            ? messages[code as keyof typeof messages] : messages.provider))
        }
      } catch (error) { finish(error, undefined, true) }
    }
    window.addEventListener(event, receive)
    ctx.signal.addEventListener('abort', abort, { once: true })
    timer = setTimeout(timeout, 300000)
    try {
      if (!native.startFolderScan(id, depth, limit)) finish(new Error(messages.busy))
    } catch { finish(new Error(messages.picker)) }
  })
}
