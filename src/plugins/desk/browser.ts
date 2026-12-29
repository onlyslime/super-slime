import { required } from './formats.js'
import type { TextJob } from './portable.js'
import { base64Input, utf8 } from './text-core.js'

export const limit = 2_000_000
const encoder = new TextEncoder()

export function checkSize(value: string, label: string) {
  if (value.length > limit || encoder.encode(value).byteLength > limit) {
    throw new Error(label + '不能超过 2 MB，请分段处理')
  }
}

export function base64({ text, options }: TextJob) {
  if (options.operation === 'encode') {
    required(text, true)
    if (!text.isWellFormed()) throw new Error('输入含有不完整的 Unicode 字符')
    const bytes = encoder.encode(text)
    const length = options.url ? Math.ceil(bytes.length * 4 / 3) : Math.ceil(bytes.length / 3) * 4
    if (length > limit) throw new Error('Base64 编码结果超过 2 MB，请分段处理')
    // btoa consumes one byte per code unit. Small blocks keep WebView's argument stack bounded.
    const chunks: string[] = []
    for (let i = 0; i < bytes.length; i += 16_384) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16_384)))
    }
    const value = btoa(chunks.join(''))
    return { text: options.url ? value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : value }
  }
  const raw = base64Input(text, !!options.url).replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(raw)
  if (raw.replace(/=+$/, '') !== btoa(binary).replace(/=+$/, '')) throw new Error('Base64 编码或填充位无效')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return utf8(bytes)
}

export function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Some local origins have getRandomValues but do not expose randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 0x40
  bytes[8] = (bytes[8] & 63) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-')
}
