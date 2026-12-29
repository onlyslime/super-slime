import type { PDFPageProxy } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api.js'
import type { MobileContext, MobileResult } from '../../plugin.js'
import { encode, release } from './canvas.js'
import { withReader, type Session } from './engine.js'
import { drawPage, Results } from './page.js'
import { check, choice, integer, maxOutputs, maxPages, MiB, pages, pause, stem, validateInput } from './shared.js'

type Budget = { characters: number; items: number; bytes: number }
function textLimit(): never {
  throw new Error('文字内容过多，请缩小页码范围或改用桌面版')
}

async function readText(page: PDFPageProxy, session: Session, budget: Budget) {
  const reader = page.streamTextContent().getReader() as ReadableStreamDefaultReader<TextContent>
  const parts: string[] = []
  try {
    while (true) {
      const { value, done } = await session.wait(reader.read())
      if (done) break
      for (const item of value.items) {
        if (!('str' in item)) continue
        const line = item.str + (item.hasEOL ? '\n' : '')
        if (--budget.items < 0 || (budget.characters -= line.length) < 0) textLimit()
        parts.push(line)
      }
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  // Preserve spaces so that callers can opt in to whitespace-sensitive comparison.
  const raw = parts.join('')
  let start = 0, end = raw.length
  while (start < end && raw[start] === '\n') start++
  while (end > start && raw[end - 1] === '\n') end--
  const content = raw.slice(start, end)
  if ((budget.bytes -= new Blob([content]).size) < 0) textLimit()
  return content
}

async function compare(ctx: MobileContext, [before, after]: string[]): Promise<MobileResult> {
  const { diffLines } = await import('diff')
  ctx.progress(0.95, '比较两份文字内容')
  await pause(ctx)
  const changes = diffLines(before, after, {
    ignoreWhitespace: ctx.options.ignoreWhitespace !== false, timeout: 1500, maxEditLength: 2500,
  })
  if (!changes) throw new Error('两份文档差异较多，请缩小页码范围再对比')
  let added = 0, removed = 0
  for (const part of changes) {
    if (part.added) added += part.count
    else if (part.removed) removed += part.count
  }
  return {
    summary: added + removed ? `增加 ${added} 行，删除 ${removed} 行` : '可提取的文字一致',
    diff: changes.map(part => ({ kind: part.added ? 'add' : part.removed ? 'remove' : 'same', value: part.value })),
  }
}

async function render(page: PDFPageProxy, session: Session, ctx: MobileContext, format: string) {
  const dpi = integer(ctx.options.dpi, 120, 36, 240)
  const quality = format === 'png' ? 1 : integer(ctx.options.quality, 90, 20, 100) / 100
  const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png'
  const viewport = page.getViewport({ scale: dpi / 72 })
  const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height)
  if (!(width > 0 && height > 0) || Math.max(width, height) > 8192 || width * height > 8_000_000) {
    throw new Error('页面图片超过 800 万像素或单边 8192 像素，请降低 DPI 或使用桌面版')
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    await drawPage(page, session, ctx, canvas, viewport)
    return await session.wait(encode(canvas, mime, quality))
  } finally { release(canvas) }
}

export async function execute(id: string, ctx: MobileContext): Promise<MobileResult> {
  validateInput(ctx, id)
  const images = id === 'pdf.toImages', comparing = id === 'pdf.compare'
  if ((comparing || id === 'pdf.visual') && ctx.files.length !== 2) throw new Error('对比需要选择原版和新版两份 PDF')
  const format = images ? choice(ctx.options.format, ['png', 'jpg', 'webp']) : ''
  const results = new Results()
  const texts: string[] = []
  const budget = { characters: 2_000_000, bytes: 2 * MiB, items: 250_000 }
  let processed = 0, preview: string | undefined
  ctx.progress(0, '准备 PDF 阅读组件')
  try {
    if (id === 'pdf.visual' || id === 'pdf.images') {
      const visual = id === 'pdf.visual'
      const operation = visual ? (await import('./visual.js')).comparePages : (await import('./embedded.js')).extractImages
      const result = await withReader(ctx, session => operation(ctx, session), visual ? 'visual' : 'images')
      check(ctx)
      ctx.progress(1, '已完成')
      return result
    }
    await withReader(ctx, async session => {
      for (const [index, file] of ctx.files.entries()) {
        await session.read(file, async pdf => {
          const selected = pages(ctx.options.pages, pdf.numPages)
          processed += selected.length
          if (images && processed > maxOutputs) throw new Error('每批最多导出 80 张图片，请缩小页码范围')
          if (processed > maxPages) throw new Error('一批任务最多读取 400 页，请分批处理')
          const parts: string[] = []
          let hasText = false
          for (const [offset, n] of selected.entries()) {
            const fraction = (index + (offset + 0.1) / selected.length) / ctx.files.length
            ctx.progress(fraction * 0.93, `${file.name} · 第 ${n} 页 (${offset + 1}/${selected.length})`)
            await pause(ctx)
            const page = await session.wait(pdf.getPage(n))
            try {
              if (images) {
                const blob = await render(page, session, ctx, format)
                results.add(`${stem(file.name)}_第${String(n).padStart(3, '0')}页`, format, blob)
              } else {
                const content = await readText(page, session, budget)
                if (content.trim()) hasText = true
                parts.push(comparing ? `── 第 ${n} 页 ──\n${content}\n` : content)
              }
            } finally { page.cleanup() }
          }
          if (images) return
          if (!hasText) throw new Error(`${file.name} 的所选页面没有可提取的文字层，请尝试桌面版 OCR`)
          if (comparing) {
            const text = parts.join('\n')
            if (text.length > 400_000) textLimit()
            texts.push(text)
          } else {
            const text = parts.join(ctx.options.pageBreak === true ? '\n\f\n' : '\n\n') + '\n'
            if (text.length <= 40_000 && ctx.files.length === 1) preview = text
            results.add(stem(file.name) + '_文字', 'txt', new Blob([text], { type: 'text/plain;charset=utf-8' }))
          }
        })
      }
    })
    const result = comparing ? await compare(ctx, texts) : {
      outputs: results.outputs, text: preview,
      summary: images ? `已导出 ${processed} 张图片` : `已提取 ${processed} 页文字，生成 ${results.outputs.length} 份文本`,
    }
    check(ctx)
    ctx.progress(1, '已完成')
    return result
  } catch (error) {
    check(ctx)
    throw error
  }
}
