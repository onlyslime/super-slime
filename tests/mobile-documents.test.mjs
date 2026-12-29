/** All files remain in memory. The independent Word and PDF readers run only in Node. */
import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Document, Packer, Paragraph, HeadingLevel, Table, TableCell, TableRow, TextRun, ExternalHyperlink } from 'docx'
import mammoth from 'mammoth'
import { zipSync, unzipSync } from 'fflate'

const MiB = 1024 ** 2
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(path => join(path, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const text = (name, content) => ({ name, content })
const bytes = (name, value) => ({ name, base64: Buffer.from(value).toString('base64') })
const data = item => Buffer.from(item.base64, 'base64')
const decoded = item => data(item).toString('utf8')
let edgeSession, context, page, sample, contents
const requests = [], errors = [], loaded = new Set(), pdfChunks = new Set()

before(async () => {
  assert.ok(edge, '请安装 Edge 或设置 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/mobile-doc-check/in-memory')
  const bundle = await build({
    entryPoints: ['mobile/plugins/document.ts'], bundle: true, minify: true, write: false, metafile: true,
    platform: 'browser', format: 'esm', target: 'chrome120', charset: 'utf8', splitting: true, outdir,
  })
  const imports = Object.keys(bundle.metafile.inputs)
  assert.equal(imports.some(name => /node_modules\/(?:docx|mammoth|exceljs|jszip)\//.test(name)), false)
  const origin = 'https://super-slime.test/'
  const assets = new Map(bundle.outputFiles.map(file => [origin + relative(outdir, file.path).replaceAll('\\', '/'), file.contents]))
  for (const [name, chunk] of Object.entries(bundle.metafile.outputs)) {
    if (Object.keys(chunk.inputs).some(source => source.startsWith('node_modules/pdf-lib/'))) {
      pdfChunks.add(origin + relative(outdir, resolve(name)).replaceAll('\\', '/'))
    }
  }
  assert.ok(pdfChunks.size)
  edgeSession = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await edgeSession.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-CN', deviceScaleFactor: 2, hasTouch: true,
    isMobile: true, offline: true, permissions: [], serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    // Deliberately omit a page CSP. A parser causing subresource fetches should be visible in requests.
    if (url === origin) return route.fulfill({
      contentType: 'text/html', body: '<meta name="viewport" content="width=device-width"><title>离线文档</title>',
    })
    if (!assets.has(url)) { requests.push(url); return route.abort() }
    loaded.add(url)
    return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(assets.get(url)) })
  })
  page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('不应自动下载'))
  await page.goto(origin)
  await page.evaluate(async () => {
    window.tools = new Map((await import('./document.js')).default.map(tool => [tool.id, tool]))
    window.ran = new Set()
    window.userScript = 0
    window.saveAttempt = () => { throw new Error('不应自动保存') }
    window.showSaveFilePicker = window.saveAttempt
    window.SuperSlimeAndroid = { saveBase64: window.saveAttempt }
  })
  console.log('mobile-documents', edgeSession.version(), 'initial', [...loaded].reduce((n, url) => n + assets.get(url).length, 0),
    'chunks', assets.size, 'bytes', [...assets.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...assets.values()].reduce((n, b) => n + gzipSync(b).length, 0))
  const table = new Table({ rows: [['城市', '温度'], ['杭州', '22°C']].map((row, index) => new TableRow({
    tableHeader: !index, children: row.map(label => new TableCell({ children: [new Paragraph(label)] })),
  })) })
  const doc = new Document({ sections: [{ children: [
    new Paragraph({ text: '中文 周报', heading: HeadingLevel.HEADING_1 }),
    new Paragraph({ children: [
      new TextRun('出发 '), new TextRun({ text: '重点', bold: true }), new TextRun({ text: ' 样例', italics: true }),
      new TextRun({ break: 1, text: '换行 & <原文> 😊' }),
    ] }),
    new Paragraph({ children: [new ExternalHyperlink({
      link: 'https://resource.invalid/secret', children: [new TextRun('显示链接')],
    })] }),
    new Paragraph({ text: '清单', bullet: { level: 0 } }), table,
  ] }] })
  sample = bytes('中文 计划.docx', await Packer.toBuffer(doc))
  contents = unzipSync(data(sample))
})

after(async () => {
  try {
    if (page) {
      await page.waitForTimeout(100)
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.ran.has(id))), [])
      assert.equal(await page.evaluate(() => window.userScript), 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
    }
  } finally {
    await context?.close()
    await edgeSession?.close()
  }
})

async function run(id, inputs, options = {}, controls = {}) {
  return page.evaluate(async ({ id, inputs, options, controls }) => {
    const tool = window.tools.get('document.' + id)
    window.ran.add(tool.id)
    const files = inputs.map(item => new File([
      item.base64 != null ? Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))
        : item.size != null ? new Uint8Array(item.size) : item.content,
    ], item.name))
    const fingerprint = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const initial = await Promise.all(files.map(fingerprint))
    const controller = new AbortController()
    if (controls.before) controller.abort()
    const progress = []
    // Record what the browser actually draws, not what the source parser returns.
    const pages = [], surfaces = new Set(), qualities = []
    let lines = []
    const canvas = HTMLCanvasElement.prototype, painter = CanvasRenderingContext2D.prototype
    const fill = painter.fillText, encode = canvas.toBlob, segmenter = Intl.Segmenter
    if (controls.oldEngine) Intl.Segmenter = undefined
    if (controls.trace) {
      painter.fillText = function (text, x, y, ...rest) {
        const measure = this.measureText(text)
        if (x < 50 || y < 50 || y > this.canvas.height - 50 || x + measure.width > this.canvas.width - 50) {
          throw new Error('正文越过页边距')
        }
        lines.push({ text, x, y, font: this.font, width: measure.width })
        return fill.call(this, text, x, y, ...rest)
      }
      canvas.toBlob = function (callback, ...rest) {
        surfaces.add(this)
        qualities.push(rest[1])
        if (lines.length) pages.push({ width: this.width, height: this.height, lines })
        lines = []
        if (controls.encoderFails) return callback(null)
        if (controls.forceCompression && qualities.length === 1) return callback(new Blob([new Uint8Array(9 * 1024 ** 2)], { type: 'image/jpeg' }))
        if (controls.encoderOversize) return callback(new Blob([new Uint8Array(16 * 1024 ** 2 + 1)], { type: 'image/jpeg' }))
        return encode.call(this, callback, ...rest)
      }
    }
    const serialize = ({ name, blob }) => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onerror = () => reject(reader.error)
      reader.onload = () => resolve({ name, type: blob.type, base64: reader.result.split(',')[1] })
      reader.readAsDataURL(blob)
    })
    try {
      const result = await tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (progress.at(-1) ?? 0) || v > 1) throw new Error('进度错误')
          progress.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (progress[0] !== 0 || progress.at(-1) !== 1) throw new Error('未完成任务进度')
      if (result.html) throw new Error('文档工具不能提供活动网页')
      return { outputs: await Promise.all(result.outputs.map(serialize)), summary: result.summary, text: result.text, pages, surfaces: surfaces.size, qualities }
    } catch (error) {
      return { error: error.message, type: error.name }
    } finally {
      if (controls.oldEngine) Intl.Segmenter = segmenter
      if (controls.trace) {
        painter.fillText = fill
        canvas.toBlob = encode
        for (const surface of surfaces) if (surface.width !== 1 || surface.height !== 1) throw new Error('画布未释放')
      }
      for (const [i, file] of files.entries()) if (await fingerprint(file) !== initial[i]) throw new Error('源文件发生变化')
    }
  }, { id, inputs, options, controls })
}

async function success(id, inputs, options) {
  const result = await run(id, inputs, options)
  assert.ifError(result.error)
  assert.equal(result.outputs.length, inputs.length)
  assert.ok(result.outputs.every(item => item.base64?.length && !inputs.some(input => input.name === item.name)))
  return result
}

async function failure(id, inputs, expected, options = {}) {
  const result = await run(id, inputs, options)
  assert.match(result.error ?? '', expected)
  assert.equal(result.outputs, undefined)
}

const md = text('中文 笔记.md', '# 研究小记\n\n**周一** 与 *同事* 讨论 &amp; 计划\n\n1. 收集样本\n2. 记录结论\n\n> 备注\n\n| 编号 | 名称 |\n| --- | --- |\n| 1 | 测试 |\n\n~~~js\nconst x = 3 < 5\n~~~')
const html = text('中文 网页.html', '<!doctype html><html><head><title>不要收录</title></head><body><h2>晨间摘要</h2><p><strong>摘要</strong> 标题与<br>分行</p></body></html>')
const txt = text('中文 备忘.txt', '纯文本 <b>原样</b> & 中文\n\n下一行')
const docInput = source => bytes('样本 .docx', zipSync(source, { level: 1 }))
const part = name => Buffer.from(contents[name]).toString()
function replace(name, change) {
  return docInput({ ...contents, [name]: Buffer.from(change(part(name))) })
}
async function independent(item) {
  const result = await mammoth.convertToHtml({ buffer: data(item) }, { externalFileAccess: false, includeEmbeddedStyleMap: false })
  return result.value
}

test('真实 Node docx / WebView 提取正文，读取标题、软换行、列表、表格和链接文字', async () => {
  const result = await success('extract', [sample])
  assert.equal(result.outputs[0].name, '中文 计划_正文.txt')
  assert.equal(result.outputs[0].type, 'text/plain;charset=utf-8')
  assert.equal(result.text, decoded(result.outputs[0]))
  assert.match(result.text, /^中文 周报\n出发 重点 样例\n换行 & <原文> 😊\n显示链接\n• 清单\n城市\t温度\n杭州\t22°C/)
  assert.doesNotMatch(result.text, /resource|secret/)
})

test('Markdown 转 Word，独立 Mammoth 解析与手机自身回读，保留文本和基础结构', async () => {
  const [file] = (await success('convert', [md])).outputs
  assert.match(file.type, /wordprocessingml\.document$/)
  assert.equal(file.name, '中文 笔记_转换.docx')
  const result = await independent(file)
  assert.match(result, /<h1>研究小记<\/h1>/)
  assert.match(result, /<strong>周一<\/strong> 与 <em>同事<\/em> 讨论 &amp; 计划/)
  assert.match(result, /<ol><li>收集样本<\/li><li>记录结论<\/li><\/ol>/)
  assert.match(result, /<table>.*编号.*名称.*测试.*<\/table>/)
  const back = await success('extract', [file])
  assert.match(back.text, /1\. 收集样本\n2\. 记录结论\n备注\n编号\t名称\n1\t测试\nconst x = 3 < 5/)
})

test('4 种格式互转 16 种组合，逐一回读，批量处理同名与空格路径', async () => {
  const inputs = [txt, md, html, sample]
  const expected = ['纯文本 <b>原样</b> & 中文', '研究小记', '晨间摘要', '中文 周报']
  for (const target of ['txt', 'html', 'md', 'docx']) {
    const { outputs } = await success('convert', inputs, { target })
    const result = await success('extract', outputs)
    for (const [i, item] of result.outputs.entries()) {
      assert.equal(outputs[i].name.endsWith('.' + target), true)
      assert.ok(decoded(item).includes(expected[i]), target + '/' + i + ' · ' + decoded(item))
      if (target === 'docx') assert.ok((await independent(outputs[i])).includes(expected[i].split(' ')[0]))
    }
  }
  const save = (await success('convert', [txt, txt, text('中文 备忘_转换.txt', '3')], { target: 'txt' })).outputs
  assert.deepEqual(save.map(f => f.name), ['中文 备忘_转换 (2).txt', '中文 备忘_转换 (3).txt', '中文 备忘_转换_转换.txt'])
  assert.equal(decoded(save[0]), txt.content)
})

test('DOCX 转 Markdown 或 HTML，链接文字保留，去除外部 URL，输出为纯静态文件', async () => {
  const [pageOut] = (await success('convert', [sample], { target: 'html' })).outputs
  assert.match(pageOut.type, /text\/html/)
  const webpage = decoded(pageOut)
  assert.match(webpage, /<h1>中文 周报<\/h1>/)
  assert.match(webpage, /<strong>重点<\/strong>/)
  assert.match(webpage, /<table>[\s\S]*<th>城市<\/th>[\s\S]*<td>杭州<\/td>/)
  assert.match(webpage, /default-src 'none'/)
  assert.doesNotMatch(webpage, /resource|href|<a |<img|<script/)
  const [item] = (await success('convert', [sample], { target: 'md' })).outputs
  assert.match(decoded(item), /^# 中文 周报/)
  assert.match(decoded(item), /\| 城市 \| 温度 \|\n\| --- \| --- \|\n\| 杭州 \| 22°C \|/)
  assert.doesNotMatch(decoded(item), /resource|href|<原文>/)
})

test('不依靠页面 CSP，HTML 及 Markdown 图片、样式、媒体与外部链接只留文字', async () => {
  const html = text('网络引用.html', `<!doctype html><html><head>
    <title>内部标题</title><base href="https://resource.invalid/"><link rel="stylesheet" href="theme.css">
    <style>@import url(https://resource.invalid/import.css);p{background:url(https://resource.invalid/pixel.png)}</style>
    <meta http-equiv="refresh" content="0;url=https://resource.invalid/link"></head><body>
    <h1 onclick="window.userScript++">主标题</h1>
    <p style="background-image:url(https://resource.invalid/background.jpg)">你好 <a href="https://resource.invalid/doc">文档</a></p>
    <img src="https://resource.invalid/logo.png" srcset="https://resource.invalid/ad.png 2x" alt="标记">
    <script>window.userScript++</script><input value="字段"><span hidden>隐藏</span>
    <iframe src="https://resource.invalid/frame"></iframe><object data="https://resource.invalid/object"></object>
    <video poster="https://resource.invalid/cover"><source src="https://resource.invalid/movie"></video>
    <svg xmlns="http://www.w3.org/2000/svg"><image href="https://resource.invalid/icon"/></svg>
    <audio src="https://resource.invalid/tone"></audio><template>模板</template>
    <p>&lt;img src=&quot;示例&quot;&gt;</p></body></html>`)
  const markdown = text('图文.md', '## 正文\n\n[说明](https://resource.invalid/external) ![alt](https://resource.invalid/img)\n\n<style>body{color:red}</style>')
  const files = [html, markdown]
  const result = (await success('extract', files)).outputs.map(decoded)
  assert.match(result[0], /主标题\n你好 文档\n标记\n<img src="示例">/)
  assert.match(result[1], /正文\n说明 alt/)
  assert.doesNotMatch(result.join(''), /resource\.invalid|userScript|隐藏|内部标题|模板|字段|color:red/)
  for (const target of ['html', 'md', 'docx']) {
    const converted = (await success('convert', files, { target })).outputs
    for (const item of converted) {
      const body = target === 'docx' ? Object.values(unzipSync(data(item))).map(b => Buffer.from(b).toString()).join('\n') : decoded(item)
      assert.doesNotMatch(body, /resource\.invalid|userScript|<img\b|<iframe|<audio|<object|<svg|<script|<link\b|@import|onclick|url\(/i)
    }
    const back = (await success('extract', converted)).outputs.map(decoded)
    assert.ok(back[0].includes('<img src="示例">'))
  }
  await page.waitForTimeout(120)
  assert.deepEqual(requests, [])
})

test('正文中保留制表符和换行，接受常见编码并拒绝冲突的 BOM', async () => {
  const value = '中文\t温度\r\n下行🌼'
  const gbk = bytes('简体 中文.txt', [0xd6, 0xd0, 0xce, 0xc4])
  const big5 = bytes('繁體 中文.txt', [0xa4, 0xa4, 0xa4, 0xe5])
  const utf16 = bytes('中文 LE.txt', Buffer.from('\ufeff' + value, 'utf16le'))
  const be = bytes('中文 BE.txt', Buffer.from('\ufeff' + value, 'utf16le').swap16())
  const utf8 = text('空 格.TXT', '\ufeff' + value)
  const normalized = value.replace(/\r\n/g, '\n')
  const list = (await success('extract', [gbk, utf16, be, utf8])).outputs.map(decoded)
  assert.deepEqual(list, ['中文', normalized, normalized, normalized])
  for (const [encoding, file, expected] of [
    ['utf16le', utf16, normalized], ['utf16be', be, normalized], ['utf8', utf8, normalized], ['gb18030', gbk, '中文'], ['big5', big5, '中文'],
  ]) {
    const fileOut = (await success('convert', [file], { encoding, target: 'docx' })).outputs
    assert.equal((await success('extract', fileOut)).text, expected)
  }
  await failure('extract', [be], /标记不符/, { encoding: 'utf8' })
  await failure('extract', [gbk], /无法解码/, { encoding: 'utf8' })
  await failure('extract', [bytes('无效.txt', [0x80])], /无法解码/, { encoding: 'utf8' })
  await failure('extract', [text('格式.txt', '\u0000abc')], /控制字符/)
})

test('Word 修订保留插入和域结果，忽略删除内容、隐藏及非正文部分', async () => {
  const doc = replace('word/document.xml', value => value.replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body>
    <w:p><w:del><w:r><w:delText>删除</w:delText></w:r></w:del><w:ins><w:r><w:t>保留</w:t></w:r></w:ins>
    <w:r><w:rPr><w:vanish/></w:rPr><w:t>隐藏</w:t></w:r>
    <w:r><w:instrText>指令</w:instrText></w:r><w:r><w:t>显示值</w:t></w:r></w:p>
    <w:sdt><w:sdtPr/><w:sdtContent><w:p><w:r><w:t>文本控件</w:t><w:tab/><w:t>内容</w:t></w:r></w:p></w:sdtContent></w:sdt>
    </w:body>`))
  const result = await success('extract', [doc])
  assert.equal(result.text, '保留显示值\n文本控件\t内容')
})

test('名字、类型和文件控制，无输入、空文件、旧格式、错误的选项与批次上限', async () => {
  await failure('convert', [], /选择/)
  await failure('extract', Array(7).fill(md), /选择/)
  await failure('convert', [md, text('空白.txt', '')], /空文件/)
  await failure('convert', [text('文档.doc', '旧 Word')], /格式/)
  await failure('convert', [sample], /目标格式/, { target: 'rtf' })
  await failure('extract', [sample], /文本文件编码/, { encoding: 'none' })
  await failure('extract', [text('空.html', '<img src="https://resource.invalid/picture">')], /没有找到/)
  await failure('convert', [{ name: '大.docx', size: 3 * MiB + 1 }], /单个文件/)
  await failure('convert', [{ name: '大.md', size: MiB + 1 }], /1 MB/)
  await failure('convert', Array(3).fill({ name: '大.docx', size: 3 * MiB }), /合计/)
  const item = (await success('convert', [text('1:2?3*.txt', '内容')], { target: 'html' })).outputs[0]
  assert.equal(item.name, '1_2_3__转换.html')
})

test('正文与结构限额，超过 40,000 字符时仅提供文件，防止大结果占用界面', async () => {
  const source = text('较长文本.txt', '分'.repeat(40001))
  const result = await success('extract', [source])
  assert.equal(decoded(result.outputs[0]), source.content)
  assert.equal(result.text, undefined)
  await failure('convert', [text('字数.txt', 'a'.repeat(300001))], /30 万/)
  await failure('convert', [text('行数.txt', 'x\n'.repeat(5000))], /5,000 行/)
  await failure('convert', [text('长行.md', 'a'.repeat(8193))], /Markdown/)
  await failure('convert', [text('大型.md', 'a\n'.repeat(50001))], /Markdown/)
  await failure('convert', [text('深层.html', '<div>'.repeat(50) + '文字' + '</div>'.repeat(50))], /48 层/)
  await failure('convert', [text('内容.html', '<p>段落</p>'.repeat(5001))], /段落超过/)
  await failure('extract', [text('标签.html', '<br>'.repeat(30001))], /标签过多/)
  await failure('extract', [text('格式.html', '文本<b>加粗</b>'.repeat(12001))], /格式片段/)
  await failure('extract', [text('表格.html', '<table><tr>' + '<td>格</td>'.repeat(33) + '</tr></table>')], /32 列/)
  await failure('extract', [text('表格.html', '<table><tr><td><table><tr><td>里</td></tr></table></td></tr></table>')], /嵌套表格/)
  const grid = '<table>' + ('<tr>' + '<td>格</td>'.repeat(16) + '</tr>').repeat(257) + '</table>'
  await failure('extract', [text('表格.html', grid)], /4,096/)
})

test('DOCX 仅接受普通文档，拒绝加密、宏、嵌入对象、非法路径和外部正文', async () => {
  const main = 'word/document.xml'
  const active = replace('[Content_Types].xml', value => value.replace('wordprocessingml.document.main+xml', 'ms-word.document.macroEnabled.main+xml'))
  const external = replace('_rels/.rels', value => value.replace(/Target="\/?word\/document\.xml"/, 'Target="https://resource.invalid/word/document.xml" TargetMode="External"'))
  await failure('convert', [active], /普通 DOCX/)
  await failure('extract', [external], /内置正文/)
  await failure('extract', [replace(main, value => value.replace('<w:body>', '<w:body><w:altChunk/>'))], /普通 DOCX/)
  for (const entry of ['word/vbaProject.bin', 'word/activeX/activeX1.xml', 'word/embeddings/test.dat']) {
    await failure('extract', [docInput({ ...contents, [entry]: Buffer.from('sample') })], /普通 DOCX/)
  }
  await failure('extract', [docInput({ ...contents, '../bad.xml': Buffer.from('sample') })], /路径/)
  const encrypted = Buffer.from(zipSync(contents, { level: 0 }))
  const central = encrypted.indexOf(Buffer.from([80, 75, 1, 2]))
  encrypted[central + 8] |= 1
  await failure('extract', [bytes('包.docx', encrypted)], /加密/)
  await failure('extract', [docInput({ 'word/document.xml': contents[main] })], /缺少 DOCX/)
  await failure('extract', [text('不完整.docx', 'DOCX')], /ZIP/)
})

test('DOCX 内部 XML、大小与条目上限，以及被忽略的图片仍进行 CRC 校验', async () => {
  const main = 'word/document.xml'
  const omit = (pattern, value) => replace(main, xml => xml.replace(pattern, value))
  await failure('convert', [omit('</w:body>', '')], /内部 XML/)
  await failure('convert', [omit('<w:body>', '<!DOCTYPE sample><w:body>')], /文档类型/)
  await failure('convert', [omit('<w:body>', '<?xml-stylesheet href="https://resource.invalid/book.xsl"?><w:body>')], /处理指令/)
  await failure('extract', [omit('<w:body>', '<w:body></w:body><w:body>')], /唯一/)
  await failure('extract', [omit('<w:body>', '<w:body>' + '<w:p/>'.repeat(140000))], /标签过多/)
  await failure('extract', [docInput({ ...contents, [main]: Uint8Array.of(0xff, 0xff) })], /UTF-8/)
  await failure('extract', [docInput({ ...contents, [main]: new Uint8Array(3 * MiB + 1) })], /过大/)
  await failure('extract', [docInput({ ...contents, 'word/media/picture.png': new Uint8Array(10 * MiB) })], /展开体积/)
  const extra = Object.fromEntries(Array.from({ length: 129 }, (_, i) => ['x/' + i + '.xml', Uint8Array.of(1)]))
  await failure('extract', [docInput({ ...contents, ...extra })], /条目/)
  const marker = Buffer.from('仅检验隐藏的图片')
  const bad = Buffer.from(zipSync({ ...contents, 'word/media/a.png': marker }, { level: 0 }))
  const where = bad.indexOf(marker)
  assert.ok(where > 0)
  bad[where] ^= 1
  await failure('convert', [bytes('图.docx', bad)], /CRC/)
})

test('取消发生在开始、校验 Word、生成副本和批量处理之间，随后同一浏览器可正常转换', async () => {
  for (const controls of [{ before: true }, { abortAt: .01 }, { abortAt: .35 }, { abortAt: .50 }, { abortAt: .88 }]) {
    const result = await run('convert', [sample, md], {}, controls)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  const result = await success('convert', [sample, sample], { target: 'docx' })
  assert.match(await independent(result.outputs[1]), /中文 周报/)
})

test('Markdown 保留代码围栏，表格软换行有分隔；打印机配置、表单数据均不转存', async () => {
  const form = '<form><p>未提交信息</p><input type="text" name="邮箱" value="隐私"></form>'
  const table = '<table><tr><th>内容</th></tr><tr><td>中文<br>空格 | 竖线</td></tr></table>'
  const code = '&lt;style&gt;示例&lt;/style&gt;\n  ```\n![代码](example.png)'
  const example = text('导出测试.htm', '<p>正文</p>' + form + table + '<pre><code>' + code + '</code></pre>')
  const files = (await success('convert', [example], { target: 'md' })).outputs
  const body = decoded(files[0])
  assert.doesNotMatch(body, /未提交信息|邮箱|隐私/)
  assert.ok(body.includes('````\n<style>示例</style>\n  ```\n![代码](example.png)\n````'))
  assert.ok(body.includes('中文 空格 \\| 竖线'))
  const back = await success('extract', files)
  assert.ok(back.text.includes('  ```\n![代码](example.png)'))
  const settings = 'word/printerSettings/printerSettings1.bin'
  const doc = docInput({ ...contents, [settings]: Buffer.from('设备信息') })
  const copy = (await success('convert', [doc], { target: 'docx' })).outputs[0]
  assert.ok(!Object.hasOwn(unzipSync(data(copy)), settings))
  assert.match(await independent(copy), /中文 周报/)
})

const pdf = { target: 'pdf' }
const drawn = page => page.lines.map(line => line.text).join('')

async function pdfOutput(inputs, options = {}) {
  const result = await run('convert', inputs, { ...pdf, ...options }, { trace: true })
  assert.ifError(result.error)
  assert.match(result.summary, /图像型 PDF.*不可选择/)
  assert.equal(result.outputs.length, inputs.length)
  assert.equal(result.surfaces, inputs.length, '每份文档只使用一张画布')
  for (const file of result.outputs) {
    assert.match(file.name, /\.pdf$/)
    assert.equal(file.type, 'application/pdf')
    assert.ok(data(file).length < 16 * MiB)
    assert.ok(data(file).subarray(0, 5).equals(Buffer.from('%PDF-')))
  }
  return result
}

// PDF.js independently decodes the finished bytes in Node. Never read font files
// from the system or reuse the encoder's PDF reader to validate its own output.
let readers
async function independentPdf(item, traces, size = [595.28, 841.89]) {
  if (!readers) {
    const previous = process.env.DISABLE_SYSTEM_FONTS_LOAD
    try {
      process.env.DISABLE_SYSTEM_FONTS_LOAD = '1'
      readers = { ...await import('@napi-rs/canvas'), ...await import('pdfjs-dist/legacy/build/pdf.mjs') }
    } finally {
      if (previous === undefined) delete process.env.DISABLE_SYSTEM_FONTS_LOAD
      else process.env.DISABLE_SYSTEM_FONTS_LOAD = previous
    }
  }
  const { getDocument, createCanvas, OPS } = readers
  const task = getDocument({
    data: new Uint8Array(data(item)), useSystemFonts: false, useWorkerFetch: false, useWasm: false, stopAtErrors: true, verbosity: 0,
  })
  try {
    const doc = await task.promise
    assert.equal(doc.numPages, traces.length)
    for (let i = 0; i < doc.numPages; ++i) {
      const p = await doc.getPage(i + 1)
      const viewport = p.getViewport({ scale: 1 })
      const { width, height } = viewport
      assert.ok(Math.abs(width - size[0]) < .1 && Math.abs(height - size[1]) < .1)
      assert.equal(traces[i].width, Math.round(width * 2))
      assert.equal(traces[i].height, Math.round(height * 2))
      const canvas = createCanvas(Math.ceil(width), Math.ceil(height))
      try {
        const ops = await p.getOperatorList()
        assert.equal(ops.fnArray.filter(op => op === OPS.paintImageXObject).length, 1)
        assert.equal((await p.getTextContent()).items.length, 0)
        assert.equal((await p.getAnnotations()).length, 0)
        await p.render({ canvas, viewport, background: '#fff' }).promise
        const { data: rgba } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
        let pixels = 0
        for (let j = 0; j < rgba.length; j += 4) {
          if (rgba[j] > 190) continue
          const x = j / 4 % canvas.width, y = Math.floor(j / 4 / canvas.width)
          if (x < 24 || x > width - 24 || y < 24 || y > height - 24) assert.fail('页边距异常')
          pixels++
        }
        assert.ok(pixels > 5, '第 ' + (i + 1) + ' 页意外空白')
      } finally {
        canvas.width = canvas.height = 1
        p.cleanup()
      }
    }
  } finally {
    await task.destroy()
  }
}

test('四种输入首用 PDF 时才加载 pdf-lib，独立渲染四份成品并确认无文字层、无链接', async () => {
  assert.equal([...pdfChunks].some(file => loaded.has(file)), false)
  const fields = await page.evaluate(() => window.tools.get('document.convert').fields)
  assert.equal(fields.find(f => f.key === 'target').default, 'docx')
  for (const key of ['paper', 'orientation']) {
    assert.deepEqual(fields.find(f => f.key === key).showIf, { key: 'target', value: 'pdf' })
  }
  const { outputs, pages } = await pdfOutput([md, html, txt, sample])
  assert.equal([...pdfChunks].some(file => loaded.has(file)), true)
  assert.equal(pages.length, 4)
  assert.deepEqual(outputs.map(item => item.name), ['中文 笔记_转换.pdf', '中文 网页_转换.pdf', '中文 备忘_转换.pdf', '中文 计划_转换.pdf'])
  assert.match(drawn(pages[0]), /研究小记.*周一.*同事.*1\. 收集样本2\. 记录结论.*备注.*编号名称1测试.*const x = 3 < 5/)
  assert.match(drawn(pages[1]), /^晨间摘要摘要 标题与分行$/)
  assert.equal(drawn(pages[2]), '纯文本 <b>原样</b> & 中文下一行')
  assert.match(drawn(pages[3]), /中文 周报出发 重点 样例换行 & <原文> 😊显示链接• 清单城市温度杭州22°C/)
  assert.doesNotMatch(pages.map(drawn).join(''), /resource|secret|不要收录/)
  assert.match(pages[3].lines.find(line => line.text === '重点').font, /700|bold/)
  assert.match(pages[3].lines.find(line => line.text.includes('样例')).font, /italic/)
  for (const [i, output] of outputs.entries()) await independentPdf(output, [pages[i]])
  console.log('PDF samples', outputs.map(file => data(file).length))
})

test('中文、长英文词、组合音标与表情跨页，逐字对照并回读横向 Letter', async () => {
  const textPart = '中文换行长段落。'.repeat(180)
  const emoji = '👩‍💻'
  const english = 'a\u0301BCDEF'.repeat(260)
  const source = textPart + english + emoji.repeat(600) + '结束锚点'
  const { outputs, pages } = await pdfOutput([text('多页 批注.txt', source)], { paper: 'letter', orientation: 'landscape' })
  assert.ok(pages.length > 1)
  assert.equal(pages.map(drawn).join(''), source)
  for (const line of pages.flatMap(p => p.lines)) {
    assert.ok(line.text.isWellFormed())
    assert.doesNotMatch(line.text, /^[\u0301\u200d💻]|[👩\u200d]$/u)
  }
  await independentPdf(outputs[0], pages, [792, 612])
})

test('TXT 换页符与 Word 分页，重复分页和多余空行不产生空白页', async () => {
  const plain = text('分节.txt', '\n'.repeat(90) + '\f开头\f\f中段' + '\n'.repeat(90) + '结尾\f\n' + '\n'.repeat(90))
  const copy = await pdfOutput([plain])
  assert.deepEqual(copy.pages.map(drawn), ['开头', '中段', '结尾'])
  await independentPdf(copy.outputs[0], copy.pages)
  await failure('convert', [plain], /控制字符/, { target: 'docx' })
  const explicit = replace('word/document.xml', xml => xml.replace(/<w:body>[\s\S]*?<\/w:body>/, [
    '<w:body><w:p><w:r><w:t>前言</w:t><w:br w:type="page"/><w:t>正文</w:t></w:r></w:p>',
    '<w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>结语</w:t></w:r></w:p></w:body>',
  ].join('')))
  const word = await pdfOutput([explicit])
  assert.deepEqual(word.pages.map(drawn), ['前言', '正文', '结语'])
  await independentPdf(word.outputs[0], word.pages)
  assert.equal((await success('extract', [explicit])).text, '前言\n正文\n结语')
})

test('完整表格跨页，重复表头，单行超过整页时各列按行号续接且正文不丢不重', async () => {
  const long = '甲乙丙丁'.repeat(1250) + '长行末尾'
  const rows = Array.from({ length: 70 }, (_, i) => [String(i + 1), i === 8 ? long : '舟山页面第' + (i + 1) + '项'])
  const table = '<table><tr><th>编号</th><th>说明</th></tr>' +
    rows.map(([a, b]) => '<tr><td>' + a + '</td><td>' + b + '</td></tr>').join('') + '</table>'
  const { outputs, pages } = await pdfOutput([text('跨页 表格.html', table)])
  assert.ok(pages.length >= 4)
  for (const record of pages) {
    assert.match(drawn(record), /^编号说明.+/)
    assert.ok(record.lines.filter(r => r.text === '编号').length === 1)
    assert.ok(record.lines.filter(r => r.x < record.lines[1].x).every(r => r.x + r.width < record.lines[1].x))
  }
  assert.equal(pages.map(drawn).join('').replaceAll('编号说明', ''), rows.flat().join(''))
  await independentPdf(outputs[0], pages)
  const before = '<p>上一段</p>'.repeat(34)
  const small = '<table><tr><th>抬头</th></tr><tr><td>行一</td></tr></table>'
  const atEnd = await pdfOutput([text('避免孤立表头.html', before + small)])
  assert.deepEqual(atEnd.pages.map(drawn), ['上一段'.repeat(34), '抬头行一'])
  await independentPdf(atEnd.outputs[0], atEnd.pages)
})

test('标题、单位、中文标点不拆分，代码保留缩进，HTML 图片和脚本无法发起外部请求', async () => {
  const sentence = '阅读《周报》，今天温度 -24℃。'
  const html = '<h1>资料</h1><p>' + sentence.repeat(10) + '</p>' +
    '<pre>  const x=42;\n\treturn x;</pre><p>说明：<img src="https://resource.invalid/secret" alt="替代文字"></p>' +
    '<script>window.userScript++</script><iframe src="https://resource.invalid/iframe"></iframe>'
  const { outputs, pages } = await pdfOutput([text('来源 .html', html)])
  assert.equal(drawn(pages[0]), '资料' + sentence.repeat(10) + '  const x=42;    return x;说明：替代文字')
  assert.equal(pages.length, 1)
  for (const { text: value } of pages[0].lines) {
    assert.doesNotMatch(value, /^[，。》℃]|[《-]$/u)
  }
  await independentPdf(outputs[0], pages)
})

test('表格过宽提示横向，超高表头或超出纸张容纳极限时明确报错', async () => {
  const wide = cols => text('宽表.html', '<table><tr>' + '<td>字段</td>'.repeat(cols) + '</tr></table>')
  const tooHigh = text('表头过高.htm', '<table><tr><th>' + '内容<br>'.repeat(60) + '</th></tr><tr><td>记录</td></tr></table>')
  await failure('convert', [wide(14)], /13 列/, pdf)
  await failure('convert', [wide(20)], /19 列/, { ...pdf, orientation: 'landscape' })
  await failure('convert', [tooHigh], /表头过高/, pdf)
  const result = await pdfOutput([wide(14)], { orientation: 'landscape' })
  assert.equal(drawn(result.pages[0]), '字段'.repeat(14))
  await independentPdf(result.outputs[0], result.pages, [841.89, 595.28])
})

test('PDF 正文、页数和编码体积超限全部拒绝，不返回半个批次，普通转换不受影响', async () => {
  const tooLong = text('很多字.txt', '长'.repeat(60001))
  const tooMany = text('很多页.txt', '页\f'.repeat(49))
  await failure('convert', [text('普通.txt', '记录'), tooLong], /6 万字符/, pdf)
  await failure('convert', [tooMany], /48 页/, pdf)
  await failure('convert', [text('不可见.txt', '\u200b\u200c\ufeff\u2800\u3164')], /可见文字/, pdf)
  await failure('convert', [text('组合.txt', 'A' + '\u0301'.repeat(500))], /组合字符过长/, pdf)
  await failure('convert', [txt], /页面方向/, { ...pdf, orientation: 'upward' })
  await failure('convert', [txt], /纸张/, { ...pdf, paper: 'a1' })
  const big = await run('convert', [txt], pdf, { trace: true, encoderOversize: true })
  assert.match(big.error, /16 MB/)
  assert.equal(big.outputs, undefined)
  const dense = await run('convert', [text('两页.txt', '第一页\f第二页')], pdf, { trace: true, forceCompression: true })
  assert.ifError(dense.error)
  assert.deepEqual(dense.qualities, [.9, .82, .9])
  await independentPdf(dense.outputs[0], dense.pages)
  const ordinary = await success('convert', [tooLong], { target: 'txt', paper: 'ignored' })
  assert.equal(decoded(ordinary.outputs[0]), tooLong.content)
})

test('画布编码失败、缺少文字分段、用户取消时明确失败，释放画布后可重试', async () => {
  const several = text('取消后重试.txt', '甲文\f乙文\f丙文')
  const aborted = await run('convert', [several], pdf, { trace: true, abortAt: .89 })
  assert.equal(aborted.type, 'AbortError')
  assert.equal(aborted.outputs, undefined)
  const noCodec = await run('convert', [several], pdf, { trace: true, encoderFails: true })
  assert.match(noCodec.error, /无法压缩页面/)
  assert.equal(noCodec.outputs, undefined)
  const noBrowser = await run('convert', [several], pdf, { oldEngine: true })
  assert.match(noBrowser.error, /Android System WebView/)
  assert.equal(noBrowser.outputs, undefined)
  const retry = await pdfOutput([several])
  assert.deepEqual(retry.pages.map(drawn), ['甲文', '乙文', '丙文'])
  await independentPdf(retry.outputs[0], retry.pages)
})

test('Android 同款 UMD 按需接口，原有路径离线，48 页临界成品全部回读', async () => {
  const built = await build({
    entryPoints: ['mobile/plugins/document.ts'], bundle: true, minify: true, write: false,
    platform: 'browser', format: 'iife', target: 'chrome120', charset: 'utf8', globalName: 'Office',
    plugins: [{ name: 'local-pdf-lib', setup(b) {
      b.onResolve({ filter: /^pdf-lib$/ }, () => ({ path: 'pdf-lib', namespace: 'vendor' }))
      b.onLoad({ filter: /.*/, namespace: 'vendor' }, () => ({ contents: 'module.exports = globalThis.__slimeVendor("pdf-lib")' }))
    } }],
  })
  const single = await context.newPage()
  try {
    single.on('pageerror', e => errors.push(e.message))
    await single.goto('https://super-slime.test/')
    await single.addScriptTag({ content: built.outputFiles[0].text })
    const calls = await single.evaluate(async () => {
      window.modules = []
      window.__slimeVendor = name => {
        window.modules.push(name)
        if (!window.PDFLib || name !== 'pdf-lib') throw new Error('未准备依赖')
        return window.PDFLib
      }
      window.invoke = async (index, target, source = '中文材料') => Office.default[index].run({
        files: [new File([source], '本地 测试.txt')], text: '', options: { target }, progress() {}, signal: new AbortController().signal,
      })
      for (const target of ['docx', 'md', 'txt', 'html']) {
        if (!(await window.invoke(0, target)).outputs[0].blob.size) throw new Error('转换失败')
      }
      if (!(await window.invoke(1, 'pdf')).text) throw new Error('提取失败')
      return window.modules
    })
    assert.deepEqual(calls, [])
    await single.addScriptTag({ content: readFileSync('node_modules/pdf-lib/dist/pdf-lib.min.js', 'utf8') })
    const result = await single.evaluate(async () => {
      const source = Array.from({ length: 48 }, (_, i) => '第 ' + (i + 1) + ' 页中文记录').join('\f')
      const { outputs } = await window.invoke(0, 'pdf', source)
      const uri = await new Promise(resolve => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.readAsDataURL(outputs[0].blob)
      })
      return { modules: window.modules, base64: uri.split(',')[1] }
    })
    assert.deepEqual(result.modules, ['pdf-lib'])
    await independentPdf(result, Array.from({ length: 48 }, () => ({ width: 1191, height: 1684 })))
    console.log('Android vendor simulation', built.outputFiles[0].contents.length, gzipSync(built.outputFiles[0].contents).length,
      '48 pages', data(result).length)
  } finally {
    await single.close()
  }
})
