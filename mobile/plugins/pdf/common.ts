import { PDFDocument, ParseSpeeds } from 'pdf-lib'
import type { MobileContext, MobileOutput } from '../../plugin.js'
import { check, maxOutputs, maxPages, MiB, stem } from './shared.js'
export * from './shared.js'

export async function openPdf(ctx: MobileContext, file: File) {
  check(ctx)
  const data = await file.arrayBuffer()
  check(ctx)
  let doc: PDFDocument
  let count: number
  try {
    if (!new TextDecoder().decode(new Uint8Array(data, 0, Math.min(data.byteLength, 1024))).includes('%PDF-')) {
      throw new Error('Invalid header')
    }
    doc = await PDFDocument.load(data, { updateMetadata: false, parseSpeed: ParseSpeeds.Medium })
    count = doc.getPageCount()
  } catch (e) {
    check(ctx)
    if (/encrypted|password/i.test(String(e))) throw new Error(`${file.name} 受密码保护，请提供可直接打开的未加密副本`)
    throw new Error(`无法读取 ${file.name}，请检查 PDF 是否完整`)
  }
  check(ctx)
  if (!count || count > maxPages) throw new Error(`${file.name} 页数不适合手机端处理，请提供 1 至 ${maxPages} 页的 PDF`)
  return doc
}

export async function blank() {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.setCreator('super-slime')
  pdf.setProducer('super-slime / pdf-lib')
  return pdf
}

/** Each result is a new immutable Blob. Reserve input names too, including case-insensitive duplicates. */
export class Exports {
  outputs: MobileOutput[] = []
  bytes = 0
  originals = 0
  private readonly names: Set<string>
  private readonly ctx: MobileContext

  constructor(ctx: MobileContext) {
    this.ctx = ctx
    this.names = new Set(ctx.files.map(f => f.name.toLowerCase()))
  }

  async add(doc: PDFDocument, base: string, keepIfSmaller?: File) {
    check(this.ctx)
    if (this.outputs.length >= maxOutputs) throw new Error('一次最多导出 80 份 PDF，请先增加每份页数或拆成多批')
    const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false, objectsPerTick: 75 })
    check(this.ctx)
    const original = keepIfSmaller && keepIfSmaller.size <= bytes.length ? keepIfSmaller : null
    const size = original?.size ?? bytes.length
    if (size > 32 * MiB) throw new Error('单份 PDF 输出超过 32 MiB，请减少页面或降低图片质量')
    if (this.bytes + size > 48 * MiB) throw new Error('手机端本批输出超过 48 MiB，请分批处理')
    if (original) {
      this.originals++
      base = stem(original.name) + '_原样副本'
    }
    const type = 'application/pdf'
    const blob = original ? original.slice(0, size, type) :
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type })
    let name = base + '.pdf'
    for (let index = 2; this.names.has(name.toLowerCase()); index++) name = base + ' (' + index + ').pdf'
    this.names.add(name.toLowerCase())
    this.bytes += size
    this.outputs.push({ name, blob })
  }
}
