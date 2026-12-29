import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import pixelmatch from 'pixelmatch'
import type { MobileContext, MobileResult } from '../../plugin.js'
import type { Session } from './engine.js'
import { encode, release } from './canvas.js'
import { drawPage, Results } from './page.js'
import { check, choice, integer, MiB, pages, pause, stem } from './shared.js'

type Sheet = { doc: PDFDocumentProxy; page: PDFPageProxy; viewport: ReturnType<PDFPageProxy['getViewport']> }
type Row = (string | number)[]

async function sheet(doc: PDFDocumentProxy, n: number, scale: number, session: Session): Promise<Sheet | undefined> {
  if (n > doc.numPages) return
  const page = await session.wait(doc.getPage(n))
  const viewport = page.getViewport({ scale })
  if (!(viewport.width > 0 && viewport.height > 0)) throw new Error('页面尺寸无效，请检查 PDF')
  return { doc, page, viewport }
}

const shape = (s?: Sheet) => s ? Math.ceil(s.viewport.width) + ' × ' + Math.ceil(s.viewport.height) : '缺页'

async function comparePage(ctx: MobileContext, session: Session, a: Sheet | undefined, b: Sheet | undefined,
  side: boolean, threshold: number, budget: { remaining: number }) {
  const width = Math.ceil(Math.max(a?.viewport.width ?? 0, b?.viewport.width ?? 0))
  const height = Math.ceil(Math.max(a?.viewport.height ?? 0, b?.viewport.height ?? 0))
  const pixels = width * height
  if (width * (side ? 3 : 1) > 8192 || height > 8192 || pixels > (side ? 1_200_000 : 2_400_000)) {
    throw new Error('对齐后的页面过大，请降低 DPI、切换为仅差异图或改用桌面版')
  }
  if ((budget.remaining -= pixels) < 0) throw new Error('本批对比超过 3200 万像素，请缩小页码范围或降低 DPI')

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const g = canvas.getContext('2d', { willReadFrequently: true })
    if (!g) throw new Error('无法创建对比画布，请降低 DPI')
    const samples = async (s?: Sheet) => {
      g.fillStyle = '#fff'
      g.fillRect(0, 0, width, height)
      if (s) {
        try { await drawPage(s.page, session, ctx, canvas, s.viewport) }
        finally { s.page.cleanup() }
        await session.releaseImages(s.doc)
      }
      return g.getImageData(0, 0, width, height)
    }

    // Reuse one canvas. Keep just the current pair of pages and the diff buffer.
    const original = await samples(a)
    const revised = await samples(b)
    await pause(ctx)
    const difference = g.createImageData(width, height)
    const count = pixelmatch(original.data, revised.data, difference.data, width, height, {
      threshold, alpha: 0.28, includeAA: true,
      diffColor: [220,45,74], diffColorAlt: [7,135,150],
    })
    check(ctx)
    if (side) {
      canvas.width = width * 3
      g.putImageData(original, 0, 0)
      g.putImageData(revised, width, 0)
    }
    g.putImageData(difference, side ? width * 2 : 0, 0)
    const blob = await session.wait(encode(canvas, 'image/png'))
    const status = !a ? '仅新版' : !b ? '仅原版'
      : shape(a) !== shape(b) ? '尺寸变化' : count > 0 ? '画面变化' : '相同'
    return { status, count, ratio: (100 * count / pixels).toFixed(3) + '%', blob }
  } finally { release(canvas) }
}

export async function comparePages(ctx: MobileContext, session: Session): Promise<MobileResult> {
  const dpi = integer(ctx.options.dpi, 72, 36, 144)
  const threshold = integer(ctx.options.threshold, 8, 0, 60) / 100
  const side = choice(ctx.options.layout, ['overlay', 'side']) === 'side'
  const [left, right] = ctx.files
  const outputs = new Results(32 * MiB)
  const rows: Row[] = []
  let changed = 0
  const budget = { remaining: 32_000_000 }
  await session.read(left, original => session.read(right, async revised => {
    const selected = pages(ctx.options.pages, Math.max(original.numPages, revised.numPages))
    if (selected.length > 32) throw new Error('每次最多对比 32 页，请指定较小的页码范围')
    for (const [i, n] of selected.entries()) {
      ctx.progress((i + 0.1) / selected.length, `对比第 ${n} 页 (${i+1}/${selected.length})`)
      await pause(ctx)
      const a = await sheet(original, n, dpi / 72, session)
      const b = await sheet(revised, n, dpi / 72, session)
      const diff = await comparePage(ctx, session, a, b, side, threshold, budget)
      if (diff.status !== '相同') changed++
      rows.push([n, diff.status, diff.count, diff.ratio, shape(a), shape(b)])
      outputs.add(`${stem(left.name)}_第${String(n).padStart(3, '0')}页_${diff.status}`, 'png', diff.blob)
    }
  }))
  return {
    outputs: outputs.outputs,
    summary: `共对比 ${rows.length} 页，发现 ${changed} 页差异。红色表示原版较深，青色表示新版较深。`,
    table: { columns: ['页码', '状态', '差异像素', '占比', '原版 (px)', '新版 (px)'], rows },
  }
}
