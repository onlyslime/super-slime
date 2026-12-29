/** Offline WebView contract tests. The native samples contain no real device identifiers. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const base = 'https://appassets.androidplatform.net/'
let browser, context, script
const errors = []
const GiB = 1024 ** 3
const info = {
  androidVersion: '14', apiLevel: 34, logicalProcessors: 8,
  totalMemoryBytes: 6 * GiB, availableMemoryBytes: GiB, lowMemory: false,
}
const volume = { totalBytes: 128 * GiB, freeBytes: 20 * GiB, availableBytes: 18 * GiB }
const snapshot = { version: 1, info, volume }

before(async () => {
  assert.ok(edge)
  const result = await build({
    entryPoints: ['mobile/plugins/system-info.ts'], platform: 'browser', target: 'chrome120', format: 'iife',
    bundle: true, minify: true, write: false, charset: 'utf8', globalName: 'DeviceTools',
  })
  script = result.outputFiles[0].text
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    permissions: [], isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === base) return route.fulfill({
      contentType: 'text/html;charset=UTF-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'" },
      body: '<meta name="viewport" content="width=device-width"><title>本地设备概况</title>',
    })
    if (url === base + 'tools.js') return route.fulfill({ contentType: 'text/javascript;charset=UTF-8', body: script })
    errors.push(url)
    return route.abort()
  })
  console.log('device plugins', browser.version(), Buffer.byteLength(script), 'gzip', gzipSync(script).length)
})

after(async () => {
  try { assert.deepEqual(errors, []) }
  finally { await context?.close(); await browser?.close() }
})

async function pageFor(t, mode = 'android') {
  const page = await context.newPage()
  t.after(() => page.close())
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('未经点击的自动下载'))
  const local = mode === 'file'
  if (local) {
    // Keep a real file: origin without depending on built APK assets or temp files.
    await page.goto(pathToFileURL(resolve('tests/mobile-device.test.mjs')).href)
    await page.setContent('<!doctype html><meta charset="utf-8"><title>独立 HTML</title>')
    assert.equal(await page.evaluate(() => location.protocol), 'file:')
  } else await page.goto(base)
  await page.evaluate(({ mode, sample }) => {
    window.calls = []
    window.reply = sample
    const spy = () => { throw new Error('权限、剪贴板或存储接口不应被主动调用') }
    window.showOpenFilePicker = window.showSaveFilePicker = window.showDirectoryPicker = spy
    const deny = (name, key) => Object.defineProperty(name, key, { configurable: true, get: spy })
    for (const key of ['userAgent','userAgentData','platform','geolocation','clipboard','permissions','mediaDevices']) deny(navigator, key)
    if (mode === 'android') {
      window.SuperSlimeAndroid = {
        systemSnapshot(scope) {
          window.calls.push(scope)
          if (window.reply === 'throw') throw new Error('private-field-value')
          return typeof window.reply === 'string' ? window.reply : JSON.stringify(window.reply)
        },
        requestPaste: spy, copyText: spy, beginSave: spy, saveBase64: spy,
      }
      deny(navigator, 'hardwareConcurrency')
      deny(navigator, 'deviceMemory')
      deny(navigator, 'storage')
    } else if (!['file', 'browser'].includes(mode)) {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 4 })
      Object.defineProperty(navigator, 'deviceMemory', { value: 2 })
      if (mode === 'missing') Object.defineProperty(navigator, 'storage', { value: undefined })
      else Object.defineProperty(navigator, 'storage', { value: {
        async estimate() {
          window.calls.push('estimate')
          if (mode === 'denied') throw new Error('private-field-value')
          return { usage: 1000, quota: 50000, usageDetails: { localStorage: 1000, folder: 'private-field-value' } }
        },
        async persisted() { window.calls.push('persisted'); return false },
        persist: spy, getDirectory: spy,
      } })
    }
  }, { mode, sample: snapshot })
  await page.addScriptTag(local ? { content: script } : { url: base + 'tools.js' })
  assert.deepEqual(await page.evaluate(() => window.calls), [], '注册时不能自动采集')
  return page
}

async function run(page, id, options = {}) {
  return page.evaluate(async ({ id, options }) => {
    const tool = DeviceTools.default.find(t => t.id === 'system.' + id)
    if (!tool || tool.category !== 'system' || tool.input !== 'none' || tool.engines?.length) throw new Error('工具描述无效')
    const values = []
    const controller = new AbortController()
    if (options.before) controller.abort()
    const result = await tool.run({
      files: [], text: '', options: {}, signal: controller.signal,
      progress(n) {
        if (!Number.isFinite(n) || n < (values.at(-1) ?? 0) || n > 1) throw new Error('进度无效')
        values.push(n)
        if (n >= options.abort) controller.abort()
      },
    })
    if (values[0] !== 0 || values.at(-1) !== 1) throw new Error('进度不完整')
    const outputs = []
    for (const { name, blob } of result.outputs ?? []) {
      if (!blob.size || blob.size > 8192 || !/^application\/json/.test(blob.type)) throw new Error('导出文件无效')
      outputs.push({ name, json: JSON.parse(await blob.text()) })
    }
    return { summary: result.summary, table: result.table, outputs }
  }, { id, options })
}

test('Android 点击才读取，系统、存储和完整报告访问各自范围，导出 JSON 严格限字段', async t => {
  const page = await pageFor(t)
  assert.deepEqual(await page.evaluate(() => DeviceTools.default.map(t => t.id).sort()), ['system.disks', 'system.export', 'system.info'])
  await page.evaluate(() => {
    window.reply.user = 'private-field-value'
    window.reply.volume.path = 'private-field-value'
    window.reply.info.serial = 'private-field-value'
  })
  const system = await run(page, 'info')
  assert.match(JSON.stringify(system.table), /逻辑处理器/)
  assert.match(JSON.stringify(system.table), /Android/)
  assert.doesNotMatch(JSON.stringify(system.table), /private-field-value|存储卷/)
  const disk = await run(page, 'disks')
  assert.match(JSON.stringify(disk.table), /18(\.0+)? GiB/)
  assert.doesNotMatch(JSON.stringify(disk.table), /private-field-value|逻辑处理器/)
  const report = await run(page, 'export')
  assert.equal(report.outputs.length, 1)
  assert.match(report.outputs[0].name, /\.json$/)
  const { json } = report.outputs[0]
  assert.equal(json.source, 'android')
  assert.equal(json.schema, 'super-slime/mobile-system/1')
  assert.deepEqual(json.info, info)
  assert.deepEqual(json.volume, volume)
  assert.doesNotMatch(JSON.stringify(report), /private-field-value|userAgent|clipboard/)
  assert.deepEqual(await page.evaluate(() => window.calls), ['info','disks','both'])
  assert.equal(await page.evaluate(() => localStorage.length), 0)
})

test('Android 部分字段为空、负数、超界、内存偏低和磁盘已满均按实际值显示', async t => {
  const page = await pageFor(t)
  await page.evaluate(() => {
    Object.assign(window.reply.info, { androidVersion: '../private', apiLevel: -1, logicalProcessors: .5, availableMemoryBytes: 0, lowMemory: true })
    Object.assign(window.reply.volume, { availableBytes: 0 })
  })
  const result = await run(page, 'export')
  assert.match(JSON.stringify(result.table), /内存偏低/)
  assert.match(JSON.stringify(result.table), /0 B/)
  assert.deepEqual(result.outputs[0].json.info, { ...info, androidVersion: null, apiLevel: null, logicalProcessors: null, availableMemoryBytes: 0, lowMemory: true })
  assert.equal(result.outputs[0].json.volume.availableBytes, 0)
  await page.evaluate(() => {
    window.reply.info.totalMemoryBytes = Number.MAX_SAFE_INTEGER + 1
    window.reply.volume.availableBytes = window.reply.volume.freeBytes + 1
  })
  const second = await run(page, 'export')
  assert.equal(second.outputs[0].json.info.totalMemoryBytes, null)
  assert.equal(second.outputs[0].json.info.lowMemory, null)
  assert.deepEqual(second.outputs[0].json.volume, { totalBytes: null, freeBytes: null, availableBytes: null })
  assert.match(JSON.stringify(second.table), /无法获取/)
})

test('Android 失去前台、版本错误、不完整或异常桥接数据不得触发浏览器降级和自动保存', async t => {
  const page = await pageFor(t)
  for (const invalid of ['', 'not json', 'throw', 'a'.repeat(2049), null, {}, { version: 2, info, volume }, { version: 1, info }]) {
    await page.evaluate(value => { window.reply = value }, invalid)
    await assert.rejects(run(page, 'export'), /无法读取 Android 概况/)
  }
  await page.evaluate(value => { window.reply = value }, snapshot)
  await assert.rejects(run(page, 'info', { before: true }), /AbortError|aborted/i)
  assert.deepEqual(await page.evaluate(() => window.calls), Array(8).fill('both'))
  await assert.rejects(run(page, 'export', { abort: 1 }), /AbortError|aborted/i)
  assert.equal((await run(page, 'export')).outputs.length, 1)
})

test('HTML 只显示浏览器提供的近似容量，站点配额和可清理状态单独标注', async t => {
  const page = await pageFor(t, 'mock')
  const cpu = await run(page, 'info')
  assert.match(JSON.stringify(cpu.table), /2 GiB/)
  assert.match(JSON.stringify(cpu.table), /浏览器/)
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  const disk = await run(page, 'disks')
  assert.match(JSON.stringify(disk.table), /站点配额/)
  assert.match(JSON.stringify(disk.table), /可被清理/)
  assert.doesNotMatch(JSON.stringify(disk.table), /设备内存/)
  const report = await run(page, 'export')
  const { json } = report.outputs[0]
  assert.equal(json.source, 'browser')
  assert.equal(json.volume, undefined)
  assert.deepEqual(json.info, { logicalProcessors: 4, approximateMemoryGiB: 2 })
  assert.deepEqual(json.origin, { usageBytes: 1000, quotaBytes: 50000, persistent: false })
  assert.deepEqual(await page.evaluate(() => window.calls), ['estimate','persisted','estimate','persisted'])
  assert.doesNotMatch(JSON.stringify(report), /private-field-value|usageDetails|userAgent/)
})

test('HTML 存储接口被拒绝或缺失时保护其余功能，不注册没有接口的存储工具', async t => {
  const denied = await pageFor(t, 'denied')
  const report = await run(denied, 'export')
  assert.deepEqual(report.outputs[0].json.origin, { usageBytes: null, quotaBytes: null, persistent: false })
  assert.doesNotMatch(JSON.stringify(report), /private-field-value/)
  await denied.evaluate(() => { navigator.storage.persisted = async () => { throw Error('拒绝读取') } })
  await assert.rejects(run(denied, 'disks'), /未提供站点存储信息/)
  const empty = await pageFor(t, 'missing')
  assert.deepEqual(await empty.evaluate(() => DeviceTools.default.map(t => t.id).sort()), ['system.export', 'system.info'])
  assert.equal((await run(empty, 'export')).outputs[0].json.info.logicalProcessors, 4)
})

test('实际离线 file URL 与 HTTPS 本地源均能读取浏览器公开数据并回读 JSON 成品', async t => {
  for (const mode of ['file', 'browser']) {
    const page = await pageFor(t, mode)
    const count = await page.evaluate(() => navigator.hardwareConcurrency)
    const system = await run(page, 'info')
    assert.equal(system.table.rows[0][1], String(count))
    const storage = await run(page, 'disks')
    assert.match(JSON.stringify(storage.table), /站点配额/)
    const { json } = (await run(page, 'export')).outputs[0]
    assert.equal(json.info.logicalProcessors, count)
    assert.equal(json.source, 'browser')
    assert.equal(json.volume, undefined)
    assert.ok(Number.isSafeInteger(json.origin.quotaBytes) && json.origin.quotaBytes > 0)
    assert.ok(Number.isSafeInteger(json.origin.usageBytes) && json.origin.usageBytes >= 0)
    assert.equal(typeof json.origin.persistent, 'boolean')
    assert.ok(Number.isFinite(Date.parse(json.generatedAt)))
    assert.ok(!JSON.stringify(json).includes('appassets') && !JSON.stringify(json).includes('mobile-device.test.mjs'))
  }
})
