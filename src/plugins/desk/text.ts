import type { TextJob, TextResult } from './portable.js'
import { required } from './formats.js'
import { base64Input, regexSettings, regexTable, utf8 } from './text-core.js'

const Mi = 1024 ** 2

export function regexTest(ctx: TextJob): TextResult {
  const { text, signal } = ctx
  const { flags, pattern, global } = regexSettings(ctx)
  let expression: RegExp
  try { expression = new RegExp(pattern, global ? flags : flags + 'g') }
  catch { throw new Error('正则表达式无效，请检查括号、转义和修饰符') }
  const rows: (string | number)[][] = []
  let characters = 0, truncated = false
  for (const match of text.matchAll(expression)) {
    signal.throwIfAborted()
    if (rows.length === 2000) { truncated = true; break }
    for (const value of match) characters += (value?.length ?? 0) + 3
    if (characters > 4 * Mi) throw new Error('匹配结果超过 4,194,304 个字符，请减少匹配范围或捕获组')
    rows.push([rows.length + 1, match.index, match[0], match.slice(1).join(' · ')])
    if (!global) break
  }
  return regexTable(rows, truncated)
}

export function base64({ text, options }: TextJob): TextResult {
  const format = options.url ? 'base64url' : 'base64'
  if (options.operation === 'encode') {
    required(text, true)
    if (!text.isWellFormed()) throw new Error('输入含有不完整的 Unicode 字符')
    if (Buffer.byteLength(text) > 6 * Mi) throw new Error('UTF-8 文本超过 6 MiB，请分段编码')
    return { text: Buffer.from(text).toString(format) }
  }
  const raw = base64Input(text, !!options.url)
  const bytes = Buffer.from(raw, format)
  if (raw.replace(/=+$/, '') !== bytes.toString(format).replace(/=+$/, '')) throw new Error('Base64 编码或填充位无效')
  return utf8(bytes)
}
