import type { TextJob, TextResult } from './portable.js'
import { bounded, required } from './formats.js'

const Mi = 1024 ** 2

export function regexSettings({ text, options }: TextJob) {
  required(text, true)
  const flags = String(options.flags ?? '')
  const pattern = String(options.pattern)
  if (pattern.length > 8192) throw new Error('正则表达式超过 8192 个字符，请缩短表达式')
  if (!/^[dgimsuvy]*$/.test(flags) || new Set(flags).size !== flags.length || flags.includes('u') && flags.includes('v')) {
    throw new Error('请检查正则修饰符，可用 d、g、i、m、s、u、v、y，u 与 v 不能同时使用')
  }
  const global = flags.includes('g')
  return { pattern, flags, global }
}

export function regexTable(rows: (string | number)[][], truncated: boolean): TextResult {
  return {
    table: { columns: ['序号', '起点（从 0 开始）', '匹配内容', '捕获组'], rows },
    summary: truncated ? '仅显示前 2,000 项匹配' : '匹配 ' + rows.length + ' 项',
  }
}

export function base64Input(text: string, url: boolean) {
  const raw = required(text).replace(/\s+/g, '')
  const alphabet = url ? /^[\w-]+={0,2}$/ : /^[a-zA-Z0-9+/]+={0,2}$/
  if (!alphabet.test(raw) || raw.length % 4 === 1 || (raw.endsWith('=') && raw.length % 4 !== 0)) {
    throw new Error('Base64 格式无效，请检查字符、填充和 URL 安全模式')
  }
  return raw
}

export function utf8(bytes: Uint8Array): TextResult {
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } }
  catch { throw new Error('解码结果并非有效 UTF-8 文本，请检查输入或改用文件转换') }
}

const badTime = () => new Error('日期无效，请输入 Unix 时间戳或 ISO 日期，例如 2024-06-01T08:30:00+08:00')
function parseDate(raw: string, unit: string): Date {
  if (!raw) return new Date()
  if (raw.length > 80) throw badTime()
  const numeric = /^([+-]?)(\d+)(?:\.(\d{1,3}))?$/.exec(raw)
  if (numeric) {
    const [, sign, digits, fraction] = numeric
    const ms = unit === 'ms' || unit === 'auto' && !fraction && digits.length >= 12
    if (fraction && ms) throw new Error('毫秒时间戳需要整数，带小数的秒数请使用「秒」')
    const magnitude = ms ? BigInt(digits) : BigInt(digits) * 1000n + BigInt((fraction ?? '').padEnd(3, '0'))
    return new Date(Number(sign === '-' ? -magnitude : magnitude))
  }
  const input = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(raw)
  if (!input) throw badTime()
  const [, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', zone = ''] = input
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`)
  // Date will otherwise normalize 2023-02-29 to 2023-03-01.
  if (calendar.getUTCDate() !== Number(day) || Number(hour) >= 24 || Number(minute) >= 60 || Number(second) >= 60) throw badTime()
  const value = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction}${zone.toUpperCase()}`)
  if (!zone && (value.getDate() !== Number(day) || value.getHours() !== Number(hour))) throw badTime()
  return value
}

export function timestamp({ text, options }: TextJob): TextResult {
  const date = parseDate(text.trim(), String(options.unit ?? 'auto'))
  if (!Number.isFinite(date.getTime())) throw badTime()
  const local = date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
  })
  return { text: ['本地时间  ' + local, 'UTC  ' + date.toISOString(), 'Unix 秒  ' + Math.floor(date.getTime() / 1000),
    'Unix 毫秒  ' + date.getTime()].join('\n') }
}

export function url({ text, options }: TextJob): TextResult {
  const action = options.operation === 'encode' ? (options.full ? encodeURI : encodeURIComponent)
    : (options.full ? decodeURI : decodeURIComponent)
  required(text, true)
  try { return { text: bounded(action(text)) } }
  catch (error) {
    if (error instanceof URIError) throw new Error('URL 编码无效，请检查百分号、十六进制和 UTF-8 字符')
    throw error
  }
}

export function unicode({ text, options }: TextJob): TextResult {
  required(text, true)
  if (options.operation === 'encode') {
    if (!text.isWellFormed()) throw new Error('输入含有不完整的 Unicode 字符')
    const point = options.style === 'point'
    if (text.length * (point ? 8 : 6) > 8 * Mi) throw new Error('Unicode 编码结果过长，请分段处理')
    const value = point
      ? text.replace(/./gsu, c => '\\u{' + c.codePointAt(0)!.toString(16) + '}')
      : text.replace(/./gs, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    return { text: value }
  }
  if (!/\\u/i.test(text)) throw new Error('请输入 Unicode 转义序列，例如 \\u4e2d 或 \\u{1f331}')
  const value = text.replace(/\\u(?:([\da-f]{4})|\{([\da-f]{1,6})\})?/gi, (_, unit?: string, code?: string) => {
    const n = Number.parseInt(unit ?? code ?? '', 16)
    if (!Number.isInteger(n) || n > 0x10ffff) throw new Error('Unicode 转义序列无效，请检查位数与码点范围')
    return String.fromCodePoint(n)
  })
  if (!value.isWellFormed()) throw new Error('Unicode 代理对不完整，请检查转义序列')
  return { text: value }
}

export function tidyLines({ text, options, signal }: TextJob): TextResult {
  required(text, true)
  const first = /\r\n?|\n/.exec(text)?.[0] ?? '\n'
  const newline = options.newline === 'lf' ? '\n' : options.newline === 'crlf' ? '\r\n' : first
  const trailing = /[\r\n]$/.test(text)
  const lines: string[] = [], unique = new Set<string>()
  let count = 0
  for (const m of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    if (!m[0]) break
    if (++count > 200_000) throw new Error('一次最多整理 20 万行，请分段处理')
    if (count % 1000 === 0) signal.throwIfAborted()
    const raw = m[0].replace(/[\r\n]+$/, '')
    const value = options.trim ? raw.trim() : raw
    if (options.blank && !value.trim()) continue
    if (options.unique) {
      const key = options.ignoreCase ? value.toLowerCase() : value
      if (unique.has(key)) continue
      unique.add(key)
    }
    lines.push(value)
  }
  if (options.order !== 'keep') {
    const direction = options.order === 'desc' ? -1 : 1
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: options.ignoreCase ? 'accent' : 'variant' })
    lines.sort((a, b) => direction * collator.compare(a, b))
  }
  return {
    text: bounded(lines.join(newline) + (trailing && lines.length ? newline : '')),
    summary: `输入 ${count} 行，保留 ${lines.length} 行`,
  }
}
