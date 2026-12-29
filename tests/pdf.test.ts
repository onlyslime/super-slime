import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { PDFDocument, PDFName, degrees, rgb } from 'pdf-lib'
import plugins from '../src/plugins/pdf/index.js'
import { pageList } from '../src/plugins/pdf/common.js'
import type { Options } from '../src/shared/plugin.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 中文 PDF 测试 '))
const original = join(dir, '第一份 档案.pdf')
const other = join(dir, '对照 文件.pdf')
const invalid = join(dir, '损坏 文件.pdf')
let snapshot: Uint8Array

async function example(widths: number[], prefix: string) {
  const pdf = await PDFDocument.create()
  pdf.setTitle('示例报告')
  pdf.setAuthor('原作者')
  const metadata = pdf.context.stream('<x:xmpmeta>original-xmp-data</x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' })
  pdf.catalog.set(PDFName.of('Metadata'), pdf.context.register(metadata))
  for (const [i, width] of widths.entries()) {
    const page = pdf.addPage([width, 480])
    page.setRotation(degrees(i % 4 * 90))
    page.setCropBox(18, 20, width - 36, 440)
    page.drawText(`${prefix} PAGE ${i + 1}`, { x: 44, y: 352, size: 23, color: rgb(0.1, 0.2, 0.35) })
    page.drawRectangle({ x: 44, y: 325, width: 145, height: 4, color: rgb(0.15, 0.5, 0.8) })
  }
  return pdf.save({ useObjectStreams: false })
}
const read = async (file: string) => PDFDocument.load(await readFile(file), { updateMetadata: false })
const widths = async (file: string) => (await read(file)).getPages().map(p => p.getWidth())
function run(id: string, files: string[] = [original], options: Options = {}, engines: Record<string, string> = {}) {
  const plugin = plugins.find(p => p.id === id)
  assert.ok(plugin, id)
  return execute(plugin, { files, options, engines, dir })
}
async function result(id: string, files: string[] = [original], options: Options = {}) {
  const outputs = (await run(id, files, options)).files
  assert.ok(outputs?.length)
  assert.ok(outputs.every(out => !files.includes(out)))
  return outputs
}

before(async () => {
  snapshot = await example([341, 342, 343, 344], 'MAIN')
  await writeFile(original, snapshot)
  await writeFile(other, await example([401, 402], 'OTHER'))
  await writeFile(invalid, 'this is not a pdf')
})

after(async () => {
  assert.deepEqual(await readFile(original), Buffer.from(snapshot))
  if (process.env.SUPER_SLIME_PDF_KEEP === '1') console.log('PDF test outputs', dir)
  else await rm(dir, { recursive: true, force: true })
})

test('PDF page expression preserves order, accepts full-width punctuation and rejects invalid pages', () => {
  assert.deepEqual(pageList('末页-２，１、3;3', 4), [4,3,2,1,3,3])
  assert.deepEqual(pageList('奇数页', 5), [1,3,5])
  assert.deepEqual(pageList('even', 5), [2,4])
  assert.deepEqual(pageList('', 3), [1,2,3])
  for (const input of ['0', '1-6', '-1', 'x', '1,', '4.1']) assert.throws(() => pageList(input, 5))
  assert.throws(() => pageList('even', 1))
})

test('pdf.merge appends in file order and checks minimum input', async () => {
  assert.deepEqual(await widths((await result('pdf.merge', [other, original]))[0]), [401,402,341,342,343,344])
  await assert.rejects(run('pdf.merge', [original]))
  await assert.rejects(run('pdf.merge', [invalid, original]), /PDF/)
})

test('pdf.split fixed and custom groups preserve page content for batches', async () => {
  const files = await result('pdf.split', [original, other], { size: 3 })
  assert.deepEqual(await Promise.all(files.map(widths)), [[341,342,343], [344], [401,402]])
  const grouped = await result('pdf.split', [original], { mode: 'ranges', groups: '1,3；4-2' })
  assert.deepEqual(await Promise.all(grouped.map(widths)), [[341,343], [344,343,342]])
  await assert.rejects(run('pdf.split', [original], { size: 0 }))
})

test('pdf.extract + pdf.delete reorder repeated pages and prevent empty document', async () => {
  const copies = await result('pdf.extract', [original, other], { pages: '末页,1,1' })
  assert.deepEqual(await Promise.all(copies.map(widths)), [[344,341,341], [402,401,401]])
  assert.deepEqual(await widths((await result('pdf.delete', [original], { pages: '2-3' }))[0]), [341,344])
  await assert.rejects(run('pdf.delete', [original], { pages: '1-末页' }), /保留/)
  await assert.rejects(run('pdf.extract', [original], { pages: '23' }), /范围/)
})

test('pdf.rotate applies relative angle once per page across batches', async () => {
  const outputs = await result('pdf.rotate', [original,other], { pages: '1,2,2', angle: '270' })
  for (const [i, file] of outputs.entries()) {
    const pages = (await read(file)).getPages()
    assert.deepEqual(pages.map(p => p.getRotation().angle), i === 0 ? [270,0,180,270] : [270,0])
    assert.equal(pages[0].getCropBox().x, 18)
  }
})

test('pdf.info and pdf.metadata read, update, and clear document attributes and XMP', async () => {
  const all = await run('pdf.info', [original, other])
  assert.equal(all.table?.rows.filter(row => row[1] === '作者' && row[2] === '原作者').length, 2)
  const [edited] = await result('pdf.metadata', [original], { title: '会议记录', keywords: '甲，乙' })
  const doc = await read(edited)
  assert.equal(doc.getTitle(), '会议记录')
  assert.equal(doc.getAuthor(), '原作者')
  assert.ok(doc.getKeywords()?.includes('乙'))
  const cleared = await result('pdf.metadata', [edited,other], { mode: 'clear' })
  for (const file of cleared) {
    const copy = await read(file)
    assert.equal(copy.getAuthor(), undefined)
    assert.equal(copy.getTitle(), undefined)
    assert.equal(copy.catalog.has(PDFName.of('Metadata')), false)
    assert.ok(!(await readFile(file)).includes('original-xmp-data'))
  }
  await assert.rejects(run('pdf.metadata'), /填写/)
})

test('pdf.watermark and pdf.number support Chinese, cropped and rotated pages', async () => {
  const marked = await result('pdf.watermark', [original,other], { watermark: '内部资料', opacity: 38 })
  const numbered = await result('pdf.number', marked, { format: '第 {n} 页 / 共 {total} 页', start: 8 })
  assert.deepEqual(await Promise.all(numbered.map(widths)), [[341,342,343,344], [401,402]])
  assert.ok((await readFile(numbered[0])).length > snapshot.length)
  await assert.rejects(run('pdf.watermark', [original], { watermark: ' ' }))
})

test('pdf.text reads selected and reordered pages, including CJK fonts and no OCR false positives', async () => {
  const [marked] = await result('pdf.watermark', [original], { watermark: '中文文字' })
  const [numbered] = await result('pdf.number', [marked], { format: '第 {n} 页', start: 12 })
  const [text] = await result('pdf.text', [numbered], { pages: '4,2', pageBreak: true })
  const lines = (await readFile(text, 'utf8')).split('\f')
  assert.equal(lines.length, 2)
  assert.match(lines[0], /MAIN PAGE 4/)
  assert.match(lines[1], /MAIN PAGE 2/)
  assert.ok(lines[1].replace(/\s/g,'').includes('中文文字'))
  assert.ok(lines[0].replace(/\s/g,'').includes('第15页'))
  await assert.rejects(run('pdf.text', [invalid]), /PDF/)
})

test('pdf.toImages respects crop boxes, page rotation and image formats', async () => {
  const { default: sharp } = await import('sharp')
  for (const format of ['png','jpg','webp']) {
    const outputs = await result('pdf.toImages', [original,other], { pages: '2,1', format, dpi: 72 })
    assert.equal(outputs.length, 4)
    const files = await Promise.all(outputs.map(file => sharp(file).metadata()))
    assert.deepEqual(files.map(m => [m.width,m.height]), [[440,306],[305,440],[440,366],[365,440]])
    assert.ok(files.every(m => m.format === (format === 'jpg' ? 'jpeg' : format)))
    const stats = await sharp(outputs[0]).stats()
    assert.ok(stats.channels[0].stdev > 2)
  }
})

test('pdf.fromImages and pdf.images preserve pixels for transparency and multiple input files', async () => {
  const { default: sharp } = await import('sharp')
  const a = join(dir,'蓝色 半透明.png'), b = join(dir,'绿色 图片.jpg')
  await sharp({ create: { width: 120, height: 80, channels: 4, background: '#1494de80' } }).png().toFile(a)
  await sharp({ create: { width: 68, height: 100, channels: 3, background: '#20c997' } }).jpeg().toFile(b)
  const [file] = await result('pdf.fromImages', [a,b], { format: 'png', paper: 'fit' })
  assert.deepEqual(await widths(file), [90,51])
  const images = await result('pdf.images', [file])
  assert.equal(images.length, 2)
  assert.deepEqual(await sharp(images[0]).raw().toBuffer(), await sharp(a).raw().toBuffer())
  const [jpgPdf] = await result('pdf.fromImages', [a,b])
  const jpegExports = await result('pdf.images', [jpgPdf], { minSize: 75 })
  assert.equal(jpegExports.length, 1)
  assert.equal((await sharp(jpegExports[0]).metadata()).width, 120)
  await assert.rejects(run('pdf.images', [original]), /位图/)
  await assert.rejects(run('pdf.text', [file]), /OCR/)
})

test('pdf.compress preserves text in structural mode and rasterizes scans when requested', async () => {
  const optimized = await result('pdf.compress', [original,other])
  assert.ok((await readFile(optimized[0])).length < snapshot.length)
  assert.match((await run('pdf.text', optimized.slice(0,1))).text!, /MAIN PAGE 4/)
  const [raster] = await result('pdf.compress', [original], { mode: 'scan', onlySmaller: false, dpi: 72 })
  assert.deepEqual(await widths(raster), [305,440,307,440])
  const extracted = await result('pdf.images', [raster])
  assert.equal(extracted.length, 4)
  const [unchanged] = await result('pdf.compress', [original], { mode: 'scan', onlySmaller: true, dpi: 72 })
  assert.deepEqual(await readFile(unchanged), Buffer.from(snapshot))
})

test('pdf.compare distinguishes equal and changed text and rejects invalid file counts', async () => {
  const identical = await run('pdf.compare',[original,original])
  assert.ok(identical.diff?.every(item => item.kind === 'same'))
  const changed = await run('pdf.compare',[original,other])
  assert.ok(changed.diff?.some(item => item.kind === 'remove' && item.value.includes('MAIN')))
  assert.ok(changed.diff?.some(item => item.kind === 'add' && item.value.includes('OTHER')))
  await assert.rejects(run('pdf.compare',[original]))
})

test('pdf.visual compares rendered pixels, unequal page dimensions and missing pages', async () => {
  const identical = await run('pdf.visual',[original,original], { dpi: 72, layout: 'overlay' })
  assert.match(identical.summary!, /发现 0 页/)
  const changed = await run('pdf.visual',[original,other], { dpi: 72 })
  assert.match(changed.summary!, /发现 4 页/)
  const changedReport = await read(changed.files![0])
  assert.equal(changedReport.getPageCount(), 4)
  const narrow = await read(identical.files![0])
  assert.ok(changedReport.getPage(0).getWidth() > 2 * narrow.getPage(0).getWidth())
  const report = (await run('pdf.text', changed.files)).text!.replace(/\s/g,'')
  assert.ok(report.includes('尺寸改变') && report.includes('仅原版'))
})

test('CJK font subsets render every test glyph, including Latin outlines that survive text extraction when blank', async () => {
  const { documentFont } = await import('../src/plugins/pdf/marks.js')
  const { default: sharp } = await import('sharp')
  const doc = await PDFDocument.create()
  const chars = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789中文测试作图新旧报告版页水印数据文档']
  const rows = Math.ceil(chars.length / 12)
  const size = 42
  for (const bold of [false, true]) {
    const page = doc.addPage([12 * size, rows * size])
    const font = await documentFont(doc, chars.join(''), bold)
    for (const [i, char] of chars.entries()) {
      const x = (i % 12) * size + 6
      const y = (rows - 1 - Math.floor(i / 12)) * size + 10
      page.drawText(char, { x, y, size: 24, font })
    }
  }
  const path = join(dir,'字体 轮廓.pdf')
  await writeFile(path, await doc.save())
  const pngs = await result('pdf.toImages',[path], { dpi: 72 })
  for (const file of pngs) {
    const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true })
    for (const [i, char] of chars.entries()) {
      const x = i % 12 * size, y = Math.floor(i / 12) * size
      let ink = 0
      for (let v = 2; v < size - 2; v++) {
        for (let u = 2; u < size - 2; u++) if (data[(y + v) * info.width + x + u] < 190) ink++
      }
      assert.ok(ink > 5, 'Missing visible glyph ' + char)
    }
  }
})

test('pdf.compress reduces embedded photographs without rasterizing text or altering transparent images', async () => {
  const { default: sharp } = await import('sharp')
  const doc = await PDFDocument.create()
  const page = doc.addPage([600, 820])
  page.drawText('Searchable text remains', { x: 30, y: 720, size: 20 })
  const width = 960, height = 640
  const rgb = Buffer.alloc(width * height * 3)
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 13 + Math.floor(i / 31)) % 255
  const photo = sharp(rgb, { raw: { width, height, channels: 3 } })
  const jpg = await photo.clone().jpeg({ quality: 97 }).toBuffer()
  const stripes = await photo.clone().png().toBuffer()
  // A high-entropy RGB stream benefits from recompression. The repeating stripes do not.
  const noise = Buffer.alloc(rgb.length)
  let seed = 246810
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    noise[i] = seed >>> 24
  }
  const png = await sharp(noise, { raw: { width, height, channels: 3 } }).png().toBuffer()
  const alpha = await sharp({ create: { width: 720, height: 460, channels: 4, background: '#0a987680' } }).png().toBuffer()
  const jpgEmbed = await doc.embedJpg(new Uint8Array(jpg))
  page.drawImage(jpgEmbed, { x: 20, y: 420, width: 380, height: 240 })
  page.drawImage(await doc.embedPng(png), { x: 20, y: 160, width: 380, height: 240 })
  page.drawImage(await doc.embedPng(stripes), { x: 220, y: 30, width: 180, height: 100 })
  page.drawImage(await doc.embedPng(alpha), { x: 20, y: 30, width: 180, height: 100 })
  const input = join(dir,'混合图文 压缩.pdf')
  const snapshot = await doc.save()
  await writeFile(input, snapshot)
  const [output] = await result('pdf.compress',[input],{mode:'photos',longEdge:420,quality:65})
  assert.ok((await readFile(output)).length < snapshot.length / 2)
  const text = (await run('pdf.text',[output])).text
  assert.ok(text?.includes('Searchable text remains'))
  const images = await result('pdf.images',[output])
  const dimensions = await Promise.all(images.map(async item => (await sharp(item).metadata()).width))
  assert.deepEqual(dimensions,[420,420,960,720])
  assert.deepEqual(await readFile(input), Buffer.from(snapshot))
})

test('pdf.toImages clears the shared surface across equal and changing page sizes', async () => {
  const { default: sharp } = await import('sharp')
  const doc = await PDFDocument.create()
  const cases = [[280, 140, 0], [280, 140, 255], [140, 280, 128], [140, 280, 255], [280, 140, 255]]
  for (const [w,h,level] of cases) {
    const page = doc.addPage([w, h])
    const c = level / 255
    if (level !== 255) page.drawRectangle({ width: w, height: h, color: rgb(c, c, c) })
  }
  const input = join(dir, '连续空白 页.pdf')
  await writeFile(input, await doc.save())
  const files = await result('pdf.toImages', [input], { dpi: 72 })
  assert.equal(files.length, cases.length)
  for (const [i,file] of files.entries()) {
    const [w,h,level] = cases[i]
    const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true })
    assert.deepEqual([info.width, info.height], [w, h])
    assert.ok(data.every(n => Math.abs(n - level) <= 1))
  }
})

test('pdf.watermark tiles inside each visible cell after crop and rotation', async () => {
  const { default: sharp } = await import('sharp')
  const doc = await PDFDocument.create()
  for (const angle of [0,90,180,270]) {
    const page = doc.addPage([340,490])
    page.setCropBox(14, 17, 300, 450)
    page.setRotation(degrees(angle))
  }
  const input = join(dir,'旋转 水印.pdf')
  await writeFile(input, await doc.save())
  for (const [layout, cols, rows] of [['grid',2,3],['dense',3,5]] as const) {
    const [marked] = await result('pdf.watermark',[input], { watermark: '仅供审阅', layout, opacity: 48, tilt: -34 })
    const files = await result('pdf.toImages',[marked], { dpi: 72 })
    for (const [index,file] of files.entries()) {
      const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true })
      const [nx,ny] = index % 2 ? [rows,cols] : [cols,rows]
      const cellW = info.width / nx, cellH = info.height / ny
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        let ink = 0
        for (let i = 0; i < cellH; i++) for (let j = 0; j < cellW; j++) {
          const pixel = data[(y * cellH + i) * info.width + x * cellW + j]
          if (pixel < 230) {
            ink++
            assert.ok(i > 1 && j > 1 && i + 2 < cellH && j + 2 < cellW, 'watermark outside its cell')
          }
        }
        assert.ok(ink > 70, 'empty watermark cell')
      }
    }
  }
})
