import { basename } from 'node:path'
import { stat } from 'node:fs/promises'
import { deflateSync, inflateSync } from 'node:zlib'
import { PDFName, PDFNumber, PDFRawStream } from 'pdf-lib'
import type { Context, Result } from '../../shared/plugin.js'
import { batch, choice, exactBytes, integer, padded, save, source, stem } from './common.js'
import { blankPdf, openPdf, savePdf } from './pages.js'
import type { Report } from './reader.js'

export async function fromImages(ctx: Context): Promise<Result> {
  const { default: sharp } = await import('sharp')
  const pdf = await blankPdf()
  const paper = choice(ctx.options.paper, ['a4', 'fit', 'letter'])
  const margin = paper === 'fit' ? 0 : integer(ctx.options.margin, 18, 0, 120)
  const format = choice(ctx.options.format, ['jpeg', 'png'])
  const quality = integer(ctx.options.quality, 90, 20, 100)
  let bytes = 0
  for (const [i, file] of ctx.files.entries()) {
    ctx.signal.throwIfAborted()
    ctx.progress(i / ctx.files.length, `第 ${i + 1} 页 · ${basename(file)}`)
    const image = sharp(file, { limitInputPixels: 48_000_000, failOn: 'error' }).autoOrient().toColourspace('srgb')
    const encoded = format === 'png'
      ? await image.png().toBuffer()
      : await image.flatten({ background: 'white' }).jpeg({ quality }).toBuffer()
    bytes += encoded.length
    if (bytes > 350 * 1024 ** 2) throw new Error('图片总量过大，请降低质量或分批合并')
    const img = format === 'png' ? await pdf.embedPng(encoded) : await pdf.embedJpg(exactBytes(encoded))
    let [width, height] = paper === 'a4' ? [595.28, 841.89] : [612, 792]
    if (paper === 'fit') {
      const scale = Math.min(0.75, 14400 / Math.max(img.width, img.height))
      width = img.width * scale
      height = img.height * scale
    } else if (img.width > img.height) [width, height] = [height, width]
    const fit = img.scaleToFit(width - margin * 2, height - margin * 2)
    pdf.addPage([width, height]).drawImage(img, { x: (width - fit.width) / 2, y: (height - fit.height) / 2, ...fit })
  }
  const path = await savePdf(ctx, stem(ctx.files[0]) + '_图册', pdf)
  return { files: [path], summary: `已生成 ${pdf.getPageCount()} 页 PDF` }
}

export async function toImages(ctx: Context) {
  const { eachPage } = await import('./reader.js')
  const dpi = integer(ctx.options.dpi, 144, 36, 600)
  const format = choice(ctx.options.format, ['png', 'jpg', 'webp'])
  const quality = integer(ctx.options.quality, 90, 20, 100)
  return batch(ctx, async (file, report) => {
    const paths: string[] = []
    await eachPage(ctx, file, report, async (page, total, renderAt) => {
      const canvas = await renderAt(dpi)
      const data = format === 'png' ? await canvas.encode('png')
        : format === 'jpg' ? await canvas.encode('jpeg', quality)
        : await canvas.encode('webp', quality)
      paths.push(await save(ctx, `${stem(file)}_p${padded(page.pageNumber, total)}.${format}`, data))
    })
    return paths
  })
}

/** Recompress only unfiltered binary streams. Decoding parameters and already-compressed data stay intact. */
async function structural(file: string, report: Report) {
  const doc = await openPdf(file)
  const objects = doc.context.enumerateIndirectObjects()
  const filter = PDFName.of('Filter')
  for (const [i, [ref, object]] of objects.entries()) {
    if (i % 50 === 0) report(i / objects.length * 0.9, '优化对象流')
    if (!(object instanceof PDFRawStream)) continue
    const dict = object.dict
    if (dict.has(filter) || dict.has(PDFName.of('DecodeParms')) || dict.has(PDFName.of('F')) ||
        dict.get(PDFName.of('Type')) === PDFName.of('Metadata')) continue
    const data = object.getContents()
    if (data.length < 256) continue
    const compressed = deflateSync(data, { level: 9 })
    if (compressed.length + 32 >= data.length) continue
    const next = dict.clone()
    next.set(filter, PDFName.of('FlateDecode'))
    doc.context.assign(ref, PDFRawStream.of(next, compressed))
  }
  return doc
}

/**
 * Replace only ordinary, unmasked 8-bit RGB image streams. The indirect references and
 * drawing transforms stay unchanged, so text, vectors and annotations remain editable.
 */
async function photos(ctx: Context, file: string, report: Report) {
  const { default: sharp } = await import('sharp')
  const doc = await openPdf(file)
  const edge = integer(ctx.options.longEdge, 2000, 320, 8192)
  const quality = integer(ctx.options.quality, 72, 20, 100)
  const objects = doc.context.enumerateIndirectObjects()
  const skip = ['DecodeParms', 'Decode', 'F', 'Mask', 'ImageMask', 'SMask', 'SMaskInData', 'Alternates', 'Matte', 'OPI']
  let images = 0, replaced = 0
  for (const [i, [ref, object]] of objects.entries()) {
    ctx.signal.throwIfAborted()
    if (!(object instanceof PDFRawStream)) continue
    const dict = object.dict
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue
    report(i / objects.length * 0.95, `检查第 ${++images} 张内嵌图片`)
    if (dict.get(PDFName.of('ColorSpace')) !== PDFName.of('DeviceRGB') || skip.some(key => dict.has(PDFName.of(key)))) continue
    const filter = dict.get(PDFName.of('Filter'))
    const jpeg = filter === PDFName.of('DCTDecode')
    if (!jpeg && filter !== PDFName.of('FlateDecode') && filter !== undefined) continue
    const data = object.getContents()
    if (data.length < 4096) continue
    try {
      const num = (key: string) => dict.lookup(PDFName.of(key), PDFNumber).asNumber()
      const width = num('Width'), height = num('Height')
      if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 32768) || num('BitsPerComponent') !== 8 ||
          width * height < 65_536 || width * height > 48_000_000) continue
      let image
      if (jpeg) {
        if (data[0] !== 255 || data[1] !== 216 || data[2] !== 255) continue
        image = sharp(data, { limitInputPixels: 48_000_000 })
        const info = await image.metadata()
        if (info.format !== 'jpeg' || info.width !== width || info.height !== height || info.channels !== 3 || info.hasProfile) continue
      } else {
        const size = width * height * 3
        const raw = filter ? inflateSync(data, { maxOutputLength: size }) : data
        if (raw.length !== size) continue
        image = sharp(raw, { raw: { width, height, channels: 3 } })
      }
      const result = await image.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality, chromaSubsampling: '4:4:4', optimiseCoding: true }).toBuffer({ resolveWithObject: true })
      if (result.data.length + 64 >= data.length) continue
      const next = dict.clone()
      next.set(PDFName.of('Width'), PDFNumber.of(result.info.width))
      next.set(PDFName.of('Height'), PDFNumber.of(result.info.height))
      next.set(PDFName.of('Filter'), PDFName.of('DCTDecode'))
      doc.context.assign(ref, PDFRawStream.of(next, result.data))
      replaced++
    } catch {
      ctx.signal.throwIfAborted()
      ctx.log(`第 ${images} 张内嵌图格式不兼容，保留原图`)
    }
  }
  ctx.log(`${basename(file)} · 已缩小 ${replaced}/${images} 张内嵌图，其他图片保持原样`)
  return doc
}

async function flattened(ctx: Context, file: string, report: Report) {
  const { eachPage } = await import('./reader.js')
  const doc = await blankPdf()
  const dpi = integer(ctx.options.dpi, 110, 36, 300)
  const quality = integer(ctx.options.quality, 72, 20, 100)
  let bytes = 0
  await eachPage(ctx, file, report, async (page, _total, renderAt) => {
    const { width, height } = page.getViewport({ scale: 1 })
    const image = await renderAt(dpi)
    const jpg = await image.encode('jpeg', quality)
    bytes += jpg.length
    if (bytes > 350 * 1024 ** 2) throw new Error('渲染结果过大，请降低 DPI')
    const embedded = await doc.embedJpg(exactBytes(jpg))
    doc.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height })
  })
  return doc
}

export async function compress(ctx: Context): Promise<Result> {
  const mode = choice(ctx.options.mode, ['structure', 'photos', 'scan'])
  let before = 0, after = 0, unchanged = 0
  const result = await batch(ctx, async (file, report) => {
    const originalSize = (await stat(file)).size
    const doc = mode === 'structure' ? await structural(file, report)
      : mode === 'photos' ? await photos(ctx, file, report) : await flattened(ctx, file, report)
    const data = await doc.save({ useObjectStreams: true, updateFieldAppearances: false })
    const keep = data.length >= originalSize && ctx.options.onlySmaller !== false
    if (keep) unchanged++
    before += originalSize
    after += keep ? originalSize : data.length
    ctx.log(`${basename(file)} · ${originalSize} B → ${data.length} B${keep ? '，未缩小，输出原样副本' : ''}`)
    return save(ctx, stem(file) + (keep ? '_原样副本.pdf' : '_压缩.pdf'), keep ? await source(file) : data)
  })
  const change = ((Math.abs(before - after) / before) * 100).toFixed(1)
  const info = (after > before ? '增大 ' : '节省 ') + change + '%'
  return { ...result, summary: `总体${info}${unchanged ? `，其中 ${unchanged} 份保留原样副本` : ''}` }
}
