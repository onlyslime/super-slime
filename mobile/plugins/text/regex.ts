import type { TextJob, TextResult } from '../../../src/plugins/desk/portable.js'
import { regexSettings, regexTable } from '../../../src/plugins/desk/text-core.js'
import { limit } from './native.js'

// Static Worker code. The expression and source text cross the boundary only as message data.
const script = `
self.onmessage = ({ data: { pattern, flags, global, text, limit } }) => {
  try {
    const expression = new RegExp(pattern, global ? flags : flags + 'g')
    const rows = []
    const encoder = new TextEncoder()
    let size = 0, truncated = false
    for (const m of text.matchAll(expression)) {
      if (rows.length === 2000) { truncated = true; break }
      for (const value of m) {
        size += (value ? encoder.encode(value).byteLength : 0) + 4
        if (size > limit) return self.postMessage({ error: '匹配结果超过 2 MB，请减少匹配范围或捕获组' })
      }
      rows.push([rows.length + 1, m.index, m[0], m.slice(1).join(' · ')])
      if (!global) break
    }
    self.postMessage({ rows, truncated })
  } catch {
    self.postMessage({ error: '正则表达式无效，请检查括号、转义和修饰符' })
  }
}
`

const unsupported = () => new Error('当前 WebView 无法启动独立线程，已停用正则测试。请使用支持 Web Worker 的新版浏览器')

export async function regex(ctx: TextJob): Promise<TextResult> {
  const details = regexSettings(ctx)
  const { signal, text } = ctx
  signal.throwIfAborted()
  if (typeof Worker !== 'function' || typeof URL.createObjectURL !== 'function') throw unsupported()
  const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
  let thread: Worker | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    try { thread = new Worker(url) }
    catch { throw unsupported() }
    const worker = thread
    return await new Promise<TextResult>((resolve, reject) => {
      abort = () => reject(signal.reason ?? new DOMException('已取消', 'AbortError'))
      signal.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => reject(new Error('正则计算超过 2 秒，已中止。请简化表达式或缩短文本')), 2_000)
      worker.onerror = e => { e.preventDefault(); reject(unsupported()) }
      worker.onmessageerror = () => reject(new Error('正则结果读取失败，请减少匹配范围'))
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error))
        else resolve(regexTable(data.rows, data.truncated))
      }
      worker.postMessage({ ...details, text, limit })
    })
  } finally {
    clearTimeout(timer)
    if (abort) signal.removeEventListener('abort', abort)
    thread?.terminate()
    URL.revokeObjectURL(url)
  }
}
