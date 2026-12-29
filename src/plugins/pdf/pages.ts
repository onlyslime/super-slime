import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { PDFDocument, PDFName, PDFRef, degrees } from 'pdf-lib'
import type { Context, Result } from '../../shared/plugin.js'
import { batch, choice, integer, padded, pageList, pageStatus, pdfError, save, source, stem } from './common.js'

export async function openPdf(file: string) {
  const bytes = await source(file)
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    if (!doc.getPageCount()) throw new Error('Empty PDF')
    return doc
  } catch (error) {
    throw pdfError(file, error)
  }
}

export async function blankPdf() {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.setCreator('super-slime')
  pdf.setProducer('super-slime / pdf-lib')
  return pdf
}

export async function savePdf(ctx: Context, name: string, doc: PDFDocument) {
  ctx.signal.throwIfAborted()
  return save(ctx, name + '.pdf', await doc.save({ useObjectStreams: true, updateFieldAppearances: false }))
}

async function copyPages(src: PDFDocument, numbers: number[]) {
  const dest = await blankPdf()
  const pages = await dest.copyPages(src, numbers.map(n => n - 1))
  for (const page of pages) dest.addPage(page)
  return dest
}

export async function merge(ctx: Context): Promise<Result> {
  if (ctx.files.length < 2) throw new Error('合并至少需要两份 PDF')
  const pdf = await blankPdf()
  let totalBytes = 0
  for (const [i, file] of ctx.files.entries()) {
    ctx.signal.throwIfAborted()
    ctx.progress(i / ctx.files.length, `合并 ${basename(file)}`)
    totalBytes += (await stat(file)).size
    if (totalBytes > 500 * 1024 ** 2) throw new Error('合并输入总量超过 500 MiB，请拆成多组处理')
    const doc = await openPdf(file)
    for (const page of await pdf.copyPages(doc, doc.getPageIndices())) pdf.addPage(page)
  }
  const file = await savePdf(ctx, stem(ctx.files[0]) + '_合并', pdf)
  return { files: [file], summary: `已合并 ${ctx.files.length} 份文档，共 ${pdf.getPageCount()} 页` }
}

export function split(ctx: Context) {
  return batch(ctx, async (file, report) => {
    const pdf = await openPdf(file)
    const count = pdf.getPageCount()
    const mode = choice(ctx.options.mode, ['count', 'ranges'])
    const outputs: string[] = []
    const groups: number[][] = []
    if (mode === 'ranges') {
      const list = String(ctx.options.groups ?? '').trim().split(/[;；\r\n]+/)
      if (list.length > 2000) throw new Error('自定义分组最多支持 2000 组，请分批处理')
      let total = 0
      for (const part of list) {
        const pages = pageList(part, count, true)
        total += pages.length
        if (total > Math.max(20_000, count)) throw new Error('自定义分组内的页面过多，请分批处理')
        groups.push(pages)
      }
    } else {
      const size = integer(ctx.options.size, 1, 1, 99999)
      for (let i = 0; i < count; i += size) {
        groups.push(Array.from({ length: Math.min(count - i, size) }, (_, j) => i + j + 1))
      }
    }
    for (const [i, group] of groups.entries()) {
      report(i / groups.length, `分组 ${i + 1}/${groups.length}`)
      const part = await copyPages(pdf, group)
      const suffix = mode === 'ranges'
        ? `组${padded(i + 1, groups.length)}`
        : `p${padded(group[0], count)}` + (group.length === 1 ? '' : `-${padded(group.at(-1)!, count)}`)
      outputs.push(await savePdf(ctx, `${stem(file)}_${suffix}`, part))
    }
    return outputs
  })
}

export function select(ctx: Context, remove = false) {
  return batch(ctx, async (file, report) => {
    const pdf = await openPdf(file)
    const list = pageList(ctx.options.pages, pdf.getPageCount(), true)
    const excluded = new Set(list)
    const numbers = remove ? pdf.getPageIndices().map(i => i + 1).filter(n => !excluded.has(n)) : list
    if (!numbers.length) throw new Error('不能删除全部页面，请保留至少一页')
    const dest = await copyPages(pdf, numbers)
    report(0.8, `保留 ${numbers.length} 页`)
    return savePdf(ctx, stem(file) + (remove ? '_删页副本' : '_提取重排'), dest)
  })
}

export function rotate(ctx: Context) {
  const angle = Number(choice(ctx.options.angle, ['90', '180', '270']))
  return batch(ctx, async (file, report) => {
    const pdf = await openPdf(file)
    const numbers = Array.from(new Set(pageList(ctx.options.pages, pdf.getPageCount())))
    for (const [i, n] of numbers.entries()) {
      report(i / numbers.length, pageStatus(n, pdf.getPageCount()))
      const page = pdf.getPage(n - 1)
      page.setRotation(degrees(((page.getRotation().angle + angle) % 360 + 360) % 360))
    }
    return savePdf(ctx, stem(file) + '_旋转', pdf)
  })
}

export async function info(ctx: Context): Promise<Result> {
  const rows: string[][] = []
  const date = (fn: () => Date | undefined) => {
    try { return fn()?.toLocaleString('zh-CN') ?? '' } catch { return '日期格式异常' }
  }
  for (const [i, file] of ctx.files.entries()) {
    ctx.signal.throwIfAborted()
    const doc = await openPdf(file)
    const records = {
      页数: String(doc.getPageCount()), 标题: doc.getTitle(), 作者: doc.getAuthor(),
      主题: doc.getSubject(), 关键词: doc.getKeywords(), 创建程序: doc.getCreator(),
      生成器: doc.getProducer(), 创建时间: date(() => doc.getCreationDate()),
      修改时间: date(() => doc.getModificationDate()),
      XMP: doc.catalog.has(PDFName.of('Metadata')) ? '有' : '无',
      大小: `${((await stat(file)).size / 1024).toFixed(1)} KiB`,
    }
    for (const [label, value] of Object.entries(records)) rows.push([basename(file), label, value || '—'])
    ctx.progress((i + 1) / ctx.files.length)
  }
  return { table: { columns: ['文件', '属性', '值'], rows }, summary: `已读取 ${ctx.files.length} 份 PDF` }
}

export function metadata(ctx: Context) {
  const mode = choice(ctx.options.mode, ['edit', 'clear'])
  const keys = ['title', 'author', 'subject', 'keywords'] as const
  const value = (key: string) => String(ctx.options[key] ?? '').trim()
  if (mode === 'edit' && !keys.some(key => value(key))) throw new Error('请至少填写一项属性')
  return batch(ctx, async file => {
    const doc = await openPdf(file)
    if (mode === 'clear') {
      const infoRef = doc.context.trailerInfo.Info
      if (infoRef instanceof PDFRef) doc.context.delete(infoRef)
      delete doc.context.trailerInfo.Info
    } else {
      if (value('title')) doc.setTitle(value('title'))
      if (value('author')) doc.setAuthor(value('author'))
      if (value('subject')) doc.setSubject(value('subject'))
      if (value('keywords')) doc.setKeywords(value('keywords').split(/[,，;；]+/).map(s => s.trim()).filter(Boolean))
    }
    if (mode === 'clear' || ctx.options.removeXmp === true) {
      const key = PDFName.of('Metadata')
      const metadata = doc.catalog.get(key)
      if (metadata instanceof PDFRef) doc.context.delete(metadata)
      doc.catalog.delete(key)
    }
    return savePdf(ctx, stem(file) + '_属性', doc)
  })
}
