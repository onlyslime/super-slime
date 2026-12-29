import { checkPartSizes, joinedSummary, joinOrder, partName } from '../../src/shared/file-parts.js'
import { checkbox, number, select, textField } from '../../src/shared/fields.js'
import { clipboardModes, clipboardText } from '../../src/shared/clipboard.js'
import type { MobileContext, MobileOutput, MobileTool } from '../plugin.js'
import { batch, MiB, turn, unique } from './files/shared.js'
import { unzip, zip } from './files/archive.js'
import { grep, large } from './files/search.js'

const digestHint = '使用本机 SHA-256。每份最多 32 MB，每批最多 64 份，合计 128 MB。'
async function digest(ctx: MobileContext) {
  if (!globalThis.crypto?.subtle) throw new Error('系统 WebView 缺少文件摘要支持，请更新或使用安全上下文')
  const rows: [string, number, string][] = []
  for (const file of ctx.files) {
    ctx.progress(rows.length / ctx.files.length, '校验 · ' + file.name)
    const raw = await file.arrayBuffer()
    ctx.signal.throwIfAborted()
    const hash = await crypto.subtle.digest('SHA-256', raw)
    ctx.signal.throwIfAborted()
    rows.push([file.name, file.size, Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')])
    ctx.progress(rows.length / ctx.files.length)
  }
  return rows
}
const hash = batch({
  id: 'file.hash', name: '文件完整性校验', description: '计算并核对 SHA-256 文件摘要', icon: 'Fingerprint',
  output: 'table', keywords: ['hash', 'checksum', '校验'], hint: digestHint,
  fields: [{ ...textField('hash', '期望的 SHA-256', '', false), placeholder: '可选，粘贴 64 位十六进制摘要' }],
  async run(ctx) {
    const expected = String(ctx.options.hash).trim().toLowerCase()
    if (expected && !/^[0-9a-f]{64}$/.test(expected)) throw new Error('请检查期望摘要的长度和格式')
    const data = await digest(ctx)
    const columns = ['文件名', '字节', 'SHA-256', ...(expected ? ['匹配'] : [])]
    const rows = data.map(row => expected ? [...row, expected === row[2] ? '相同' : '不同'] : row)
    return {
      table: { columns, rows },
      summary: expected ? data.filter(r => r[2] === expected).length + ' 项匹配' : data.length + ' 项已计算',
    }
  },
}, 128, 32)

const duplicates = batch({
  id: 'file.duplicates', name: '重复文件查找', description: '按内容查找所选文件中的重复项', icon: 'CopyCheck',
  minFiles: 2, output: 'table', hint: digestHint + '只列出相同体积和摘要的文件，不删除原件。',
  async run(ctx) {
    const data = await digest(ctx)
    const groups = new Map<string, typeof data>()
    for (const row of data) {
      const key = row[1] + '_' + row[2]
      const group = groups.get(key) ?? []
      group.push(row)
      groups.set(key, group)
    }
    const repeated = Array.from(groups.values()).filter(g => g.length > 1)
    const rows = repeated.flatMap((g, i) => g.map(([name, bytes]) => [i + 1, name, bytes]))
    return {
      table: { columns: ['组号', '文件名', '字节'], rows },
      summary: repeated.length ? '发现 ' + repeated.length + ' 组重复文件，未改动原件' : '没有发现重复内容',
    }
  },
}, 128, 32)

const split = batch({
  id: 'file.split', name: '文件分割', description: '按固定大小生成有序分片', icon: 'Scissors', maxFiles: 1,
  fields: [number('size', '分片大小（MB）', 8, 1, 30)],
  hint: '单份输入最多 256 MB，最多生成 64 个非空分片。总量超过 32 MB 的分片请用桌面版合并。',
  run(ctx) {
    const size = Number(ctx.options.size) * MiB, f = ctx.files[0]
    const count = Math.ceil(f.size / size)
    if (!f.size || count > 64) throw new Error('请调整分片大小，最多生成 64 份非空文件')
    const outputs: MobileOutput[] = []
    const distinct = unique(ctx.files)
    for (let at = 0; at < f.size; at += size) {
      const name = distinct(partName(f.name,outputs.length+1,count))
      outputs.push({ name, blob: f.slice(at, at + size) })
      ctx.progress((at + outputs.at(-1)!.blob.size) / f.size)
    }
    return { outputs, summary: '共 ' + outputs.length + ' 份，请保留分片文件名以便自动还原' }
  },
}, 256)

const merge = batch({
  id: 'file.merge', name: '文件合并', description: '按编号还原分片，或按顺序拼接字节', icon: 'Combine', minFiles: 1,
  hint: '请选择完整分片或两份以上普通文件，合计最多 32 MB。多个 PDF 请使用 PDF 合并。',
  fields: [
    { ...textField('name', '输出文件名', '', false), placeholder: '默认取首个分片的文件名' },
    checkbox('sort', '自动排序并检查分片编号与总数', true),
  ],
  run(ctx) {
    const {items:files,format,source} = joinOrder(ctx.files,f=>f.name,!!ctx.options.sort)
    if(format==='counted')checkPartSizes(files.map(f=>f.size))
    const name = unique(files)(String(ctx.options.name).trim() || '合并_' + source)
    return { outputs: [{ name, blob: new Blob(files) }], summary: joinedSummary(format,files.length) }
  },
}, 32)

const rename = batch({
  id: 'file.rename', name: '批量重命名', description: '按序号为副本提供新文件名', icon: 'FilePenLine',
  fields: [textField('prefix', '名称前缀', '文件_'), number('start', '起始编号', 1, 0, 9999999), checkbox('keep', '保留原文件名')],
  hint: '按选择顺序编号，保留原扩展名。合计最多 32 MB，仅在另存副本时应用名称。',
  run(ctx) {
    const distinct = unique(ctx.files)
    const prefix = String(ctx.options.prefix).trim()
    if (new TextEncoder().encode(prefix).length > 120) throw new Error('名称前缀过长，请控制在 120 个 UTF-8 字节以内')
    const outputs = ctx.files.map((file, i) => {
      const number = String(Number(ctx.options.start) + i).padStart(3, '0')
      const rest = ctx.options.keep ? '_' + file.name : file.name.match(/\.[^.]+$/)?.[0] ?? ''
      return { blob: file, name: distinct(prefix + number + rest) }
    })
    return { outputs, summary: '仅另存时使用新名称' }
  },
}, 32)

const clipboard: MobileTool = {
  id: 'system.clipboard', name: '剪贴板工具', description: '整理纯文本、PDF 断行和空白', category: 'system',
  icon: 'Clipboard', input: 'text', output: 'text',
  fields: [select('mode', '整理方式', clipboardModes)], sample: '你好，\n世界。\n\nThis is\na paragraph.',
  async run(ctx) {
    ctx.progress(0, '整理文字')
    await turn(ctx.signal)
    const mode = String(ctx.options.mode ?? 'plain')
    if (['quote', 'clean', 'join'].includes(mode)) {
      let breaks = 0
      for (const _ of ctx.text.matchAll(/\r\n?|\n/g)) {
        if (++breaks >= 100_000) throw new Error('单次整理最多 10 万行，请分批粘贴')
      }
    }
    const text = clipboardText(ctx.text, mode)
    ctx.signal.throwIfAborted()
    ctx.progress(1, '已完成')
    ctx.signal.throwIfAborted()
    return { text }
  },
}

const tools: MobileTool[] = [hash, duplicates, zip, unzip, split, merge, rename, grep, large, clipboard]
export default tools
