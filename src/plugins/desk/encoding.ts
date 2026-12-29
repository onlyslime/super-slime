import { readFile, stat, writeFile } from 'node:fs/promises'
import { parse } from 'node:path'
import type { Context } from '../../shared/plugin.js'
import { replaceLiteral } from './replace.js'

const Mi = 1024 ** 2
const encodings = {
  utf8: Buffer.from('efbbbf', 'hex'),
  utf16le: Buffer.from('fffe', 'hex'),
  utf16be: Buffer.from('feff', 'hex'),
}
type Utf = keyof typeof encodings
type Iconv = typeof import('iconv-lite')
const isUtf = (name: string): name is Utf => Object.hasOwn(encodings, name)
const codec = (value: string) => value === 'utf8bom' ? 'utf8' : value
const utfName = { utf8: 'utf-8', utf16le: 'utf-16le', utf16be: 'utf-16be' }

function decode(iconv: Iconv, raw: Buffer, from: string, name: string) {
  const signature = (Object.keys(encodings) as Utf[]).find(k => raw.subarray(0, encodings[k].length).equals(encodings[k]))
  if (signature && from !== 'auto' && signature !== codec(from)) {
    throw new Error(`${name} 的 BOM 表明原始编码是 ${utfName[signature].toUpperCase()}，请选择正确编码`)
  }
  const bytes = signature ? raw.subarray(encodings[signature].length) : raw
  let encoding = from === 'auto' ? signature ?? 'utf8' : codec(from)
  let input: string | undefined
  const invalid = () => new Error(`${name} 无法按所选编码无损读取，请检查原始编码`)
  if (isUtf(encoding)) {
    try {
      // Strip the actual signature exactly once. A second U+FEFF is content.
      input = new TextDecoder(utfName[encoding], { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      if (from !== 'auto' || signature) throw invalid()
      encoding = 'gb18030'
    }
  }
  if (input === undefined) {
    input = iconv.decode(bytes, encoding, { stripBOM: false })
    if (input.includes('\uFFFD') && !iconv.encode(input, encoding).equals(bytes)) throw invalid()
  }
  if (!input.isWellFormed() || input.includes('\0')) throw invalid()
  return { encoding, input, hasBom: !!signature }
}

function encode(iconv: Iconv, text: string, encoding: string, bom: boolean, name: string) {
  if (isUtf(encoding)) {
    const length = (encoding === 'utf8' ? Buffer.byteLength(text) : 2 * text.length) + (bom ? encodings[encoding].length : 0)
    if (length > 64 * Mi) throw new Error(`${name} 的输出超过 64 MiB，请先拆分文件`)
  }
  const bytes = iconv.encode(text, encoding, { addBOM: bom })
  if (bytes.length > 64 * Mi) throw new Error(`${name} 的输出超过 64 MiB，请先拆分文件`)
  const n = bom && isUtf(encoding) ? encodings[encoding].length : 0
  if (iconv.decode(bytes.subarray(n), encoding, { stripBOM: false }) !== text) {
    throw new Error(`${name} 的目标编码无法表示所有字符，请使用 UTF-8`)
  }
  return bytes
}

export async function batch(ctx: Context, replace = false) {
  const { default: iconv } = await import('iconv-lite')
  const from = String(ctx.options.from), target = String(ctx.options.to)
  const files: string[] = []
  let matches = 0
  for (const [i, path] of ctx.files.entries()) {
    const { name, ext, base } = parse(path)
    const progress = (fraction: number, action: string) => ctx.progress(
      (i + fraction) / ctx.files.length, `${i + 1}/${ctx.files.length} · ${action} ${base}`)
    progress(0, '读取')
    if ((await stat(path)).size > 48 * Mi) throw new Error(`${base} 超过单个文本文件 48 MiB 的上限`)
    const raw = await readFile(path, { signal: ctx.signal })
    const { encoding, input, hasBom } = decode(iconv, raw, from, base)
    if (from === 'auto') ctx.log(`${base} · 按 ${encoding.toUpperCase()} 读取`)
    progress(0.35, replace ? '查找' : '转换')
    const { output, count } = replace ? replaceLiteral(input, ctx) : { output: input, count: 0 }
    matches += count
    const bom = replace ? hasBom : target === 'utf8bom' || target.startsWith('utf16')
    const bytes = replace && !count ? raw : encode(iconv, output, replace ? encoding : codec(target), bom, base)
    progress(0.8, '保存')
    const dest = ctx.output(name + (replace ? '_替换' : '_' + target) + ext)
    await writeFile(dest, bytes, { flag: 'wx', signal: ctx.signal })
    files.push(dest)
    progress(1, '完成')
  }
  return { files, summary: '已导出 ' + files.length + ' 份副本' + (replace ? '，替换 ' + matches + ' 处' : '') }
}
