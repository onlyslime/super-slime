/** Real WASM and PDF.js workers. Only locally generated test cards are recognized. */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { PDFDocument } from 'pdf-lib'

const host = 'https://appassets.androidplatform.net/index.html'
const cache = resolve('.cache/mobile-ocr')
const path = join(cache, '离线 识别-' + randomUUID() + '.html')
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(p => join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(p => p && existsSync(p))
const files = {
  core: 'tesseract.js-core/tesseract-core-simd-lstm.js',
  wasm: 'tesseract.js-core/tesseract-core-simd-lstm.wasm',
  chi_sim: '@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz',
  eng: '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  main: 'pdfjs-dist/legacy/build/pdf.min.mjs',
  worker: 'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
}
const contexts = [], requests = [], errors = []
let browser, markup, android, local, written = false, bundle, cards, book, samples
const pdfFile = async (name, contents, dimensions = [576, 96]) => {
  const pdf = await PDFDocument.create()
  const cache = new Map()
  for (const card of contents) {
    const page = pdf.addPage(dimensions)
    if (card) {
      if (!cache.has(card)) cache.set(card, await pdf.embedPng(Buffer.from(card.base64, 'base64')))
      page.drawImage(cache.get(card), { x: 0, y: 0, width: dimensions[0], height: dimensions[1] })
    }
  }
  return { name, base64: Buffer.from(await pdf.save()).toString('base64') }
}

async function environment(fileMode, allowWasm = true) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-CN', deviceScaleFactor: 2, isMobile: true,
    offline: true, hasTouch: true, permissions: [], serviceWorkers: 'block',
  })
  contexts.push(context)
  await context.route(/^https?:/, async route => {
    if (route.request().url() === host) return route.fulfill({
      contentType: 'text/html;charset=utf-8', body: allowWasm ? markup : markup.replace(" 'wasm-unsafe-eval'", ''),
    })
    requests.push(route.request().url())
    return route.abort()
  })
  const page = await context.newPage()
  page.on('download', () => errors.push('意外下载'))
  page.on('pageerror', err => errors.push(err.message))
  await page.goto(fileMode ? pathToFileURL(path).href : host)
  await page.evaluate(() => {
    window.tool = window.superSlimeOcr.default[0]
    window.assets = {}
    window.live = new Set()
    window.urls = new Set()
    window.bitmaps = new Set()
    window.violations = []
    window.addEventListener('securitypolicyviolation', event => window.violations.push(event.blockedURI))
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => {
      const url = create(blob)
      window.urls.add(url)
      return url
    }
    URL.revokeObjectURL = url => { window.urls.delete(url); revoke(url) }
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(...args) {
        if (window.controls?.refuse) throw new Error('Worker 不可用')
        super(...args)
        window.live.add(this)
        window.created++
      }
      postMessage(data, ...rest) {
        if (data?.type === 'scan' && window.controls?.stall) return
        super.postMessage(data, ...rest)
        if (data?.type === 'scan' && window.controls?.during) setTimeout(() => window.controller.abort(), 1)
      }
      terminate() { window.live.delete(this); super.terminate() }
    }
    const original = window.setTimeout
    window.setTimeout = (fn, ms, ...rest) => original(fn, window.controls?.stall && ms === 60000 ? 60 : ms, ...rest)
    const native = window.createImageBitmap.bind(window), close = ImageBitmap.prototype.close
    window.createImageBitmap = async (...args) => {
      const bitmap = await native(...args)
      window.bitmaps.add(bitmap)
      return bitmap
    }
    ImageBitmap.prototype.close = function () { window.bitmaps.delete(this); return close.call(this) }
  })
  return page
}

async function provide(page, keys) {
  for (const key of keys) {
    await page.evaluate(({ key, b64 }) => {
      const raw = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(b64) : Uint8Array.from(atob(b64), c => c.charCodeAt(0))
      window.assets[key] = new Blob([raw])
    }, { key, b64: samples[key] })
  }
}

before(async () => {
  assert.ok(edge, '请安装 Edge 或指定 SUPER_SLIME_TEST_EDGE')
  const built = await build({
    entryPoints: ['mobile/plugins/ocr.ts'], bundle: true, minify: true, write: false,
    platform: 'browser', target: 'chrome120', format: 'iife', globalName: 'superSlimeOcr',
    charset: 'utf8', metafile: true, legalComments: 'eof',
  })
  assert.ok(Object.keys(built.metafile.inputs).every(name => !name.includes('node_modules/')))
  bundle = built.outputFiles[0].text
  const hash = createHash('sha256').update(bundle).digest('base64')
  const csp = [
    "default-src 'none'", "script-src 'sha256-" + hash + "' blob: 'wasm-unsafe-eval'", "script-src-attr 'none'",
    "connect-src 'none'", "worker-src blob:", "style-src 'unsafe-inline'", 'img-src data: blob:', 'font-src data:', 'media-src blob: data:',
  ].join('; ')
  markup = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp +
    '"><meta name="viewport" content="width=device-width"><title>本地识别</title><script>' + bundle + '</script>'
  await mkdir(cache, { recursive: true })
  await writeFile(path, markup, { flag: 'wx' })
  written = true
  samples = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, file]) => [
    key, (await readFile('node_modules/' + file)).toString('base64'),
  ])))
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  android = await environment(false)
  await provide(android, Object.keys(files))
  cards = await android.evaluate(async () => {
    async function make(name, text, mime = 'image/png', transparent = false) {
      const canvas = document.createElement('canvas')
      canvas.width = 1200
      canvas.height = 200
      const g = canvas.getContext('2d')
      if (!transparent) { g.fillStyle = '#fff'; g.fillRect(0, 0, 1200, 200) }
      g.fillStyle = '#151515'
      g.font = 'bold 70px "Microsoft YaHei", Arial'
      g.textBaseline = 'middle'
      g.fillText(text, 42, 100)
      const base64 = canvas.toDataURL(mime, .96).split(',')[1]
      canvas.width = canvas.height = 1
      return { name, base64 }
    }
    return {
      ch: await make('中文 测试.png', '本地文字识别 2026'),
      en: await make('本机 图片.png', 'LOCAL TEST 2026'),
      transparent: await make('透明 文本.png', 'LOCAL TEST 2026', 'image/png', true),
      jpg: await make('测试 样本.JPEG', 'LOCAL TEST 2026', 'image/jpeg'),
      webp: await make('本地 笔记.webp', '本地文字识别 2026', 'image/webp'),
      blank: await make('空页.png', ''),
    }
  })
  book = await pdfFile('中文 扫描件.pdf', [cards.ch, cards.en, null])
  console.log('mobile-ocr', browser.version(), 'bytes', Buffer.byteLength(bundle), 'gzip', gzipSync(bundle).length)
})

after(async () => {
  try {
    if (android) assert.deepEqual(await android.evaluate(() => window.violations), [])
    if (local) assert.deepEqual(await local.evaluate(() => window.violations), [])
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  } finally {
    for (const ctx of contexts) await ctx.close()
    await browser?.close()
    if (written) await unlink(path)
  }
})

async function run(inputs, options = {}, controls = {}, page = android) {
  return page.evaluate(async ({ inputs, options, controls }) => {
    const files = inputs.map(item => new File([
      item.size ? new Uint8Array(item.size) : Uint8Array.from(atob(item.base64), c => c.charCodeAt(0)),
    ], item.name))
    const digest = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const originals = await Promise.all(files.map(digest))
    const calls = { ocr: 0, pdf: 0 }, controller = window.controller = new AbortController()
    window.controls = controls
    window.created = 0
    if (controls.before) controller.abort()
    window.__slimeOcrAssets = controls.missingProvider ? undefined : async () => {
      calls.ocr++
      const keys = ['core', 'wasm', ...(options.language ?? 'chi_sim').split('+')]
      const supplied = Object.fromEntries(keys.map(key => [key, window.assets[key]]))
      if (controls.corrupt) {
        const blob = supplied[controls.corrupt]
        const value = new Uint8Array(await blob.arrayBuffer())
        value[value.length - 1] ^= 1
        supplied[controls.corrupt] = new Blob([value])
      }
      if (controls.omit) delete supplied[controls.omit]
      return supplied
    }
    window.__slimePdfJs = controls.missingPdf ? undefined : async () => {
      calls.pdf++
      if (!inputs.some(f => f.name.toLowerCase().endsWith('.pdf'))) throw new Error('不应为照片加载 PDF.js')
      return { main: window.assets.main, worker: window.assets.worker }
    }
    const steps = []
    try {
      const result = await window.tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (steps.at(-1) ?? 0) || v > 1) throw new Error('进度异常')
          steps.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (steps[0] !== 0 || steps.at(-1) !== 1) throw new Error('任务未完成')
      const outputs = await Promise.all(result.outputs.map(async f => ({ text: await f.blob.text(), name: f.name, mime: f.blob.type })))
      return { outputs, text: result.text, summary: result.summary, table: result.table, calls, created: window.created }
    } catch (error) {
      return { error: error.message, type: error.name, calls, created: window.created }
    } finally {
      for (const [i, file] of files.entries()) if (await digest(file) !== originals[i]) throw new Error('原件内容被修改')
      if (window.live.size || window.urls.size || window.bitmaps.size) {
        throw new Error('本地资源仍在使用 ' + JSON.stringify([window.live.size, window.urls.size, window.bitmaps.size]))
      }
    }
  }, { inputs, options, controls })
}
async function success(inputs, options, page = android) {
  const result = await run(inputs, options, {}, page)
  assert.ifError(result.error)
  assert.ok(result.outputs.length)
  assert.ok(result.outputs.every(item => item.mime === 'text/plain;charset=utf-8' && item.text.length > 0))
  return result
}
async function failure(inputs, pattern, options = {}, controls = {}, page = android) {
  const result = await run(inputs, options, controls, page)
  assert.match(result.error ?? '', pattern)
  assert.equal(result.outputs, undefined)
  return result
}

test('仅选中文时直接读取本地照片，压缩汉字间的 OCR 空格，输出可复制 UTF-8', async () => {
  const result = await success([cards.ch])
  assert.equal(result.outputs[0].name, '中文 测试_识别.txt')
  assert.equal(result.text, '本地文字识别 2026')
  assert.equal(result.outputs[0].text, result.text)
  assert.deepEqual(result.calls, { ocr: 1, pdf: 0 })
  assert.equal(result.created, 1)
  assert.ok(result.table.rows[0][4] >= 80)
})

test('同一工作线程批量识别 JPEG、透明 PNG、重复文件名和英文', async () => {
  const result = await success([cards.jpg, cards.transparent, cards.jpg], { language: 'eng', psm: '7' })
  assert.equal(result.outputs.length, 3)
  assert.equal(result.outputs[2].name, '测试 样本_识别 (2).txt')
  assert.ok(result.outputs.every(f => f.text === 'LOCAL TEST 2026'))
  assert.equal(result.created, 1)
  assert.equal(result.calls.pdf, 0)
})

test('中文和英语联合模型，按 2,1,末页 识别纯扫描 PDF，保持页序并标出空页', async () => {
  const result = await success([book], { language: 'chi_sim+eng', pages: '2,1,末页' })
  assert.deepEqual(result.calls, { ocr: 1, pdf: 1 })
  assert.equal(result.created, 2)
  assert.match(result.text, /【第 2 页】\nLOCAL TEST 2026[\s\S]*【第 1 页】\n本地文字识别 2026/)
  assert.deepEqual(result.table.rows.map(row => row[1]), [2, 1, 3])
  assert.equal(result.table.rows[2][4], '未识别')
  assert.match(result.summary, /1 页未识别/)
})

test('离线 file:// 页面从本机资产启动真实双线程，页面与图片混合批处理', async () => {
  local = await environment(true)
  await provide(local, Object.keys(files))
  const result = await success([cards.webp, book], { language: 'chi_sim+eng', pages: '2', dpi: 150 }, local)
  assert.equal(result.outputs.length, 2)
  assert.equal(result.outputs[0].text, '本地文字识别 2026')
  assert.equal(result.outputs[1].text, 'LOCAL TEST 2026')
  assert.deepEqual(result.calls, { ocr: 1, pdf: 1 })
  assert.equal(result.created, 2)
})

test('自动分析与稀疏文字，简体中文可保留原始识别空格', async () => {
  for (const psm of ['3', '11']) {
    const result = await success([cards.en], { language: 'eng', psm })
    assert.equal(result.text, 'LOCAL TEST 2026')
  }
  const raw = await success([cards.ch], { compact: false })
  assert.equal(raw.text.replaceAll(' ', ''), '本地文字识别2026')
  assert.ok(raw.text.includes(' '))
})

test('纯图片只验证所选语言，核心或模型未准备时明确停止，不执行损坏的脚本', async () => {
  const english = await run([cards.en], { language: 'eng' }, { omit: 'chi_sim', missingPdf: true })
  assert.equal(english.text, 'LOCAL TEST 2026')
  for (const key of ['core', 'wasm', 'chi_sim', 'eng']) {
    const damaged = await failure([cards.ch], /完整性校验失败/, { language: 'chi_sim+eng' }, { corrupt: key })
    assert.equal(damaged.created, 0)
    const missing = await failure([cards.ch], /未就绪/, { language: 'chi_sim+eng' }, { omit: key })
    assert.equal(missing.created, 0)
  }
  await failure([cards.ch], /OCR 组件未就绪/, {}, { missingProvider: true })
  await failure([book], /PDF 阅读组件/, {}, { missingPdf: true })
  await failure([cards.ch], /WebAssembly/, {}, { refuse: true })
})

test('没有 WebAssembly CSP 授权时会中止，未放宽为 unsafe-eval', async () => {
  assert.equal(markup.includes("'unsafe-eval'"), false)
  const blocked = await environment(false, false)
  await provide(blocked, ['core', 'wasm', 'eng'])
  await failure([cards.en], /WebAssembly/, { language: 'eng' }, {}, blocked)
  await blocked.close()
})

test('取消检查、线程初始化、识别中止和模拟超时，随后可再次正常识别', async () => {
  for (const [item, flags] of [
    [cards.ch, { before: true }], [cards.ch, { abortAt: .04 }], [cards.en, { abortAt: .26 }],
    [cards.ch, { during: true }], [book, { during: true }],
  ]) {
    const result = await run([item], {}, flags)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  await failure([cards.ch], /单页识别超时/, {}, { stall: true })
  assert.equal((await success([cards.ch])).text, '本地文字识别 2026')
})

test('图片、文件和批量规则，空白画面不会生成空文件', async () => {
  await failure([], /选择/)
  await failure(Array(7).fill(cards.ch), /6 份|6 个/)
  await failure([cards.blank], /未识别到文字/)
  const result = await success([cards.blank, cards.en], { language: 'eng' })
  assert.equal(result.outputs.length, 1)
  assert.equal(result.outputs[0].text, 'LOCAL TEST 2026')
  assert.match(result.summary, /1 页未识别/)
  await failure([{ name: '空白.jpg', base64: '' }], /空文件/)
  await failure([{ name: '错误.png', base64: 'eHl6' }], /有效的 JPEG/)
  await failure([{ name: '错误.pdf', base64: 'eHl6' }], /无法读取/)
  await failure([{ name: '错误.txt', base64: 'eHl6' }], /格式/)
  await failure([{ name: '过大.png', size: 12 * 1024 * 1024 + 1 }], /12 MB/)
  await failure([cards.ch], /识别语言/, { language: 'unknown' })
  await failure([cards.ch], /版面模式/, { psm: '0' })
  await failure([cards.ch], /识别精度/, { dpi: 500 })
})

test('PDF 页码、页数和画面限制，多页任务不得回传半成品', async () => {
  const nine = await pdfFile('九页.pdf', Array(9).fill(cards.en))
  await failure([nine], /8 页/)
  await failure([book], /页码/, { pages: '4' })
  await failure([book], /页码/, { pages: 'x' })
  await failure([book], /未识别到文字/, { pages: '3' })
  const large = await pdfFile('长幅 扫描.pdf', [cards.ch], [2200, 900])
  await failure([large], /400 万像素/, { dpi: 180 })
  const subset = await success([nine], { pages: '末页-8', language: 'eng' })
  assert.equal(subset.table.rows.length, 2)
  assert.deepEqual(subset.table.rows.map(row => row[1]), [9, 8])
})

test('真实 768 万像素多行印刷卡片自动缩小识别，嵌入无文字层 PDF 可按 DPI 回读', async () => {
  const card = await android.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 2400
    canvas.height = 3200
    const g = canvas.getContext('2d')
    g.fillStyle = 'white'
    g.fillRect(0, 0, 2400, 3200)
    g.fillStyle = '#171717'
    g.font = 'bold 138px Arial'
    for (let i = 0; i < 5; i++) g.fillText('LOCAL TEST 2026', 150, 400 + i * 350)
    return { name: '高分辨率 页面.png', base64: canvas.toDataURL('image/png').split(',')[1] }
  })
  const image = await success([card], { language: 'eng' })
  assert.equal(image.text.match(/LOCAL TEST 2026/g)?.length, 5)
  const [w, h] = image.table.rows[0][2].split(' × ').map(Number)
  assert.ok(w * h <= 4000000 && w * h > 3900000)
  const scanned = await pdfFile('彩色 扫描.pdf', [card], [576, 768])
  const pdf = await success([scanned], { language: 'eng', dpi: 150 })
  assert.equal(pdf.text.match(/LOCAL TEST 2026/g)?.length, 5)
  assert.equal(pdf.table.rows[0][2], '1200 × 1600')
  await failure(Array(5).fill(card), /1800 万像素/, { language: 'eng' })
})
