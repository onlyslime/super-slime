import type { TextJob } from './portable.js'

/**
 * Append literal replacement strings in blocks. Native callback replacement on a
 * large file can retain all matches at once. Literal strings also preserve "$&".
 */
export function replaceLiteral(input: string, ctx: TextJob, maxLength = 64 * 1024 ** 2) {
  const find = String(ctx.options.find ?? '')
  const replacement = String(ctx.options.replacement ?? '')
  if (!find || find.length > 16_384) throw new Error('请输入 1 到 16384 个字符的查找内容')
  if (!replacement.isWellFormed() || !find.isWellFormed()) throw new Error('查找或替换文本含有不完整的字符')
  const regex = ctx.options.ignoreCase ? new RegExp(find.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu') : null
  let count = 0, position = 0, estimated = input.length
  const chunks: string[] = [], parts: string[] = []
  while (true) {
    const match = regex?.exec(input)
    const at = regex ? match?.index ?? -1 : input.indexOf(find, position)
    if (at < 0) break
    const size = match?.[0].length ?? find.length
    estimated += replacement.length - size
    if (estimated > maxLength) throw new Error('替换后的文件过大，请减少替换内容')
    if (++count > 2_000_000) throw new Error('单份文件替换超过 200 万处，请按段拆分')
    parts.push(input.slice(position, at), replacement)
    position = at + size
    if (count % 2048 === 0) {
      ctx.signal.throwIfAborted()
      chunks.push(parts.join(''))
      parts.length = 0
    }
  }
  if (!count) return { output: input, count }
  parts.push(input.slice(position))
  chunks.push(parts.join(''))
  return { output: chunks.join(''), count }
}
