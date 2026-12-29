import { checkbox, select, textField } from '../../../src/shared/fields.js'
import { encodings, plain, sources } from '../../../src/plugins/desk/text-documents.js'
import { replaceLiteral } from '../../../src/plugins/desk/replace.js'
import type { MobileContext, MobileOutput, MobileTool } from '../../plugin.js'
import { limit } from './native.js'

const signatures = {
  utf8: new Uint8Array([0xef, 0xbb, 0xbf]),
  utf16le: new Uint8Array([0xff, 0xfe]),
  utf16be: new Uint8Array([0xfe, 0xff]),
}
type Utf = keyof typeof signatures
const isUtf = (name: string): name is Utf => Object.hasOwn(signatures, name)
const targets = encodings.filter(([key]) => key === 'utf8bom' || isUtf(key))
const labels: Record<string, string> = {
  utf8:'utf-8', utf16le:'utf-16le', utf16be:'utf-16be', windows1252:'windows-1252',
}
const codec = (name: string) => name === 'utf8bom' ? 'utf8' : name
const tooLarge = () => new Error('导出文件总量超过 2 MB，请拆分文件或减少替换内容')
const maxFiles = 50

function decode(raw: Uint8Array, source: string, name: string) {
  const bom = (Object.keys(signatures) as Utf[]).find(key => signatures[key].every((byte,i) => raw[i] === byte))
  if (bom && source !== 'auto' && codec(source) !== bom) {
    throw new Error(name + ' 的 BOM 表明原始编码是 ' + labels[bom].toUpperCase() + '，请检查选择')
  }
  const bytes = bom ? raw.subarray(signatures[bom].length) : raw
  const invalid = () => new Error(name + ' 无法按所选编码读取，请检查编码或更换文本文件')
  function read(encoding: string) {
    return new TextDecoder(labels[encoding] ?? encoding, { fatal:true, ignoreBOM:true }).decode(bytes)
  }
  let encoding = source === 'auto' ? bom ?? 'utf8' : codec(source)
  let input: string
  try { input = read(encoding) }
  catch {
    if (source !== 'auto' || bom) throw invalid()
    encoding = 'gb18030'
    try { input = read(encoding) }
    catch { throw invalid() }
  }
  if (!input.isWellFormed() || input.includes('\0')) throw invalid()
  return { input, encoding, hasBom: !!bom }
}

function encode(value: string, encoding: Utf, bom: boolean, remaining: number) {
  const prefix = bom ? signatures[encoding] : new Uint8Array()
  if (prefix.length + value.length * (encoding === 'utf8' ? 1 : 2) > remaining) throw tooLarge()
  if (encoding === 'utf8') {
    const bytes = new TextEncoder().encode(value)
    if (prefix.length + bytes.length > remaining) throw tooLarge()
    return new Blob([prefix, bytes], { type:'application/octet-stream' })
  }
  const view = new DataView(new ArrayBuffer(value.length * 2))
  for (let i = 0; i < value.length; i++) view.setUint16(i * 2, value.charCodeAt(i), encoding === 'utf16le')
  return new Blob([prefix, view], { type:'application/octet-stream' })
}

function outputName(file: File, suffix: string, used: Set<string>) {
  const leaf = (file.name.split(/[/\\]/).pop() ?? '').replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, '_')
  const at = leaf.lastIndexOf('.')
  const ext = at > 0 ? leaf.slice(at) : '.txt'
  const base = Array.from((at > 0 ? leaf.slice(0, at) : leaf).trim()).slice(0,50).join('') || '文本'
  for (let i=1; ; i++) {
    const name = base + '_' + suffix + (i > 1 ? ' (' + i + ')' : '') + ext
    if (used.has(name.toLowerCase())) continue
    used.add(name.toLowerCase())
    return name
  }
}

async function batch(ctx: MobileContext, replace: boolean) {
  const { files, options, signal, progress } = ctx
  if (!files.length || files.length > maxFiles) throw new Error('请选择 1 到 ' + maxFiles + ' 份文本文件')
  if (files.reduce((n,f) => n + f.size, 0) > limit) throw new Error('输入文件总量不能超过 2 MB，请减少文件数量或先拆分')
  const source = String(options.from), target = String(options.to)
  const outputs: MobileOutput[] = []
  const used = new Set(files.map(f => f.name.toLowerCase()))
  let matches = 0, remaining = limit
  for (const [i,file] of files.entries()) {
    signal.throwIfAborted()
    if (!plain.includes(file.name.split('.').pop()!.toLowerCase()) || !file.name.includes('.')) {
      throw new Error(file.name + ' 不是支持的文本文件，请选择 TXT、CSV、Markdown 等纯文本')
    }
    progress(i / files.length, '读取 ' + file.name)
    const raw = new Uint8Array(await file.arrayBuffer())
    signal.throwIfAborted()
    const { input, encoding, hasBom } = decode(raw, source, file.name)
    progress((i + 0.35) / files.length, (replace ? '替换 ' : '转换 ') + file.name)
    signal.throwIfAborted()
    const { output, count } = replace ? replaceLiteral(input, ctx, limit) : { output: input, count: 0 }
    const keep = replace && target === 'keep'
    const to = keep ? encoding : codec(target)
    let blob: Blob
    if (keep && !count) {
      blob = file.slice(0, file.size, 'application/octet-stream')
    } else {
      if (!isUtf(to)) throw new Error(file.name + ' 是传统编码，手机版仅可写入 UTF-8 或 UTF-16。请更换输出编码')
      const bom = keep ? hasBom : target === 'utf8bom' || target.startsWith('utf16')
      blob = encode(output, to, bom, remaining)
    }
    remaining -= blob.size
    if (remaining < 0) throw tooLarge()
    const name = outputName(file, replace ? '替换' : target, used)
    outputs.push({ name, blob })
    matches += count
    progress((i + 1) / files.length, '已处理 ' + file.name)
  }
  return { outputs, summary: '已生成 ' + outputs.length + ' 份副本' + (replace ? '，替换 ' + matches + ' 处' : '') }
}

export const fileTools: MobileTool[] = [
  {
    id:'document.encoding', name:'文本编码转换', category:'document', input:'files', output:'files', icon:'FileType2',
    description:'把 GBK、Big5 等文本转为 UTF-8 或 UTF-16', keywords:['gbk','utf8','ansi','encoding','转码'],
    fields:[select('from','原始编码',sources), select('to','目标编码',targets)], extensions:plain, maxFiles,
    hint:'自动模式按 BOM、UTF-8、GB18030 的顺序识别。其他编码请手选。每批最多 50 份，输入和输出各限 2 MB。',
    run:ctx => batch(ctx,false),
  },
  {
    id:'document.replace', name:'批量查找替换', category:'document', input:'files', output:'files', icon:'ReplaceAll',
    description:'替换多份文本中的具体内容，导出新文件', keywords:['replace','批量替换','find'],
    fields:[textField('find','查找内容'),textField('replacement','替换为','',false),checkbox('ignoreCase','忽略大小写'),
      select('from','原始编码',sources),select('to','输出编码',[['keep','保留 UTF 原编码和 BOM'],...targets])],
    extensions:plain, maxFiles,
    hint:'按字面匹配，替换为留空可删除内容。GBK、Big5 等请选 UTF-8 或 UTF-16 输出。每批最多 50 份，输入和输出各限 2 MB。',
    run:ctx => batch(ctx,true),
  },
]
