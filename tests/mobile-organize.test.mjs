/** Direct registration tests in an isolated, offline browser. All samples stay in memory. */
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { fromBufferPromise } from 'yauzl'

const MiB = 1024 ** 2
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
let browser, page, context
const requests = [], errors = []

before(async () => {
  assert.ok(edge, '请安装 Edge，或指定 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/organize-memory')
  const bundled = await build({
    entryPoints: ['mobile/plugins/organize.ts', 'mobile/plugins/files.ts'], bundle: true, minify: true, write: false, metafile: true,
    platform: 'browser', format: 'esm', target: 'chrome120', charset: 'utf8', splitting: true, outdir,
  })
  const origin = 'https://super-slime.test/'
  const files = new Map(bundled.outputFiles.map(item => [origin + relative(outdir, item.path).replaceAll('\\', '/'), item.contents]))
  const loaded = new Set()
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: [],
    isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><title>离线文件工具</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'" },
    })
    if (!files.has(url)) { requests.push(url); return route.abort() }
    loaded.add(url)
    return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(files.get(url)) })
  })
  page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('不应自动下载'))
  await page.goto(origin)
  await page.evaluate(async () => {
    window.tools = new Map((await import('./organize.js')).default.map(tool => [tool.id, tool]))
    window.unzip = (await import('./files.js')).default.find(tool => tool.id === 'file.unzip')
    window.ran = new Set()
    window.saved = []
    window.slimeSaved = () => { throw new Error('不能自动保存') }
    window.SuperSlimeAndroid = { saveBase64: window.slimeSaved, beginSave: window.slimeSaved }
    window.showDirectoryPicker = window.showOpenFilePicker = window.showSaveFilePicker = window.slimeSaved
  })
  assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].sort()), ['file.classify', 'file.search', 'file.similar'])
  console.log('mobile-organize', browser.version(), 'initial', [...loaded].reduce((sum, url) => sum + files.get(url).length, 0),
    'chunks', files.size, 'bytes', [...files.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...files.values()].reduce((n, b) => n + gzipSync(b).length, 0))
})

after(async () => {
  try {
    if (page) {
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.ran.has(id))), [])
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
    }
  } finally {
    await context?.close()
    await browser?.close()
  }
})

const text = (name, content) => ({ name, content })
const binary = (name, bytes) => ({ name, base64: Buffer.from(bytes).toString('base64') })
const file = text('中文 空格.txt', '明天见\nsuper-slime')
const other = text('第二 份.md', 'Hello\nworld\n')
const data = output => Buffer.from(output.base64, 'base64')
const hash = raw => createHash('sha256').update(raw).digest('hex')

async function run(id, inputs = [], options = {}, controls = {}) {
  return page.evaluate(async ({ id, inputs, options, controls }) => {
    const tool = id === 'unzip' ? window.unzip : window.tools.get('file.' + id)
    const files = inputs.map(item => {
      if (item.saved != null) {
        const saved = window.saved[item.saved]
        return new File([saved.blob], saved.name)
      }
      const body = item.base64 != null ? Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))
        : item.size != null ? new Uint8Array(item.size) : item.content
      const file = new File([body], item.name, { lastModified: item.date ?? Date.UTC(2026, 4, 10), type: item.type ?? '' })
      if (item.virtual != null) {
        Object.defineProperty(file, 'size', { value: item.virtual })
        for (const method of ['text', 'arrayBuffer', 'stream', 'slice']) {
          file[method] = () => { throw new Error('不应读取内容') }
        }
      }
      return file
    })
    const digest = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))]
      .map(byte => byte.toString(16).padStart(2, '0')).join('')
    const before = await Promise.all(files.map((f, i) => inputs[i].virtual != null ? '' : digest(f)))
    const fractions = [], controller = new AbortController()
    let timer, bytesRead = 0
    if (controls.chunks) {
      for (const file of files) {
        const slice = file.slice.bind(file)
        file.slice = (from, to, type) => {
          if (to - from > 256 * 1024 || from < 0 || to > file.size) throw new Error('读取超出分块边界')
          bytesRead += to - from
          return slice(from, to, type)
        }
        file.arrayBuffer = () => { throw new Error('打包不得整体载入文件') }
      }
    }
    if (controls.before) controller.abort()
    try {
      const result = await tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (v < (fractions.at(-1) ?? 0) || v > 1 || !Number.isFinite(v)) throw new Error('任务进度有误')
          fractions.push(v)
          if (v >= controls.abort) controller.abort()
          if (v >= controls.timer && !timer) timer = setTimeout(() => controller.abort(), 0)
        },
      })
      if (fractions[0] !== 0 || fractions.at(-1) !== 1) throw new Error('进度不完整')
      const outputs = []
      window.saved = result.outputs ?? []
      for (const { name, blob } of window.saved) {
        if (!(blob instanceof Blob) || blob.size > 32 * 1024 ** 2) throw new Error('不符合输出约定')
        const row = { name, size: blob.size, type: blob.type, hash: await digest(blob) }
        if (blob.size < 256000) row.base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
        outputs.push(row)
      }
      window.ran.add(tool.id)
      return { ...result, outputs, fractions, bytesRead }
    } finally {
      clearTimeout(timer)
      if (controls.chunks) {
        for (const file of files) { delete file.slice; delete file.arrayBuffer }
      }
      const after = await Promise.all(files.map((f, i) => inputs[i].virtual != null ? '' : digest(f)))
      if (before.join() !== after.join()) throw new Error('源文件发生变化')
    }
  }, { id, inputs, options, controls })
}

async function unpack(buffer) {
  const reader = await fromBufferPromise(buffer, { autoClose: false, validateEntrySizes: true })
  const rows = []
  try {
    for await (const entry of reader.eachEntry()) {
      const stream = await reader.openReadStreamPromise(entry)
      const parts = []
      for await (const chunk of stream) parts.push(chunk)
      rows.push({ name: entry.fileName, method: entry.compressionMethod, content: Buffer.concat(parts), date: entry.getLastModDate() })
    }
    return rows
  } finally { reader.close() }
}

const meta = (name, virtual = 0, date) => ({ name, virtual, date })
const order = result => result.table.rows.map(row => row[0])
const body = { mode: 'text' }

test('file.search 只读元数据，筛选中文、空格、全角、末段扩展名与大小上下限', async () => {
  const inputs = [
    meta('中文 计划２.DOCX', 512), meta('中文 计划10.pdf', 1024), meta('中文 计划2.pdf', 1025),
    meta('中文 计划２.Docx', 511), meta('中文 备忘.PDF', 824), meta('中文 计划2.xls', 725),
    meta('.env', 8), meta('包.tar.GZ', 16), meta('README', 0), meta('大对象.MOV', 23 * 1024 ** 3),
  ]
  const result = await run('search', inputs, { query: '中文 计划', ext: '.docx，PDF', minKiB: .5, maxKiB: 1, sort: 'size' })
  assert.deepEqual(order(result), [2, 1])
  assert.deepEqual(result.table.rows[1], [1, '中文 计划２.DOCX', '512 B', 512, 'docx', '2026-05'])
  assert.deepEqual(order(await run('search', inputs, { query: '2', sort: 'name' })).sort(), [1, 3, 4, 6])
  assert.deepEqual(order(await run('search', inputs, { ext: 'gz、无扩展名' })), [7, 8, 9])
  assert.deepEqual(order(await run('search', inputs, { minKiB: 1024 ** 2 })), [10])
  assert.deepEqual(order(await run('search', inputs, { ext: 'txt' })), [])
  assert.match((await run('search', inputs)).summary, /10 份符合条件/)
  assert.equal(result.outputs.length, 0)
})

test('file.search 按字面搜索，英文大小写、中文路径同名与数字自然排序', async () => {
  const files = [meta('[1]+A10.txt'), meta('[1]+A2.txt'), meta('[1]+a3.md'), meta('[1]+a3.md')]
  assert.deepEqual(order(await run('search', files, { query: '[1]+a' })), [1, 2, 3, 4])
  assert.deepEqual(order(await run('search', files, { query: '[1]+a', matchCase: true })), [3, 4])
  assert.deepEqual(order(await run('search', files, { query: 'A', matchCase: true, sort: 'name' })), [2, 1])
  assert.deepEqual(order(await run('search', files, { query: '.*' })), [])
  await assert.rejects(run('search', files, { maxKiB: 1, minKiB: 2 }), /最大体积/)
  await assert.rejects(run('search', files, { ext: '../bad' }), /扩展名/)
  await assert.rejects(run('search', files, { ext: '，；' }), /扩展名/)
  await assert.rejects(run('search', files, { query: '字'.repeat(513) }), /文件名/)
  await assert.rejects(run('search', [meta('错误大小', -1)]), /读取文件大小/)
})

test('file.similar 主名双向匹配，忽略后缀，保留原序号，参考文件与阈值生效', async () => {
  const items = [
    meta('项目预算书 03.xlsx', 5 * 1024 ** 3), meta('项目预算书 02.pdf'),
    meta('项目预算书 02.XLSX'), meta('无关音乐.mp3'), meta('项目预算书 02.pdf'),
  ]
  const result = await run('similar', items, { reference: 2 })
  assert.deepEqual(order(result), [3, 5, 1])
  assert.equal(result.table.rows[0][2], '100.0%')
  assert.equal(result.table.rows[1][2], '100.0%')
  assert.notEqual(result.table.rows[2][2], '100.0%')
  assert.match(result.summary, /第 2 份.*3 份匹配/)
  const pair = [meta('报告1.pdf'), meta('报告2.docx')]
  assert.deepEqual(order(await run('similar', pair, { threshold: '0.2' })), [])
  assert.deepEqual(order(await run('similar', pair, { threshold: '0.35' })), [2])
  const prefix = await run('similar', [meta('计划.txt'), meta('2026计划终版.txt')], { threshold: '0.55' })
  assert.equal(prefix.table.rows.length, 1)
  assert.notEqual(prefix.table.rows[0][2], '100.0%')
  const swapped = await run('similar', [meta('计划.txt'), meta('2026计划终版.txt')], { threshold: '0.55', reference: 2 })
  assert.equal(swapped.table.rows[0][2], prefix.table.rows[0][2])
})

test('file.similar 短文本忽略大小写和空格，按 Unicode 码点比较并支持 BOM、GB18030、换行', async () => {
  const ref = text('版本１.txt', 'A\nB 今天😀')
  const normalized = binary('另一 份.md', Buffer.from('\ufeffab今 天😀', 'utf16le'))
  const different = text('改动.csv', 'A B\n今天😀！')
  const partial = text('轻微修改.json', 'A B 今天😊')
  const attempt = await run('similar', [different, ref, normalized, partial, other], { ...body, reference: 2 })
  assert.deepEqual(order(attempt), [3, 1, 4])
  assert.deepEqual(attempt.table.rows.map(r => r[2]), ['100.0%', '90.9%', '80.0%'])
  assert.doesNotMatch(JSON.stringify(attempt), /今天|超限|跳过/)
  const gb = binary('编码一.txt', [0xd6, 0xd0, 0xce, 0xc4])
  assert.deepEqual(order(await run('similar', [gb, text('编码二.txt', '中文')], body)), [2])
  await assert.rejects(run('similar', [normalized, ref], { ...body, from: 'utf8' }), /BOM/)
})

test('file.similar 跳过非文本、编码异常、空内容、体积和差异超限项，报告原因', async () => {
  const data = [
    text('原件.txt', 'a'.repeat(640)), text('相同.md', 'A'.repeat(640)), text('不同.txt', 'b'.repeat(640)),
    meta('过大.txt', 65537), meta('图片.png', 5000), text('空行.txt', '\t\n '), text('空白.md', ''),
    binary('控制.txt', [0, 1, 2]), binary('坏编码.txt', [255]),
  ]
  const result = await run('similar', data, { ...body, from: 'utf8' })
  assert.deepEqual(order(result), [2])
  assert.match(result.summary, /跳过 6 份不可用文本.*1 份比较超限/)
  await assert.rejects(run('similar', [meta('过大.txt', 65537), file], body), /64 KB/)
  await assert.rejects(run('similar', [meta('图片.png', 5000), file], body), /普通文本/)
  await assert.rejects(run('similar', [text('空白.txt', '  \n'), file], body), /为空/)
  const full = text('64KB.txt', 'a'.repeat(65536))
  assert.deepEqual(order(await run('similar', [full, full], body)), [2])
})

test('file.classify 按类型生成单份 ZIP，独立 yauzl 与应用解压均可回读，同名、空格、空文件原样保存', async () => {
  const files = [
    file, text('中文 空格.TXT', '下一版'), binary('一张图.JPEG', [255, 216, 255, 217]),
    text('电影.MP4', '视频内容'), text('音频.M4A', '录音'), text('分类整理.zip', '已压缩'),
    text('数据.json', '{"中文":1}'), text('没有扩展名', ''),
  ]
  const names = ['文档/中文 空格.txt', '文档/中文 空格 (2).TXT', '图片/一张图.JPEG', '视频/电影.MP4',
    '音频/音频.M4A', '压缩包/分类整理.zip', '代码与数据/数据.json', '其他/没有扩展名']
  for (const level of ['1', '6', '0']) {
    const z = await run('classify', files, { level })
    assert.equal(z.outputs.length, 1)
    assert.equal(z.outputs[0].name, '分类整理 (2).zip')
    assert.equal(z.outputs[0].type, 'application/zip')
    assert.match(z.summary, /8 份文件.*7 个分类/)
    assert.deepEqual(z.table.rows.map(row => row[2]), names)
    const entries = await unpack(data(z.outputs[0]))
    assert.deepEqual(entries.map(e => e.name), names)
    const back = await run('unzip', [{ saved: 0 }])
    assert.equal(back.outputs.length, files.length)
    for (const [i, f] of files.entries()) {
      const source = f.content == null ? data(f) : Buffer.from(f.content)
      assert.equal(entries[i].method, level === '0' ? 0 : 8)
      assert.deepEqual(entries[i].content, source)
      assert.equal(back.outputs[i].hash, hash(source))
    }
  }
})

test('file.classify 边界批次 64 份共 28 MB，验证按块读取、定时取消、文件名编号和两条独立回读路径', async () => {
  const length = 448 * 1024
  const inputs = Array.from({ length: 64 }, () => ({ name: '同名 数据.bin', size: length }))
  await assert.rejects(run('classify', inputs.slice(0, 8), {}, { timer: .01, chunks: true }), /AbortError|aborted/i)
  const result = await run('classify', inputs, { mode: 'extension' }, { chunks: true })
  assert.equal(result.outputs.length, 1)
  assert.equal(result.bytesRead, 28 * MiB)
  assert.ok(result.fractions.length >= 128)
  const entries = await unpack(data(result.outputs[0]))
  const expected = hash(Buffer.alloc(length))
  assert.equal(entries.length, 64)
  assert.equal(new Set(entries.map(e => e.name)).size, 64)
  assert.equal(entries.at(-1).name, '格式_bin/同名 数据 (64).bin')
  assert.ok(entries.every(e => e.content.length === length && hash(e.content) === expected))
  const readBack = await run('unzip', [{ saved: 0 }])
  assert.equal(readBack.outputs.length, 64)
  assert.ok(readBack.outputs.every(o => o.size === length && o.hash === expected))
})

test('file.classify 扩展名归一化、点文件、保留名与多字节重名，ZIP 只允许一层安全目录', async () => {
  const long = '会议记录'.repeat(60)
  const inputs = [
    text('中文 空格.TXT', 'a'), text('中文 空格.txt', 'b'), text('压缩包.TAR.GZ', 'c'),
    text('.env', 'd'), text('CON.txt', 'e'), text('a/b\\c:01.txt', 'f'),
    text(long + 'A.md', 'g'), text(long + 'B.md', 'h'), text('__proto__', 'i'), text('e\u0301.TXT', 'j'),
    text('é.txt', 'k'), text('一个.不合法:后缀', 'l'), text('同名.ＰＤＦ', 'm'),
  ]
  const zip = await run('classify', inputs, { mode: 'extension', name: '计划 归档.zip' })
  assert.equal(zip.outputs[0].name, '计划 归档.zip')
  const entries = await unpack(data(zip.outputs[0]))
  const names = entries.map(e => e.name)
  assert.equal(new Set(names.map(n => n.toLowerCase())).size, entries.length)
  assert.deepEqual(names.slice(0, 6), ['格式_txt/中文 空格.TXT', '格式_txt/中文 空格 (2).txt',
    '格式_gz/压缩包.TAR.GZ', '无扩展名/.env', '格式_txt/_CON.txt', '格式_txt/a_b_c_01.txt'])
  assert.match(names[7], / \(2\)\.md$/)
  assert.deepEqual(names.slice(8), ['无扩展名/___proto__', '格式_txt/é.TXT', '格式_txt/é (2).txt', '特殊扩展名/一个.不合法_后缀', '格式_pdf/同名.ＰＤＦ'])
  for (const [i, entry] of entries.entries()) {
    const parts = entry.name.split('/')
    assert.equal(parts.length, 2)
    assert.ok(parts.every(s => s && s !== '..' && s !== '.' && Buffer.byteLength(s) <= 255))
    assert.deepEqual(entry.content, Buffer.from(inputs[i].content))
  }
  const check = await run('unzip', [{ saved: 0 }])
  assert.deepEqual(check.outputs.map(entry => entry.hash), inputs.map(f => hash(f.content)))
  await assert.rejects(run('classify', [text('文字／目录.txt', 'x')]), /调整文件名/)
})

test('file.classify 修改时间按设备本地月份归档，不同月份同名不重命名，未知日期独立列出', async () => {
  const original = text('交接 笔记.md', '这是原件')
  const source = [
    { ...original, date: Date.UTC(2024, 11, 31, 15, 59, 59) }, { ...original, date: Date.UTC(2024, 11, 31, 16) },
    { ...original, date: Date.UTC(2025, 0, 1) }, { ...original, date: 0 },
  ]
  const zip = await run('classify', source, { mode: 'month' })
  const results = await unpack(data(zip.outputs[0]))
  assert.deepEqual(results.map(r => r.name), [
    '2024-12/交接 笔记.md', '2025-01/交接 笔记.md', '2025-01/交接 笔记 (2).md', '日期未知/交接 笔记.md',
  ])
  assert.deepEqual(results.slice(0, 3).map(r => [r.date.getFullYear(), r.date.getMonth(), r.date.getDate(), r.date.getHours()]),
    [[2024, 11, 31, 23], [2025, 0, 1, 0], [2025, 0, 1, 8]])
  assert.deepEqual(order(zip), [1, 2, 3, 4])
})

test('拒绝空输入、错误选项、非法参考序号和超量批次', async () => {
  for (const id of ['search', 'similar', 'classify']) await assert.rejects(run(id), /请选择/)
  await assert.rejects(run('similar', [file]), /2 至 64/)
  await assert.rejects(run('similar', [file, other], { reference: 3 }), /参考文件序号/)
  await assert.rejects(run('similar', [file, other], { threshold: '0.5' }), /匹配范围/)
  await assert.rejects(run('similar', [file, other], { mode: 'any' }), /比较方式/)
  await assert.rejects(run('classify', [file], { mode: '../' }), /分类依据/)
  await assert.rejects(run('classify', [file], { name: '' }), /压缩包名称/)
  await assert.rejects(run('classify', [meta('超限.txt', 28 * MiB + 1)]), /28 MB/)
  const many = Array(257).fill(meta('重复项', 1))
  await assert.rejects(run('search', many), /256/)
  await assert.rejects(run('classify', many.slice(0, 65)), /64/)
  await assert.rejects(run('similar', many.slice(0, 65)), /64/)
  assert.equal((await run('search', many.slice(0, 256))).table.rows.length, 256)
})

test('所有工具取消后可继续，ZIP 中途停止，短文本比较和筛选均不残留结果', async () => {
  for (const [id, files, options] of [
    ['search', Array(100).fill(file), {}],
    ['similar', Array(25).fill(file), {}],
    ['similar', Array(12).fill(file), body],
    ['classify', [{ name: '分块大文件.txt', size: 3 * MiB }], {}],
  ]) {
    await assert.rejects(run(id, files, options, { before: true }), /AbortError|aborted/i)
    await assert.rejects(run(id, files, options, { abort: .28 }), /AbortError|aborted/i)
    const retry = await run(id, files, options)
    assert.ok(retry.table.rows.length)
    assert.ok(retry.fractions.length > 3)
    if (id === 'classify') {
      const entries = await unpack(data(retry.outputs[0]))
      assert.equal(entries[0].content.length, 3 * MiB)
      assert.equal(hash(entries[0].content), hash(Buffer.alloc(3 * MiB)))
    }
  }
})
