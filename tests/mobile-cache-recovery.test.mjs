/**
 * Offline WebView regression tests. Bundle the real application shell, cache,
 * queue and workspaces in memory. The isolated registry only lists the tools
 * exercised below. All GETs are served with the pinned local vendor files.
 */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import sharp from 'sharp'
import { vendors } from '../scripts/vendor-mobile.mjs'
import { readVendor } from '../scripts/mobile-assets.mjs'

const edge = [process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(dir => join(dir, 'Microsoft/Edge/Application/msedge.exe')),
].find(f => f && existsSync(f))
const home = 'https://appassets.androidplatform.net/'
const inventory = await vendors()
const byUrl = new Map(Object.values(inventory).map(a => [a.url, a]))
const models = Object.values(inventory).filter(a => ['speech', 'matte'].includes(a.format))
const missing = models.some(a => !existsSync(join(process.env.SUPER_SLIME_MOBILE_ASSETS || '.cache/mobile-assets', a.url.split('/').pop())))
const picture = { name: '中文 样本.png', mimeType: 'image/png', buffer: await sharp({
  create: { width: 248, height: 208, channels: 3, background: '#4772af' },
}).png().toBuffer() }
const errors = []
let browser, js, css

before(async () => {
  assert.ok(edge)
  const base = resolve('.cache/mobile-cache-review')
  await mkdir(base, { recursive: true })
  const dir = await mkdtemp(join(base, 'edge-'))
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import './mobile/app.tsx'
      export * from './mobile/cache.ts'
      export { enqueue } from './mobile/model.ts'
    ` },
    platform: 'browser', target: 'chrome120', format: 'iife', jsx: 'automatic', globalName: 'Fixture',
    minify: true, charset: 'utf8', outdir: dir, write: false, bundle: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
    plugins: [{ name: 'local-registry', setup(b) {
      b.onResolve({ filter: /^super-slime:mobile-/ }, args => ({ path: args.path, namespace: 'fixture' }))
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
        resolveDir: process.cwd(),
        contents: args.path.endsWith('-tools') ? `
          import ocr from './mobile/plugins/ocr.ts'
          import speech from './mobile/plugins/speech.ts'
          import cutout from './mobile/plugins/cutout.ts'
          import { editors } from './mobile/plugins/images/edit.ts'
          import { inspectors } from './mobile/plugins/images/inspect.ts'
          const tools = [...ocr, ...cutout, ...speech, ...editors, ...inspectors]
          export const icons = {}, tokens = Object.fromEntries(tools.map(t => [t.id, []]))
          export default tools
        ` : 'export const version="test",builtinReader=null,assets=' + JSON.stringify(inventory),
      }))
      b.onResolve({ filter: /^exifr$/ }, () => ({ path: 'exifr', namespace: 'vendor' }))
      b.onLoad({ filter: /.*/, namespace: 'vendor' }, () => ({ contents: 'module.exports=globalThis.__slimeVendor("exifr")' }))
    }}],
  })
  js = bundle.outputFiles.find(x => x.path.endsWith('.js')).contents
  css = bundle.outputFiles.find(x => x.path.endsWith('.css')).contents
  browser = await chromium.launch({
    executablePath: edge, headless: true, args: ['--disable-background-networking'],
    env: { ...process.env, TMP: dir, TEMP: dir },
  })
  console.log('offline mobile cache', browser.version())
})
after(async () => {
  try { assert.deepEqual(errors, []) }
  finally { await browser?.close() }
})

async function session(t) {
  const context = await browser.newContext({
    offline: true, permissions: [], serviceWorkers: 'block', isMobile: true, hasTouch: true,
    viewport: { width: 390, height: 844 }, locale: 'zh-CN',
  })
  t.after(() => context.close())
  const requests = [], corrupt = new Set()
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', err => errors.push(err.message))
  await context.route('**/*', async route => {
    const request = route.request(), url = request.url()
    if (url === home) return route.fulfill({
      contentType: 'text/html;charset=utf-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self' blob:; connect-src https://cdn.jsdelivr.net https://huggingface.co; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src blob:; font-src data:" },
      body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    })
    if (url === home + 'app.js') return route.fulfill({ body: Buffer.from(js), contentType: 'text/javascript;charset=utf-8' })
    if (url === home + 'app.css') return route.fulfill({ body: Buffer.from(css), contentType: 'text/css;charset=utf-8' })
    const item = byUrl.get(url)
    if (!item || request.method() !== 'GET' || request.postData() || request.headers().referer || request.headers().cookie) {
      errors.push(url)
      return route.abort()
    }
    requests.push(item.id)
    const body = await readVendor(item)
    if (corrupt.has(item.id)) body[0] ^= 1
    await route.fulfill({ body, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } }).catch(() => {})
  })
  await page.addInitScript(() => {
    window.slow = {}
    window.pending = {}
    window.aborted = []
    const fetch = window.fetch.bind(window)
    // Split a real response in two so a switch/cancel happens at a known byte,
    // independent of CPU speed. Keep the real transport's abort semantics.
    window.fetch = async (url, options) => {
      const reply = await fetch(url, options)
      const id = slow[url]
      if (!id) return reply
      const bytes = new Uint8Array(await reply.arrayBuffer())
      const half = Math.floor(bytes.length / 2)
      options.signal.throwIfAborted()
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(bytes.slice(0, half))
        pending[id] = () => {
          delete pending[id]
          controller.enqueue(bytes.slice(half))
          controller.close()
        }
        options.signal.addEventListener('abort', () => {
          aborted.push(id)
          delete pending[id]
          controller.error(options.signal.reason)
        }, { once: true })
      }}))
    }
  })
  const btn = name => page.getByRole('button', { name, exact: true }).first()
  const start = async () => { await page.goto(home); await page.locator('.hero').waitFor() }
  const enter = async id => {
    await page.getByLabel('搜索工具', { exact: true }).fill(id)
    await page.locator('[data-tool="' + id + '"] .entry-body').click()
    await page.locator('.workspace').waitFor()
  }
  const choose = async (item = picture) => {
    await page.locator('input[aria-label="选择本地文件"]').setInputFiles([item])
    await page.locator('.picked .file-item').first().waitFor()
  }
  const leave = async () => {
    await btn('返回').click()
    await page.locator('.workspace').waitFor({ state: 'detached' })
    if (await btn('清空搜索').count()) await btn('清空搜索').click()
  }
  const hold = (...ids) => page.evaluate(entries => { window.slow = Object.fromEntries(entries) }, ids.map(id => [inventory[id].url, id]))
  const held = id => page.waitForFunction(id => typeof pending[id] === 'function', id)
  const proceed = () => page.evaluate(() => { window.slow = {}; for (const resume of Object.values(pending)) resume() })
  const enabled = id => page.waitForFunction(id => { try { return !!window.__slimeVendor(id) } catch { return false } }, id)
  const retained = () => page.evaluate(() => Fixture.units.flatMap(a => {
    try { return window.__slimeVendor(a.id) instanceof Blob ? [a.id] : [] } catch { return [] }
  }).sort())
  const stored = () => page.evaluate(async () => (await Fixture.cached()).map(a => a.id).sort())
  await start()
  assert.equal(requests.length, 0)
  return { page, btn, start, enter, choose, leave, requests, corrupt, hold, held, proceed, enabled, retained, stored }
}

test('OCR 中途换语言，核心传输继续，旧语言解除引用，退出及离线重开不重复下载', async t => {
  const { page, btn, enter, choose, leave, requests, hold, held, proceed, enabled, retained, stored, start } = await session(t)
  await enter('pdf.ocr')
  assert.deepEqual(requests, [])
  await hold('ocr-wasm')
  await choose()
  await held('ocr-wasm')
  await enabled('ocr-chi')
  await page.getByLabel('识别语言', { exact: true }).selectOption('eng')
  await enabled('ocr-eng')
  await proceed()
  await btn('开始处理').waitFor()
  const ids = ['ocr-chi', 'ocr-core', 'ocr-eng', 'ocr-wasm']
  assert.deepEqual([...requests].sort(), ids)
  assert.deepEqual(await page.evaluate(() => aborted), [])
  assert.deepEqual(await retained(), ['ocr-core', 'ocr-eng', 'ocr-wasm'])
  await leave()
  assert.deepEqual(await retained(), [])
  assert.deepEqual(await stored(), ids)
  for (const reload of [false, true]) {
    if (reload) await start()
    await enter('pdf.ocr')
    await choose()
    await btn('开始处理').waitFor()
    assert.deepEqual(await retained(), ['ocr-chi', 'ocr-core', 'ocr-wasm'])
    await leave()
    assert.deepEqual(await retained(), [])
    assert.equal(requests.length, 4)
  }
})

test('停止准备和返回页只中止剩余传输，继续时保留已校验组件', async t => {
  const { page, btn, enter, choose, leave, requests, hold, held, enabled, stored, retained } = await session(t)
  await hold('ocr-wasm')
  await enter('pdf.ocr')
  await choose()
  await held('ocr-wasm')
  await enabled('ocr-core')
  await enabled('ocr-chi')
  await btn('停止准备').click()
  await btn('继续准备').waitFor()
  assert.deepEqual(await page.evaluate(() => aborted), ['ocr-wasm'])
  assert.deepEqual(await stored(), ['ocr-chi', 'ocr-core'])
  await btn('继续准备').click()
  await held('ocr-wasm')
  await leave()
  await page.waitForFunction(() => aborted.length === 2)
  assert.deepEqual([...requests].sort(), ['ocr-chi', 'ocr-core', 'ocr-wasm', 'ocr-wasm'])
  assert.deepEqual(await retained(), [])
})

test('两个调用者共享同一个哈希和进度，任一方停止不影响另一方，加载期不能清理', async t => {
  const { page, requests, hold, held, proceed } = await session(t)
  for (const [index, id] of ['ocr-chi', 'ocr-eng'].entries()) {
    await hold(id)
    await page.evaluate(id => {
      const part = Fixture.units.find(a => a.id === id)
      window.clients = []
      window.joinTransfer = () => {
        const item = { controller: new AbortController(), progress: [], result: '' }
        clients.push(item)
        Fixture.prepareAssets([part, part], item.controller.signal, value => item.progress.push(value))
          .then(() => { item.result = 'done' }, err => { item.result = err?.name || err })
      }
      joinTransfer()
    }, id)
    await held(id)
    await page.waitForFunction(() => clients[0].progress.length > 0)
    await page.evaluate(() => joinTransfer())
    await assert.rejects(page.evaluate(id => Fixture.purge(Fixture.units.find(a => a.id === id)), id), /加载/)
    await page.evaluate(i => clients[i].controller.abort('pause'), index)
    await page.waitForFunction(i => clients[i].result === 'pause', index)
    assert.deepEqual(await page.evaluate(() => aborted), [])
    await proceed()
    await page.waitForFunction(i => clients[1 - i].result === 'done', index)
    const steps = await page.evaluate(i => clients[1 - i].progress, index)
    assert.ok(steps[0] >= .49 && steps[0] <= .5)
    assert.equal(steps.at(-1), 1)
    assert.equal(requests.filter(n => n === id).length, 1)
  }
})

test('IndexedDB 首次打开失败能在原页面重试，连接关闭或版本变化后按需重开', async t => {
  const { page, enter, choose, btn, requests, stored } = await session(t)
  await page.evaluate(() => {
    const open = IDBFactory.prototype.open
    window.opens = 0
    IDBFactory.prototype.open = function (...args) {
      if (++window.opens === 1) throw new DOMException('internal-device-error', 'UnknownError')
      const req = open.apply(this, args)
      req.addEventListener('success', () => { window.connection = req.result })
      return req
    }
  })
  await enter('image.exif')
  await choose()
  await btn('重试').waitFor()
  assert.match(await page.getByRole('alert').innerText(), /存储暂不可用/)
  assert.deepEqual(requests, [])
  await btn('重试').click()
  await btn('开始处理').waitFor()
  assert.deepEqual(await stored(), ['exifr'])
  for (const action of ['close', 'versionchange']) {
    const previous = await page.evaluate(kind => {
      if (kind === 'close') connection.close()
      else connection.dispatchEvent(new Event('versionchange'))
      return opens
    }, action)
    assert.deepEqual(await stored(), ['exifr'])
    assert.equal(await page.evaluate(() => opens), previous + 1)
  }
  assert.deepEqual(requests, ['exifr'])
})

test('哈希失败和 IDB 写入中止均不启用坏数据，重试只取失败项', async t => {
  const { page, enter, choose, btn, requests, corrupt, stored, retained } = await session(t)
  corrupt.add('ocr-chi')
  await enter('pdf.ocr')
  await choose()
  await btn('重试').waitFor()
  assert.match(await page.getByRole('alert').innerText(), /完整性校验/)
  assert.deepEqual(await stored(), ['ocr-core', 'ocr-wasm'])
  assert.deepEqual(await retained(), ['ocr-core', 'ocr-wasm'])
  corrupt.clear()
  await btn('重试').click()
  await btn('开始处理').waitFor()
  await page.evaluate(hash => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (buf, key) {
      const request = put.call(this, buf, key)
      if (key === hash) { IDBObjectStore.prototype.put = put; this.transaction.abort() }
      return request
    }
  }, inventory['ocr-eng'].hash)
  await page.getByLabel('识别语言', { exact: true }).selectOption('eng')
  await btn('重试').waitFor()
  assert.deepEqual(await stored(), ['ocr-chi', 'ocr-core', 'ocr-wasm'])
  assert.deepEqual(await retained(), ['ocr-core', 'ocr-wasm'])
  await btn('重试').click()
  await btn('开始处理').waitFor()
  assert.deepEqual(await retained(), ['ocr-core', 'ocr-eng', 'ocr-wasm'])
  assert.deepEqual([...requests].sort(), ['ocr-chi', 'ocr-chi', 'ocr-core', 'ocr-eng', 'ocr-eng', 'ocr-wasm'])
})

test('缩放后读取 EXIF，第一步运行中离页不能从设置清理第二步组件，任务结束后恢复清理', async t => {
  const { page, start, choose, btn, leave, requests, stored } = await session(t)
  await page.waitForFunction(() => !!localStorage.getItem('super-slime.profile.v1'))
  await page.evaluate(() => {
    const key = 'super-slime.profile.v1'
    const profile = JSON.parse(localStorage.getItem(key))
    profile.flows = [{ id: 'cache-flow', name: '缩放并读取照片信息', steps: [
      { id: 'image.resize', options: { width: 160 } }, { id: 'image.exif', options: {} },
    ] }]
    localStorage.setItem(key, JSON.stringify(profile))
  })
  await start()
  await btn('工作流').click()
  await btn('使用工作流').click()
  await choose()
  await btn('运行工作流').waitFor()
  await assert.rejects(page.evaluate(() => Fixture.purge(Fixture.units.find(a => a.id === 'exifr'))), /正在使用/)
  // Hold the real first decode just long enough to exercise Settings from the
  // running workflow. The resumed operation still decodes our real PNG.
  await page.evaluate(() => {
    const original = window.createImageBitmap.bind(window)
    window.createImageBitmap = async function (...args) {
      window.createImageBitmap = original
      await new Promise(resolve => { window.continueDecode = resolve })
      return original(...args)
    }
  })
  await btn('运行工作流').click()
  await page.waitForFunction(() => typeof window.continueDecode === 'function')
  await leave()
  await btn('首页').click()
  await btn('设置').click()
  await btn('清理 exifr').click()
  await btn('确认清理').click()
  await page.locator('.toast').filter({ hasText: /正在使用/ }).waitFor()
  assert.deepEqual(await stored(), ['exifr'])
  await page.evaluate(() => window.continueDecode())
  await leave()
  await page.locator('.dock button').last().click()
  const task = page.locator('.task').first()
  await task.locator('.task-head').filter({ hasText: /处理完成|处理失败/ }).waitFor()
  await task.locator('.task-head').click()
  assert.match(await task.innerText(), /160 × \d+ px/)
  await btn('首页').click()
  await btn('设置').click()
  await btn('清理 exifr').click()
  await btn('确认清理').click()
  await btn('清理 exifr').waitFor({ state: 'detached' })
  assert.deepEqual(await stored(), [])
  assert.deepEqual(requests, ['exifr'])
})

test('队列取消立即解除保留，正在运行的任务直到清理完成才释放，用户主动清理后可重取', async t => {
  const { page, stored, retained, requests } = await session(t)
  await page.evaluate(() => {
    window.statuses = {}
    const enqueue = (id, language) => {
      const controller = new AbortController()
      Fixture.enqueue({
        id, tool: { id: 'pdf.ocr', async run() {
          await new Promise(r => { window.allowCleanup = r })
          return {}
        } },
        files: [new File(['x'], '本地任务.png')], options: { language }, abort: controller, text: '',
        status: 'queued', time: Date.now(), progress: 0, message: '',
      }, job => { statuses[job.id] = job.status })
      return controller
    }
    window.runningJob = enqueue('active', 'chi_sim')
    window.queuedJob = enqueue('waiting', 'eng')
  })
  await page.waitForFunction(() => typeof window.allowCleanup === 'function')
  const clear = id => page.evaluate(id => Fixture.purge(Fixture.units.find(a => a.id === id)), id)
  await assert.rejects(clear('ocr-eng'), /正在使用/)
  await page.evaluate(() => queuedJob.abort())
  await clear('ocr-eng')
  await page.evaluate(() => runningJob.abort())
  await assert.rejects(clear('ocr-chi'), /正在使用/)
  assert.deepEqual(await retained(), ['ocr-chi', 'ocr-core', 'ocr-wasm'])
  await page.evaluate(() => allowCleanup())
  await page.waitForFunction(() => statuses.active === 'cancelled')
  assert.deepEqual(await retained(), [])
  assert.deepEqual(await stored(), ['ocr-chi', 'ocr-core', 'ocr-wasm'])
  await clear('ocr-chi')
  await page.evaluate(() => Fixture.prepareAssets([Fixture.units.find(a => a.id === 'ocr-chi')], new AbortController().signal))
  assert.deepEqual([...requests].sort(), ['ocr-chi', 'ocr-chi', 'ocr-core', 'ocr-wasm'])
})

test('真实语音和抠图资产离页后无常驻 Blob，重开时从本机恢复', {
  skip: missing ? '缺少固定模型，运行 node scripts/mobile-assets.mjs --prepare 取得原件' : false,
}, async t => {
  const { btn, enter, choose, leave, requests, stored, retained } = await session(t)
  const wav = Buffer.alloc(44 + 64000)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  const voice = { name: '两秒 静音.wav', mimeType: 'audio/wav', buffer: wav }
  for (let i = 0; i < 2; i++) for (const [tool, file, format] of [
    ['audio.transcribe', voice, 'speech'], ['image.cutout', picture, 'matte'],
  ]) {
    const names = models.filter(a => a.format === format).map(a => a.id).sort()
    assert.equal(names.length, 3)
    await enter(tool)
    await choose(file)
    await btn('开始处理').waitFor({ timeout: 90000 })
    assert.deepEqual(await retained(), names)
    await leave()
    assert.deepEqual(await retained(), [])
  }
  assert.deepEqual(await stored(), models.map(a => a.id).sort())
  assert.deepEqual([...requests].sort(), models.map(a => a.id).sort())
})
