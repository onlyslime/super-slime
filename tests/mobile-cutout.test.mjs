/** Mobile image.cutout. Genuine U²-NetP, offline CSP, synthetic images only. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import GIFEncoder from 'gif.js/src/GIFEncoder.js'

const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const host = 'https://appassets.androidplatform.net/'
const hash = (bytes, encoding = 'hex') => createHash('sha256').update(bytes).digest(encoding)
const MiB = 1024 ** 2
const inventory = JSON.parse(readFileSync('scripts/mobile-assets.json', 'utf8'))
  .filter(entry => entry.format === 'matte' && entry.uses.includes('image.cutout'))
const assets = inventory.map(({ id, file, size, hash }) => {
  const name = basename(file)
  const path = resolve(process.env.SUPER_SLIME_MOBILE_ASSETS || '.cache/mobile-assets', name)
  return { id, path, size, hash }
})
const skip = assets.every(a => existsSync(a.path)) ? false : '缺少本地模型和引擎，请先运行 node scripts/mobile-assets.mjs --prepare'
const requests = [], errors = []
let browser, page, html

// Test-only instrumentation. No memory hooks are installed by the app. Read the
// official module's initial and maximum pages, plus the observed heap per message.
const inspectHeap = `
const heaps = []
WebAssembly.Memory = new Proxy(WebAssembly.Memory, {
  construct(target, args) {
    const memory = Reflect.construct(target, args)
    heaps.push({ memory, pages: args[0].maximum })
    return memory
  },
})
const emit = self.postMessage.bind(self)
self.postMessage = (message, ...rest) => {
  const stats = heaps.map(h => [h.memory.buffer.byteLength, h.pages])
  return emit({...message, stats}, ...rest)
}
`

function markup(script) {
  const policy = "default-src 'none';script-src 'sha256-" + hash(script, 'base64') +
    "' blob: 'wasm-unsafe-eval';script-src-attr 'none';connect-src 'none';worker-src blob:;img-src blob: data:;object-src 'none'"
  return '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy +
    '"><input type="file" multiple><script>' + script + '</script>'
}

async function environment(allowWasm = true, source = html) {
  const context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, offline: true, permissions: [], serviceWorkers: 'block',
  })
  await context.route(/^https?:/, route => {
    if (route.request().url() === host) return route.fulfill({
      contentType: 'text/html;charset=utf-8',
      body: allowWasm ? source : source.replace(" 'wasm-unsafe-eval'", ''),
    })
    requests.push(route.request().url())
    return route.abort()
  })
  const p = await context.newPage()
  p.on('pageerror', err => errors.push(err.message))
  p.on('download', () => errors.push('unexpected download'))
  await p.goto(host)
  if (!skip) await p.locator('input').setInputFiles(assets.map(a => a.path))
  return configure(p)
}

async function configure(p) {
  await p.evaluate(({ ids, inspectHeap }) => {
    window.tool = Cutout.default[0]
    const files = [...document.querySelector('input').files]
    const vendor = Object.fromEntries(ids.map((id, i) => [id, files[i]]))
    window.live = new Set()
    window.urls = new Set()
    window.seen = []
    window.stats = []
    window.violations = []
    window.flags = {}
    window.addEventListener('securitypolicyviolation', e => window.violations.push(e.blockedURI))
    window.provider = id => {
      window.seen.push(id)
      if (window.flags.missing) throw Error('private-component-path')
      const file = vendor[id]
      if (window.flags.bad === id) return new Blob([new Uint8Array(file?.size || 1)])
      return file
    }
    if (!Cutout.units) window.__slimeMatteAsset = window.provider
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => {
      if (blob.type === 'text/javascript' && blob.size < 10000) {
        if (window.flags.memoryFailure) blob = new Blob([
          "self.onmessage=()=>postMessage({kind:'error',code:'memory'})",
        ], { type: blob.type })
        else if (window.flags.silent) blob = new Blob(['self.onmessage=()=>{}'], { type: blob.type })
        else if (window.flags.observe) blob = new Blob([inspectHeap, blob], { type: blob.type })
      }
      const url = create(blob)
      window.urls.add(url)
      return url
    }
    URL.revokeObjectURL = url => { window.urls.delete(url); revoke(url) }
    const Native = Worker
    window.Worker = class extends Native {
      constructor(...args) {
        if (window.flags.denyWorker) throw Error('private-worker-message')
        super(...args)
        window.live.add(this)
        this.addEventListener('message', ({ data }) => window.stats.push({
          kind: data.kind, bytes: data.stats?.map(pair => pair[0]), maxPages: data.stats?.map(pair => pair[1]),
        }))
      }
      terminate() { window.live.delete(this); super.terminate() }
    }
    const timer = window.setTimeout.bind(window)
    window.setTimeout = (fn, ms, ...args) => timer(fn, window.flags.silent && ms >= 30000 ? 48 : ms, ...args)
  }, { ids: assets.map(a => a.id), inspectHeap })
  return p
}

before(async () => {
  assert.ok(edge, '请指定 SUPER_SLIME_TEST_EDGE')
  assert.deepEqual(assets.map(a => a.id).sort(), ['ort-js', 'ort-wasm', 'u2netp'])
  if (!skip) for (const a of assets) {
    const bytes = readFileSync(a.path)
    assert.equal(bytes.length, a.size)
    assert.equal(hash(bytes), a.hash)
  }
  const result = await build({
    entryPoints: ['mobile/plugins/cutout.ts'], platform: 'browser', target: 'chrome120', format: 'iife',
    bundle: true, minify: true, write: false, charset: 'utf8', globalName: 'Cutout',
  })
  const script = result.outputFiles[0].text
  html = markup(script)
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  page = await environment()
  assert.deepEqual(await page.evaluate(() => [tool.id, tool.category, tool.maxFiles, tool.produces, seen]), [
    'image.cutout', 'image', 3, ['png'], [],
  ])
  console.log('cutout', browser.version(), 'bundle', Buffer.byteLength(script), 'gzip', gzipSync(script).length)
})

after(async () => {
  try {
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
    if (page) assert.deepEqual(await page.evaluate(() => window.violations), [])
  } finally { await browser?.close() }
})

async function run(files = [{}], options = {}, flags = {}, p = page) {
  try {
    return await p.evaluate(async ({ files, options, flags }) => {
      window.flags = flags
      window.stats = []
      window.seen = []
      if (!Cutout.units) window.__slimeMatteAsset = flags.noLoader ? undefined : window.provider
      const controller = new AbortController(), progress = []
      const make = async spec => {
        const { width = 480, height = 320, ext = 'png' } = spec
        const name = spec.name ?? '中文 样本.' + ext
        if (spec.gif) return new File([Uint8Array.from(atob(spec.gif), ch => ch.charCodeAt(0))], name, { type: 'image/gif' })
        if (spec.bad) return new File([new Uint8Array([0, 1])], name)
        if (spec.empty) return new File([], name)
        if (spec.header) {
          const data = new DataView(new ArrayBuffer(24))
          data.setUint32(0, 0x89504e47)
          data.setUint32(12, 0x49484452)
          data.setUint32(16, spec.header)
          data.setUint32(20, spec.header)
          return new File([data], name)
        }
        const canvas = new OffscreenCanvas(width, height)
        const g = canvas.getContext('2d', { willReadFrequently: true })
        if (!spec.invisible) {
          g.fillStyle = '#fff'
          g.fillRect(0, 0, width, height)
          if (!spec.flat) {
            const x = width / 2, y = height / 2, radius = Math.min(width, height) * .31
            const paint = g.createRadialGradient(x - radius * .34, y - radius * .42, radius * .11,
              x + radius * .15, y + radius * .25, radius * 1.16)
            paint.addColorStop(0, '#ff8060')
            paint.addColorStop(.22, '#ea3529')
            paint.addColorStop(1, '#64050b')
            g.fillStyle = paint
            g.beginPath()
            g.arc(x, y, radius, 0, Math.PI * 2)
            g.fill()
            if (spec.alpha) {
              const center = g.getImageData(x, y, 2, 1)
              center.data[3] = 127
              center.data[7] = 0
              g.putImageData(center, x, y)
            }
          }
        }
        const type = 'image/' + (ext === 'jpg' ? 'jpeg' : ext)
        const blob = await canvas.convertToBlob({ type })
        canvas.width = canvas.height = 1
        if (blob.type !== type) throw Error('测试图片格式不正确')
        const orientation = Uint8Array.of(255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73,
          42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0)
        const file = new File(spec.rotate ? [blob.slice(0, 2), orientation, blob.slice(2)] : [blob], name, { type })
        if (spec.bytes) Object.defineProperty(file, 'size', { value: spec.bytes })
        return file
      }
      const sources = []
      for (const spec of files) sources.push(await make(spec))
      if (flags.before) controller.abort()
      const then = performance.now()
      const result = await tool.run({
        files: sources, text: '', options, signal: controller.signal,
        progress(fraction, label) {
          if (fraction < (progress.at(-1) ?? 0) || fraction > 1 || !Number.isFinite(fraction)) throw Error('进度错误')
          if (/合成 PNG/.test(label) && window.live.size) throw Error('合成时推理线程仍在运行')
          progress.push(fraction)
          if (flags.cancel && label?.includes(flags.cancel)) {
            if (flags.delay) setTimeout(() => controller.abort(), flags.delay)
            else controller.abort()
          }
        },
      })
      if (progress[0] !== 0 || progress.at(-1) !== 1) throw Error('进度不完整')
      const ms = Math.round(performance.now() - then)
      const rows = []
      for (let i = 0; i < result.outputs.length; ++i) {
        const { blob, name } = result.outputs[i]
        const bitmap = await createImageBitmap(blob)
        const { width, height } = bitmap
        const canvas = new OffscreenCanvas(width, height)
        const g = canvas.getContext('2d', { willReadFrequently: true })
        g.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pixels = g.getImageData(0, 0, width, height).data
        const point = k => Array.from(pixels.subarray(k * 4, k * 4 + 4))
        const middle = Math.floor(height / 2) * width + Math.floor(width / 2)
        let hits = 0, union = 0, translucent = 0
        const radius = Math.min(width, height) * .31
        for (let j = 0; j < width * height; ++j) {
          const expected = Math.hypot(j % width + .5 - width / 2, Math.floor(j / width) + .5 - height / 2) < radius
          const a = pixels[j * 4 + 3]
          if (a > 127 && expected) hits++
          if (a > 127 || expected) union++
          if (a > 0 && a < 255) translucent++
        }
        rows.push({ name, width, height, bytes: blob.size, mime: blob.type, center: point(middle),
          hole: point(middle + 1), corner: point(0), iou: hits / union, translucent })
        canvas.width = canvas.height = 1
      }
      return { rows, ms, preview: result.image?.slice(0, 22), summary: result.summary, seen: window.seen, stats: window.stats }
    }, { files, options, flags })
  } finally {
    assert.deepEqual(await p.evaluate(() => [window.live.size, window.urls.size]), [0, 0])
  }
}

test('离线实测 U²-NetP · 横图、竖图、透明通道、中文重名、三张共享会话及内存', { skip }, async () => {
  const result = await run([
    { alpha: true }, { width: 320, height: 512 }, { width: 320, height: 320, ext: 'jpg' },
  ], {}, { observe: true })
  console.log('cutout measured', JSON.stringify(result))
  assert.deepEqual(result.seen, ['ort-js', 'ort-wasm', 'u2netp'])
  assert.deepEqual(result.stats.map(v => v.kind), ['ready', 'result', 'result', 'result', 'released'])
  assert.equal(result.preview, 'data:image/png;base64,')
  assert.match(result.summary, /3 个文件.*预览首张/)
  assert.deepEqual(result.rows.map(r => r.name), ['中文 样本_抠图.png', '中文 样本_抠图 (2).png', '中文 样本_抠图 (3).png'])
  assert.deepEqual(result.rows.map(r => [r.width, r.height]), [[480, 320], [320, 512], [320, 320]])
  for (const [i, row] of result.rows.entries()) {
    assert.equal(row.mime, 'image/png')
    assert.ok(row.bytes > 128 && row.bytes < MiB)
    assert.ok(row.iou > .90)
    assert.ok(row.corner[3] < 12)
    assert.ok(row.center[0] > row.center[2])
    assert.ok(row.translucent > 0)
    if (i === 0) {
      assert.ok(row.center[3] >= 110 && row.center[3] <= 127)
      assert.equal(row.hole[3], 0)
    } else assert.ok(row.center[3] > 232)
  }
  const peak = Math.max(...result.stats.flatMap(v => v.bytes))
  assert.ok(peak > 100 * MiB && peak <= 256 * MiB)
  assert.equal(Math.max(...result.stats.flatMap(v => v.maxPages)), 65536)
})

function animatedSubject() {
  const n = 240, encoder = new GIFEncoder(n, n)
  encoder.writeHeader()
  encoder.setDelay(40)
  for (let frame = 0; frame < 2; frame++) {
    const data = new Uint8ClampedArray(n * n * 4).fill(255)
    for (let i = 0; i < n * n; i++) {
      const dx = i % n + .5 - n / 2, dy = Math.floor(i / n) + .5 - n / 2
      if (Math.hypot(dx, dy) < n * .31) {
        data[4 * i] = frame ? 20 : 210
        data[4 * i + 1] = 44
        data[4 * i + 2] = frame ? 210 : 20
      }
    }
    encoder.addFrame(data)
  }
  encoder.finish()
  const src = encoder.stream()
  return Buffer.concat(src.pages).subarray(0, src.page * 4096 + src.cursor).toString('base64')
}

test('硬边、GIF 首帧、EXIF 方向、与原文件同名的输出避让、超长中文名及 WebP', { skip }, async () => {
  const { rows } = await run([
    { ext: 'gif', gif: animatedSubject() },
    { ext: 'jpg', name: '中文 样本_抠图.png', width: 640, height: 360, rotate: true },
    { ext: 'webp', name: '中文😀'.repeat(45) + '.webp' },
  ], { edge: 'clear' })
  assert.equal(rows[0].name, '中文 样本_抠图 (2).png')
  assert.ok(rows[0].center[0] > 170 && rows[0].center[2] < 80)
  assert.deepEqual([rows[1].width, rows[1].height], [360, 640])
  assert.ok(Buffer.byteLength(rows[2].name) <= 220)
  assert.match(rows[2].name, /_抠图\.png$/)
  for (const row of rows) {
    assert.ok(row.iou > .9)
    assert.equal(row.corner[3], 0)
    assert.ok(row.translucent < 3400)
  }
})

for (const [background, fill, expected] of [
  ['white', 'ignored', [255, 255, 255, 255]],
  ['color', '#2f82C6', [47, 130, 198, 255]],
]) test('真实合成不透明底色 · ' + background, { skip }, async () => {
  const { rows: [row] } = await run([{ alpha: true }], { background, fill })
  assert.deepEqual(row.corner, expected)
  assert.deepEqual(row.hole, expected)
  assert.equal(row.center[3], 255)
  assert.equal(row.translucent, 0)
  for (let i = 0; i < 3; ++i) assert.ok(Math.abs(row.center[i] - ([231, 52, 40][i] + expected[i]) / 2) <= 3)
})

test('处理前拒绝非法参数、损坏文件、过大图片、透明和纯色输入，不触发原生或网络访问', async () => {
  for (const [files, options, expected] of [
    [[], {}, /至少选择/], [[{}, {}, {}, {}], {}, /最多选择 3/],
    [[{}], { edge: 'bad' }, /请检查/], [[{}], { background: 'url' }, /请检查/],
    [[{}], { background: 'color', fill: 'url(https:)' }, /请检查/],
    [[{ empty: true }], {}, /为空/], [[{ bad: true }], {}, /有效的/],
    [[{ header: 18000 }], {}, /尺寸超出/],
    [[{ header: 512 }], {}, /解码失败|读取图片/],
    [[{ name: '伪装.svg' }], {}, /请选择 JPEG/],
    [[{ bytes: 20 * MiB + 1 }], {}, /超过 20 MB/],
    [[{ flat: true }], {}, /缺少可分辨/], [[{ invisible: true }], {}, /缺少可分辨/],
  ]) {
    await assert.rejects(run(files, options), expected)
    assert.deepEqual(await page.evaluate(() => window.seen), [])
  }
})

test('真实大图控制单张和批量总像素，拒绝后未启动推理', async () => {
  await assert.rejects(run([{ width: 3600, height: 3600 }]), /单张最多 1280 万像素/)
  const large = { width: 3500, height: 3500 }
  await assert.rejects(run([large, large]), /整批最多 2400 万像素/)
  assert.deepEqual(await page.evaluate(() => window.seen), [])
})

test('依赖缺失、失效及过早取消有明确反馈', async () => {
  await assert.rejects(run([{}], {}, { noLoader: true }), /抠图组件未就绪/)
  await assert.rejects(run([{}], {}, { missing: true }), /抠图组件未就绪/)
  await assert.rejects(run([{}], {}, { bad: 'ort-js' }), /完整性校验失败/)
  await assert.rejects(run([{}], {}, { before: true }), /已取消|AbortError/)
  await assert.rejects(run([{}], {}, { cancel: '读取图片' }), /已取消|AbortError/)
  await assert.rejects(run([{}], {}, { cancel: '核对本地' }), /已取消|AbortError/)
  assert.deepEqual(await page.evaluate(() => window.seen), [])
})

test('真实组件的同长度损坏、拒绝 Worker、内存不足及无响应，不产生半成品和残留 Worker', { skip }, async () => {
  for (const bad of ['ort-wasm', 'u2netp']) await assert.rejects(run([{}], {}, { bad }), /完整性校验失败/)
  await assert.rejects(run([{}], {}, { denyWorker: true }), /引擎无法启动/)
  await assert.rejects(run([{}], {}, { memoryFailure: true }), /内存不足/)
  await assert.rejects(run([{}], {}, { silent: true }), /超时/)
})

test('真实 WebAssembly 推理期间可以取消，下一次启动和合成前取消均可正常回收', { skip }, async () => {
  await assert.rejects(run([{}], {}, { cancel: '识别主体', delay: 100 }), /已取消|AbortError/)
  assert.deepEqual(await page.evaluate(() => window.stats.map(v => v.kind)), ['ready'])
  await assert.rejects(run([{}], {}, { cancel: '合成 PNG' }), /已取消|AbortError/)
  assert.deepEqual(await page.evaluate(() => window.stats.map(v => v.kind)), ['ready', 'result', 'released'])
})

test('CSP 禁止 WebAssembly 时清晰降级，不请求网络', { skip }, async t => {
  const restricted = await environment(false)
  t.after(() => restricted.context().close())
  await assert.rejects(run([{}], {}, {}, restricted), /引擎无法启动/)
})

test('真实移动组件中心 · 按输入触发、离线导入、页面重载、IndexedDB 复用与移除', { skip }, async t => {
  const parts = Object.fromEntries(inventory.map(a => [a.id, { ...a, url: '', global: '', reference: a.file }]))
  const integration = await build({
    stdin: {
      contents: "export { default } from './mobile/plugins/cutout.ts'; export * from './mobile/cache.ts'",
      resolveDir: process.cwd(),
    },
    platform: 'browser', target: 'chrome120', format: 'iife',
    bundle: true, minify: true, write: false, charset: 'utf8', globalName: 'Cutout',
    plugins: [{
      name: 'local-manifest',
      setup(b) {
        b.onResolve({ filter: /^super-slime:mobile-index$/ }, args => ({ path: args.path, namespace: 'pins' }))
        b.onLoad({ filter: /.*/, namespace: 'pins' }, () => ({
          contents: 'export const builtinReader=null, assets=' + JSON.stringify(parts), loader: 'js',
        }))
      },
    }],
  })
  const current = await environment(true, markup(integration.outputFiles[0].text))
  t.after(() => current.context().close())
  const ids = ['ort-js', 'ort-wasm', 'u2netp']
  assert.deepEqual(await current.evaluate(async () => {
    const steps = [{ id: tool.id, options: {} }]
    const empty = Cutout.requiredAssets(steps, []).length
    const needs = Cutout.requiredAssets(steps, [new File([''], '本机 测试.png')])
    for (const file of document.querySelector('input').files) await Cutout.importAsset(file, needs)
    return [empty, needs.map(x => x.id).sort(), (await Cutout.cached()).map(x => x.id).sort()]
  }), [0, ids, ids])
  await current.reload()
  await configure(current)
  assert.deepEqual(await current.evaluate(async () => {
    const cached = await Cutout.cached()
    await Cutout.prepareAssets(cached, new AbortController().signal)
    return [document.querySelector('input').files.length, cached.map(x => x.id).sort()]
  }), [0, ids])
  const restored = await run([{}], {}, {}, current)
  assert.ok(restored.rows[0].iou > .9)
  assert.deepEqual(restored.seen, [])
  assert.deepEqual(await current.evaluate(async () => {
    for (const asset of Cutout.units) await Cutout.purge(asset)
    return [(await Cutout.cached()).length, window.violations]
  }), [0, []])
  await assert.rejects(run([{}], {}, {}, current), /抠图组件未就绪/)
})
