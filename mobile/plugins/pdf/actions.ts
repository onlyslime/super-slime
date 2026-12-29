import { degrees, PDFName, PDFRawStream, PDFRef } from 'pdf-lib'
import type { PDFDocument } from 'pdf-lib'
import type { MobileContext, MobileResult } from '../../plugin.js'
import { blank, check, choice, Exports, integer, maxOutputs, maxPages, openPdf, pages, pause, stem, validateInput, type Report } from './common.js'
import { fromImages } from './images.js'
import { mark } from './marks.js'

async function copy(source: PDFDocument, order: number[]) {
  const dest = await blank()
  for (const page of await dest.copyPages(source, order.map(n => n - 1))) dest.addPage(page)
  return dest
}

async function merge(ctx: MobileContext, out: Exports) {
  const result = await blank()
  for (const [i, file] of ctx.files.entries()) {
    ctx.progress(i / ctx.files.length * 0.9, `正在合并 ${i + 1}/${ctx.files.length} · ${file.name}`)
    const doc = await openPdf(ctx, file)
    if (result.getPageCount() + doc.getPageCount() > maxPages) throw new Error('手机端一次最多合并 400 页，请分组处理')
    for (const page of await result.copyPages(doc, doc.getPageIndices())) result.addPage(page)
    await pause(ctx)
  }
  ctx.progress(0.92, '正在保存合并文档')
  await out.add(result, stem(ctx.files[0].name) + '_合并')
  return `已合并 ${ctx.files.length} 份文档，共 ${result.getPageCount()} 页`
}

async function split(ctx: MobileContext, doc: PDFDocument, base: string, out: Exports, report: Report) {
  const count = doc.getPageCount()
  const grouped = choice(ctx.options.mode, ['count', 'ranges']) === 'ranges'
  const groups: number[][] = []
  if (grouped) {
    const text = String(ctx.options.groups ?? '').trim()
    if (text.length > 4096) throw new Error('分组页码过长，请拆分处理')
    let total = 0
    for (const line of text.split(/[;；\r\n]+/)) {
      const order = pages(line, count, true)
      total += order.length
      if (total > maxPages) throw new Error('自定义分组共计超过 400 页，请拆分处理')
      groups.push(order)
    }
  } else {
    const size = integer(ctx.options.size, 1, 1, maxPages)
    for (let i = 0; i < count; i += size) groups.push(Array.from({ length: Math.min(size, count - i) }, (_, j) => i + j + 1))
  }
  if (groups.length + out.outputs.length > maxOutputs) throw new Error('一次最多拆分出 80 份 PDF，请增加每份页数')
  const pad = (n: number) => String(n).padStart(Math.max(2, String(grouped ? groups.length : count).length), '0')
  for (const [i, group] of groups.entries()) {
    report(i / groups.length, `分组 ${i + 1}/${groups.length}`)
    await pause(ctx)
    const suffix = grouped ? '组' + pad(i + 1) : 'p' + pad(group[0]) + (group.length > 1 ? '-' + pad(group.at(-1)!) : '')
    await out.add(await copy(doc, group), base + '_' + suffix)
  }
}

function properties(doc: PDFDocument, file: File) {
  function read(get: () => string | undefined) {
    try { return get()?.slice(0, 1024) || '—' } catch { return '属性格式异常' }
  }
  const fields: Record<string, string> = {
    页数: String(doc.getPageCount()), 大小: (file.size / 1024).toFixed(1) + ' KiB',
    标题: read(() => doc.getTitle()), 作者: read(() => doc.getAuthor()),
    主题: read(() => doc.getSubject()), 关键词: read(() => doc.getKeywords()),
    创建程序: read(() => doc.getCreator()), 生成器: read(() => doc.getProducer()),
    创建时间: read(() => doc.getCreationDate()?.toLocaleString('zh-CN')),
    修改时间: read(() => doc.getModificationDate()?.toLocaleString('zh-CN')),
    XMP: doc.catalog.has(PDFName.of('Metadata')) ? '有' : '无',
  }
  return Object.entries(fields).map(([key, value]) => [file.name, key, value])
}

function edit(ctx: MobileContext, doc: PDFDocument) {
  const clear = choice(ctx.options.mode, ['edit', 'clear']) === 'clear'
  if (clear) {
    const ref = doc.context.trailerInfo.Info
    if (ref instanceof PDFRef) doc.context.delete(ref)
    delete doc.context.trailerInfo.Info
  } else {
    const [title, author, subject, keywords] = ['title', 'author', 'subject', 'keywords'].map(key => {
      const value = String(ctx.options[key] ?? '').trim()
      if (value.length > 1024) throw new Error('每项文档属性最多 1024 个字符')
      return value
    })
    if (!title && !author && !subject && !keywords && !ctx.options.removeXmp) throw new Error('请至少填写一项属性')
    if (title) doc.setTitle(title)
    if (author) doc.setAuthor(author)
    if (subject) doc.setSubject(subject)
    if (keywords) doc.setKeywords(keywords.split(/[,，、;；]/).map(s => s.trim()).filter(Boolean))
  }
  if (clear || ctx.options.removeXmp === true) {
    const key = PDFName.of('Metadata'), meta = doc.catalog.get(key)
    if (meta instanceof PDFRef) doc.context.delete(meta)
    doc.catalog.delete(key)
  }
}

async function compress(ctx: MobileContext, doc: PDFDocument, report: Report) {
  const objects = doc.context.enumerateIndirectObjects()
  const filter = PDFName.of('Filter')
  for (const [i, [key, stream]] of objects.entries()) {
    if (i % 160 === 0) {
      report(i / objects.length, '优化内部数据流')
      await pause(ctx)
    }
    if (!(stream instanceof PDFRawStream)) continue
    const dict = stream.dict
    if (dict.has(filter) || dict.has(PDFName.of('DecodeParms')) || dict.has(PDFName.of('F')) ||
        dict.get(PDFName.of('Type')) === PDFName.of('Metadata')) continue
    const data = stream.getContents()
    if (data.length < 256) continue
    const deflated = doc.context.flateStream(data).getContents()
    if (deflated.length + 32 >= data.length) continue
    const next = dict.clone()
    next.set(filter, PDFName.of('FlateDecode'))
    doc.context.assign(key, PDFRawStream.of(next, deflated))
  }
}

async function processFile(id: string, ctx: MobileContext, doc: PDFDocument, file: File, out: Exports, report: Report) {
  const base = stem(file.name)
  const count = doc.getPageCount()
  switch (id) {
    case 'pdf.split': return split(ctx, doc, base, out, report)
    case 'pdf.extract':
    case 'pdf.delete': {
      const remove = id === 'pdf.delete'
      const list = pages(ctx.options.pages, count, true)
      const excluded = new Set(list)
      const order = remove ? doc.getPageIndices().map(i => i + 1).filter(n => !excluded.has(n)) : list
      if (!order.length) throw new Error('不能删除所有页面，请至少保留一页')
      report(0.4, '整理页面')
      return out.add(await copy(doc, order), base + (remove ? '_删页副本' : '_提取重排'))
    }
    case 'pdf.rotate': {
      const angle = Number(choice(ctx.options.angle, ['90', '180', '270']))
      for (const n of new Set(pages(ctx.options.pages, count))) {
        check(ctx)
        const page = doc.getPage(n - 1)
        page.setRotation(degrees(((page.getRotation().angle + angle) % 360 + 360) % 360))
      }
      report(0.8, '保存旋转结果')
      return out.add(doc, base + '_旋转')
    }
    case 'pdf.metadata':
      edit(ctx, doc)
      report(0.8, '保存属性')
      return out.add(doc, base + '_属性')
    case 'pdf.number':
    case 'pdf.watermark':
      await mark(ctx, doc, id === 'pdf.watermark', report)
      return out.add(doc, base + (id === 'pdf.watermark' ? '_水印' : '_页码'))
    case 'pdf.compress':
      await compress(ctx, doc, report)
      return out.add(doc, base + '_压缩', ctx.options.onlySmaller === false ? undefined : file)
    default: throw new Error('不支持的 PDF 工具')
  }
}

export async function execute(id: string, ctx: MobileContext): Promise<MobileResult> {
  validateInput(ctx, id)
  const out = new Exports(ctx)
  const rows: string[][] = []
  let summary = ''
  if (id === 'pdf.merge') summary = await merge(ctx, out)
  else if (id === 'pdf.fromImages') summary = await fromImages(ctx, out)
  else {
    for (const [i, file] of ctx.files.entries()) {
      const report: Report = (f, message) => {
        ctx.progress((i + f) / ctx.files.length, `${i + 1}/${ctx.files.length} · ${file.name} · ${message}`)
        check(ctx)
      }
      report(0, '读取文档')
      await pause(ctx)
      const pdf = await openPdf(ctx, file)
      if (id === 'pdf.info') rows.push(...properties(pdf, file))
      else await processFile(id, ctx, pdf, file, out, (p, msg) => report(0.15 + 0.75 * p, msg))
    }
    if (id === 'pdf.compress') {
      const before = ctx.files.reduce((sum, file) => sum + file.size, 0)
      const change = ((before - out.bytes) * 100 / before)
      summary = (change >= 0 ? '总体节省 ' : '总体增大 ') + Math.abs(change).toFixed(1) + '%'
      if (out.originals) summary += `，其中 ${out.originals} 份输出原样副本`
    }
  }
  ctx.progress(1, '已完成')
  check(ctx)
  if (id === 'pdf.info') return { table: { columns: ['文件','属性','值'], rows }, summary: `已读取 ${ctx.files.length} 份 PDF` }
  return { outputs: out.outputs, summary: summary || `已处理 ${ctx.files.length} 份，生成 ${out.outputs.length} 份 PDF` }
}
