import { basename } from 'node:path'
import upng from '@pdf-lib/upng'
import { encodeOpaque } from './canvas.js'
import type { PDFPageProxy } from 'pdfjs-dist'
import type { Context, Result } from '../../shared/plugin.js'
import { batch, integer, padded, save, stem } from './common.js'
import { eachPage, ImageKind, OPS, readText } from './reader.js'

export async function extractText(ctx: Context) {
  let preview = ''
  const result = await batch(ctx, async (file, report) => {
    const pages = await readText(ctx, file, report)
    if (!pages.some(p => p.trim())) throw new Error(`${basename(file)} 没有可提取的文字层，请尝试 OCR 识别`)
    const text = pages.join(ctx.options.pageBreak === true ? '\n\f\n' : '\n\n') + '\n'
    if (ctx.files.length === 1 && text.length <= 40_000) preview = text
    return save(ctx, stem(file) + '_文字.txt', text)
  })
  return preview ? { ...result, text: preview } : result
}

export async function compare(ctx: Context): Promise<Result> {
  if (ctx.files.length !== 2) throw new Error('对比需要选择原版和新版两份 PDF')
  const { diffLines } = await import('diff')
  const read = async (index: number) => {
    const parts = await readText(ctx, ctx.files[index], (p, m) => ctx.progress((index + p) / 2.2, m))
    if (!parts.some(p => p.length)) throw new Error('文档中缺少文字层，请使用 PDF 视觉对比')
    if (parts.join('').length > 1_000_000) throw new Error('对比文本超过 100 万字，请拆分后重试')
    return parts.map((p, i) => `── 第 ${i + 1} 页 ──\n${p}\n`).join('\n')
  }
  const oldText = await read(0)
  const newText = await read(1)
  ctx.progress(0.94, '比较两份文字内容')
  const changes = diffLines(oldText, newText, {
    ignoreWhitespace: ctx.options.ignoreWhitespace === true, timeout: 3000, maxEditLength: 6000,
  })
  if (!changes) throw new Error('两份文档差异较多，请分段对比')
  let added = 0, removed = 0
  for (const change of changes) {
    if (change.added) added += change.count
    else if (change.removed) removed += change.count
  }
  return {
    summary: added + removed > 0 ? `增加 ${added} 行，删除 ${removed} 行` : '可提取的文字一致',
    diff: changes.map(c => ({ kind: c.added ? 'add' : c.removed ? 'remove' : 'same', value: c.value })),
  }
}

interface Raster {
  width: number
  height: number
  kind: number
  data?: Uint8Array | Uint8ClampedArray
}

async function objectFor(page: PDFPageProxy, name: string, signal: AbortSignal): Promise<Raster | null> {
  const objects = name.startsWith('g_') ? page.commonObjs : page.objs
  if (objects.has(name)) return objects.get(name) as Raster | null
  // Large images can finish decoding after the operator list arrives.
  return new Promise((resolve, reject) => {
    const abort = () => stop(signal.reason)
    const stop = (error?: Error, image?: Raster | null) => {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(image ?? null)
    }
    const timeout = setTimeout(() => stop(new Error('等待 PDF 内嵌图片超时')), 30_000)
    signal.addEventListener('abort', abort, { once: true })
    objects.get(name, (data: Raster | null) => stop(undefined, data), (err: Error) => stop(err))
  })
}

function rawImage(image: Raster) {
  const { width, height, data, kind } = image
  if (!data || !(width > 0 && height > 0) || width * height > 48_000_000) return
  if (kind === ImageKind.GRAYSCALE_1BPP) {
    const stride = Math.ceil(width / 8)
    if (data.length < stride * height) return
    const gray = Buffer.alloc(width * height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if ((data[y * stride + (x >> 3)] & (128 >> (x % 8))) !== 0) gray[y * width + x] = 255
      }
    }
    return { buffer: gray, channels: 1 as const }
  }
  const channels = kind === ImageKind.RGBA_32BPP ? 4 as const : 3 as const
  if (data.length !== width * height * channels) return
  return { buffer: Buffer.from(data.buffer, data.byteOffset, data.byteLength), channels }
}

interface Region { x: number; y: number; w: number; h: number }

async function encodeRegion(source: NonNullable<ReturnType<typeof rawImage>>, width: number, height: number, area: Region) {
  const { x, y, w, h } = area
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || x + w > width || y + h > height) {
    throw new Error('PDF 内嵌位图的区域无效')
  }
  const { channels, buffer } = source
  if (channels === 4) {
    // Canvas rounds semi-transparent RGB channels. Use pdf-lib's own lossless PNG codec here.
    const codec = ('default' in upng ? upng.default : upng) as typeof import('@pdf-lib/upng')
    const rgba = new Uint8Array(4 * w * h)
    for (let row = 0; row < h; row++) {
      const start = 4 * ((y + row) * width + x)
      rgba.set(buffer.subarray(start, start + 4 * w), 4 * row * w)
    }
    return new Uint8Array(codec.encode([rgba.buffer], w, h, 0))
  }
  return encodeOpaque(w, h, 'png', data => {
    let out = 0
    for (let row = 0; row < h; row++) {
      let src = ((y + row) * width + x) * channels
      for (let col = 0; col < w; col++) {
        const red = buffer[src++]
        data[out++] = red
        data[out++] = channels === 1 ? red : buffer[src++]
        data[out++] = channels === 1 ? red : buffer[src++]
        data[out++] = 255
      }
    }
  })
}

export async function extractImages(ctx: Context) {
  const min = integer(ctx.options.minSize, 1, 1, 5000)
  const result = await batch(ctx, async (file, report) => {
    const paths: string[] = []
    await eachPage(ctx, file, report, async (page, total) => {
      const ops = await page.getOperatorList()
      const seen = new Set<string>()
      let serial = 0
      for (const [i, op] of ops.fnArray.entries()) {
        ctx.signal.throwIfAborted()
        const args = ops.argsArray[i]
        let image: Raster | null
        if (op === OPS.paintImageXObject || op === OPS.paintImageXObjectRepeat) {
          const id = String(args[0])
          if (seen.has(id)) continue
          seen.add(id)
          image = await objectFor(page, id, ctx.signal)
        } else if (op === OPS.paintInlineImageXObject || op === OPS.paintInlineImageXObjectGroup) {
          image = args[0] as Raster
        } else continue
        if (!image || image.width < min || image.height < min) continue
        const pixels = rawImage(image)
        if (!pixels) {
          ctx.log(`第 ${page.pageNumber} 页有一幅图片无法解码，已略过`)
          continue
        }
        const { width, height } = image
        const regions: Region[] = op === OPS.paintInlineImageXObjectGroup
          ? args[1] : [{ x: 0, y: 0, w: width, h: height }]
        for (const r of regions) {
          if (r.w < min || r.h < min) continue
          const data = await encodeRegion(pixels, width, height, r)
          const suffix = `p${padded(page.pageNumber, total)}_图${padded(++serial, 99)}`
          paths.push(await save(ctx, `${stem(file)}_${suffix}.png`, data))
        }
      }
    })
    if (!paths.length) ctx.log(`${basename(file)} 中没有符合条件的位图`)
    return paths
  })
  if (!result.files?.length) throw new Error('没有找到符合条件的位图。矢量图可用「PDF 转图片」导出。')
  return result
}
