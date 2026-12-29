import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import sharp from 'sharp'
import iconv from 'iconv-lite'
import mammoth from 'mammoth'
import plugins from '../src/plugins/pdf/index.js'
import type { Options } from '../src/shared/plugin.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 文档 测试 '))
const md = join(dir, '会议 纪要.md')
const html = join(dir, '本地 网页.html')
const invalid = join(dir, '错误 文件.docx')
const example = [
  '# 项目周报', '', '团队完成了 **中文检索** 和跨格式导出。', '',
  '## 验收清单', '', '1. 保留原文件', '2. 生成独立副本', '',
  '> 数据仅在本机处理。', '', '| 范围 | 进度 |', '| --- | --- |', '| 归档 | 已完成 |', '| 校对 | 进行中 |', '',
  '```js', 'const answer = 42', '```', '', '最后一行 End of report.',
].join('\n')
const engines = {
  pandoc: process.env.SUPER_SLIME_TEST_PANDOC ?? resolve('.cache/engines/pandoc-3.15/pandoc.exe'),
  tesseract: process.env.SUPER_SLIME_TEST_TESSERACT ?? resolve('.cache/engines/tesseract-5.5.3/tesseract.exe'),
}
const optional = (engine: keyof typeof engines) => ({
  skip: existsSync(engines[engine]) ? false : '未配置测试组件 ' + engine,
})

function run(id: string, files: string[], options: Options = {}, paths: Record<string, string> = {}) {
  const plugin = plugins.find(p => p.id === id)
  assert.ok(plugin, id)
  return execute(plugin, { dir, files, options, engines: paths })
}

async function outputs(id: string, files: string[], options: Options = {}, paths: Record<string, string> = {}) {
  const result = await run(id, files, options, paths)
  assert.ok(result.files?.length, id)
  for (const out of result.files) {
    assert.ok(!files.includes(out))
    assert.ok((await stat(out)).size > 0, basename(out))
  }
  return result.files
}

before(async () => {
  await writeFile(md, example)
  const image = await sharp({ create: { width: 216, height: 120, channels: 3, background: '#0b7490' } }).png().toBuffer()
  await writeFile(html, `<html><head><title>不导出标题栏</title><script>badHead()</script></head>
    <body><h1>本地网页</h1><div>中文 &amp; English</div><p>安全正文 <b>加粗</b>。</p>
    <img src="data:image/png;base64,${image.toString('base64')}" alt="图例">
    <img src="https://example.invalid/tracking.png" onerror="badEvent()" alt="外部图">
    <a href="javascript:badLink()">链接文字</a><a href="https://example.org/">允许的链接</a>
    <script>badScript()</script><style>body { color: red; }</style>
    <p hidden>hidden text</p><iframe src="file:///external">badFrame</iframe></body></html>`)
  await writeFile(invalid, 'not a Word document')
})

after(async () => {
  assert.equal(await readFile(md, 'utf8'), example)
  if (process.env.SUPER_SLIME_PDF_KEEP === '1') console.log('Document test outputs', dir)
  else await rm(dir, { force: true, recursive: true })
})

test('document.convert Markdown + HTML → Word preserves headings, table cells, runs and embedded images', async () => {
  const [word, page] = await outputs('document.convert', [md,html], { target: 'docx' })
  const parsed = (await mammoth.convertToHtml({ path: word })).value
  assert.match(parsed, /<h1>项目周报<\/h1>/)
  assert.match(parsed, /<strong>中文检索<\/strong>/)
  assert.match(parsed, /<table>/)
  assert.ok(parsed.includes('已完成'))
  const second = (await mammoth.convertToHtml({ path: page })).value
  assert.ok(second.includes('本地网页') && second.includes('data:image/'))
  assert.doesNotMatch(second, /example\.invalid|badScript|badLink/)
  const [markdown] = await outputs('document.convert', [word], { target: 'md' })
  const text = await readFile(markdown, 'utf8')
  assert.match(text, /# 项目周报/)
  assert.match(text, /\|\s*归档\s*\|\s*已完成\s*\|/)
  const [plain] = await outputs('document.extract', [word])
  assert.ok((await readFile(plain, 'utf8')).includes('已完成'))
})

test('document.convert offline HTML strips executable and remote content while keeping safe links and data images', async () => {
  const [sanitized, rendered] = await outputs('document.convert', [html, md], { target: 'html' })
  const content = await readFile(sanitized, 'utf8')
  assert.match(content, /Content-Security-Policy/)
  assert.match(content, /中文 &amp; English/)
  assert.match(content, /data:image\/jpeg;base64,/)
  assert.match(content, /https:\/\/example\.org\//)
  assert.doesNotMatch(content, /bad(?:Script|Link|Event|Head|Frame)|tracking\.png|<iframe|hidden text|javascript:|onerror|不导出标题栏/)
  const noImages = (await outputs('document.convert', [html], { target: 'html', images: false }))[0]
  assert.doesNotMatch(await readFile(noImages, 'utf8'), /<img/)
  assert.match(await readFile(rendered, 'utf8'), /<h1>项目周报<\/h1>/)
})

test('document.convert PDF reflow retains CJK text, code and embedded images, offers page numbers', async () => {
  const [report, page] = await outputs('document.convert', [md,html], { target: 'pdf', footer: true })
  assert.equal((await PDFDocument.load(await readFile(report))).getPageCount(), 1)
  const text = (await run('pdf.text', [report])).text!.replace(/\s/g,'')
  for (const phrase of ['项目周报', '中文检索', '归档', '已完成', 'constanswer=42', '最后一行', '1/1']) {
    assert.ok(text.includes(phrase), phrase + ' ' + text.slice(0, 250))
  }
  const [image] = await outputs('pdf.images', [page])
  assert.equal((await sharp(image).metadata()).width, 216)
  const [textCopy] = await outputs('document.extract', [report])
  assert.ok((await readFile(textCopy,'utf8')).includes('项目周报'))
})

test('document.convert wraps wide unbroken content and paginates long tables', async () => {
  const file = join(dir, '分页 表格.md')
  const rows = Array.from({ length: 90 }, (_, i) => `| 条目 ${i + 1} | 本地导出 ${i + 1} |`).join('\n')
  await writeFile(file, '# 多页文档\n\n' + 'DOCx80'.repeat(120) + '\n\n| 条目 | 内容 |\n| --- | --- |\n' + rows + '\n\n最后一段完成。')
  const [pdf] = await outputs('document.convert', [file], { target: 'pdf' })
  assert.ok((await PDFDocument.load(await readFile(pdf))).getPageCount() >= 3)
  const text = (await run('pdf.text', [pdf])).text!.replace(/\s/g, '')
  assert.ok(text.includes('条目90') && text.includes('最后一段完成'))
})

test('document.extract handles legacy encodings and invalid Word input safely', async () => {
  const gbk = join(dir, '本地 文字.txt')
  const utf16 = join(dir, '记事本 导出.txt')
  await writeFile(gbk, iconv.encode('中文内容\n\n第二段', 'gb18030'))
  await writeFile(utf16, iconv.encode('中文内容', 'utf16le', { addBOM: true }))
  const files = await outputs('document.extract', [gbk,utf16,md,html])
  assert.equal(files.length, 4)
  for (const file of files.slice(0,2)) assert.ok((await readFile(file, 'utf8')).startsWith('中文内容'))
  assert.doesNotMatch(await readFile(files[3], 'utf8'), /badScript|badFrame/)
  await assert.rejects(run('document.extract', [invalid]), /DOCX/)
  await assert.rejects(run('document.convert', [invalid], { target: 'pdf' }), /DOCX/)
})

test('external CLI tools reject missing engines before touching inputs', async () => {
  await assert.rejects(run('pdf.ocr',[join(dir, '不存在.pdf')]), /tesseract/)
  await assert.rejects(run('document.pandoc',[md]), /pandoc/)
})

test('document.pandoc converts eight formats and reads them back under --sandbox', optional('pandoc'), async () => {
  for (const target of ['docx','odt','rtf','epub','rst','org','md','txt']) {
    const [file] = await outputs('document.pandoc', [md], { target }, engines)
    const plain = target === 'txt' ? file : (await outputs('document.pandoc',[file], { target: 'txt' }, engines))[0]
    const text = await readFile(plain, 'utf8')
    assert.ok(text.includes('项目周报') && text.includes('中文检索') && text.includes('End of report'), target + ' ' + text.slice(0,180))
  }
})

test('pdf.ocr recognizes image and PDF batches, creates searchable pages and checks languages', optional('tesseract'), async () => {
  const source = join(dir, '扫描 文档.pdf')
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  for (const line of ['ARCHIVE 24680', 'REPORT 13579']) {
    doc.addPage([540, 180]).drawText(line, { x: 36, y: 70, size: 42, font })
  }
  await writeFile(source, await doc.save())
  const [img] = await outputs('pdf.toImages', [source], { dpi: 144, pages: '1' })
  const options = { language: 'eng', psm: '6', dpi: 144 }
  const [pdfText, imageText] = await outputs('pdf.ocr', [source,img], options, engines)
  assert.match(await readFile(pdfText, 'utf8'), /ARCHIVE 24680[\s\S]*REPORT 13579/i)
  assert.match(await readFile(imageText, 'utf8'), /ARCHIVE 24680/i)
  const [searchable] = await outputs('pdf.ocr', [source], { ...options, format: 'pdf' }, engines)
  assert.equal((await PDFDocument.load(await readFile(searchable))).getPageCount(), 2)
  const readback = (await run('pdf.text', [searchable])).text!.replace(/\s/g, '')
  assert.match(readback, /ARCHIVE24680.*REPORT13579/i)
  if (!process.env.SUPER_SLIME_TEST_TESSERACT) {
    await assert.rejects(run('pdf.ocr', [img], { language: 'fra' }, engines), /语言包/)
  }
})

test('pdf.ocr recognizes Chinese with installed chi_sim model', optional('tesseract'), async () => {
  const cjk = join(dir, '本地 识别测试.md')
  await writeFile(cjk, '# 中文文字识别测试')
  const [pdf] = await outputs('document.convert', [cjk], { target: 'pdf' })
  const [recognized] = await outputs('pdf.ocr', [pdf], { language: 'chi_sim', dpi: 180, psm: '6' }, engines)
  const text = (await readFile(recognized, 'utf8')).replace(/\s/g, '')
  assert.match(text, /中文文字识别/)
})
