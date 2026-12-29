/** Real mobile UI in offline Edge, isolated Android bridge fixtures and deterministic time. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { parse } from 'csv-parse/sync'

const edge = [process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const base = 'https://appassets.androidplatform.net/'
const errors = []
const cache = resolve('.cache/mobile-monitor')
const MiB = 1024 ** 2, GiB = 1024 ** 3
let browser, context, directory

before(async () => {
  assert.ok(edge)
  await mkdir(cache, { recursive: true })
  directory = await mkdtemp(join(cache, 'web-'))
  const result = await build({
    entryPoints: { app: 'mobile/app.tsx' }, platform: 'browser', target: 'chrome120', format: 'iife',
    bundle: true, minify: true, write: false, charset: 'utf8', outdir: directory, jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
    plugins: [{ name: 'isolated-registry', setup(b) {
      b.onResolve({ filter: /^super-slime:mobile-/ }, args => ({ path: args.path, namespace: 'local' }))
      b.onLoad({ filter: /.*/, namespace: 'local' }, args => ({
        resolveDir: process.cwd(), contents: args.path.endsWith('-tools') ? `
          import monitor from './mobile/plugins/system-monitor.ts'
          import info from './mobile/plugins/system-info.ts'
          import {Activity, Cpu, HardDrive, FileOutput} from 'lucide-react'
          const tools = [...monitor, ...info]
          export const tokens = Object.fromEntries(tools.map(t => [t.id, []]))
          export const icons = {Activity, Cpu, HardDrive, FileOutput}
          export default tools
        ` : 'export const version="test", assets={}, builtinReader=null',
      }))
    }}],
  })
  const content = ext => result.outputFiles.find(f => f.path.endsWith(ext)).text
  const css = content('.css'), js = content('.js')
  browser = await chromium.launch({
    executablePath: edge, headless: true, args: ['--disable-background-networking'],
    env: { ...process.env, TEMP: directory, TMP: directory },
  })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    permissions: [], isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === base) return route.fulfill({
      contentType: 'text/html;charset=UTF-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; font-src data:" },
      body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    })
    if (url === base + 'app.js') return route.fulfill({ contentType: 'text/javascript;charset=UTF-8', body: js })
    if (url === base + 'app.css') return route.fulfill({ contentType: 'text/css;charset=UTF-8', body: css })
    errors.push(url)
    return route.abort()
  })
  console.log('offline monitor', browser.version(), directory)
})

after(async () => {
  try { assert.deepEqual(errors, []) }
  finally { await context?.close(); await browser?.close() }
})

const button = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' })
const calls = p => p.evaluate(() => window.reads.length)
const profile = p => p.evaluate(() => JSON.parse(localStorage.getItem('super-slime.profile.v1')))
async function fixture(t, mode = 'normal', width = 390) {
  const page = await context.newPage()
  t.after(() => page.close())
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('Unexpected browser download'))
  await page.setViewportSize({ width, height: width === 320 ? 640 : 844 })
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'))
  await page.addInitScript(({ mode, MiB, GiB }) => {
    localStorage.clear()
    window.reads = []
    window.exports = []
    window.mode = mode
    if (mode === 'browser') return
    window.SuperSlimeAndroid = {
      systemSnapshot(scope) {
        const i = window.reads.length
        window.reads.push(scope)
        if (scope !== 'monitor' || window.mode === 'empty') return ''
        if (window.mode === 'throw') throw Error('private-field')
        if (window.mode === 'oversize') return 'x'.repeat(2049)
        const info = { totalMemoryBytes: 8 * GiB, availableMemoryBytes: 2 * GiB - i % 8 * 128 * MiB, lowMemory: false }
        const volume = { totalBytes: 128 * GiB, freeBytes: 20 * GiB, availableBytes: 18 * GiB + i % 8 * 32 * MiB }
        let processCpuMillis = 1200 + i * 625
        if (window.mode === 'absent') {
          info.availableMemoryBytes = -1
          volume.availableBytes = volume.freeBytes + 1
        }
        if (window.mode === 'partial') {
          processCpuMillis = -1
          info.availableMemoryBytes = Number.MAX_SAFE_INTEGER + 1
          volume.availableBytes = 0
        }
        if (window.mode === 'low') { info.lowMemory = true; info.availableMemoryBytes = 0 }
        if (window.mode === 'multi') processCpuMillis = 8700
        if (window.mode === 'reset') processCpuMillis = 1
        return JSON.stringify({ version: 1, info, volume, processCpuMillis, private: 'private-field' })
      },
      saveBase64(name, type, bytes) {
        window.exports.push({ name, type, bytes })
        queueMicrotask(() => dispatchEvent(new CustomEvent('super-slime-save', { detail: { ok: true } })))
        return true
      },
    }
  }, { mode, MiB, GiB })
  await page.goto(base)
  await page.locator('.brandbar').waitFor()
  await page.clock.runFor(12000)
  assert.equal(await calls(page), 0)
  return page
}

async function open(page) {
  await page.getByRole('searchbox').fill('system.monitor')
  await page.locator('[data-tool="system.monitor"] .entry-body').click()
  await page.locator('.monitor').waitFor()
  await page.waitForFunction(() => window.reads.length > 0, null, { polling: 25 })
}

async function exportCsv(page) {
  const index = await page.evaluate(() => window.exports.length)
  await button(page, /导出 CSV/).click()
  await page.waitForFunction(i => window.exports.length > i, index, { polling: 25 })
  const saved = await page.evaluate(i => window.exports[i], index)
  assert.match(saved.name, /^资源监控_\d+\.csv$/)
  assert.equal(saved.type, 'text/csv')
  const csv = Buffer.from(saved.bytes, 'base64').toString('utf8')
  assert.ok(csv.startsWith('\ufeff'))
  assert.doesNotMatch(csv, /private-field|processCpuMillis|NaN|Infinity/)
  return parse(csv, { bom: true })
}

test('原生前台才采样，物理内存、可用空间和宿主 CPU 的数值、变化及 CSV 均可核验', async t => {
  const p = await fixture(t)
  await open(p)
  await p.getByText('等待下一次采样').waitFor()
  assert.equal(await calls(p), 1)
  await p.screenshot({ path: join(directory, 'monitor-initial.png'), animations: 'disabled' })
  assert.equal(await p.locator('progress').first().getAttribute('value'), '75')
  assert.match(await p.locator('.monitor').innerText(), /18.00 GiB/)
  await p.clock.runFor(4999)
  assert.equal(await calls(p), 1)
  await p.clock.runFor(1)
  await p.getByText('12.50%').waitFor()
  assert.equal(await calls(p), 2)
  assert.equal(await p.locator('.monitor-spark').count(), 2)
  const text = await p.locator('.monitor').innerText()
  assert.match(text, /较上次 −128.00 MiB/)
  assert.match(text, /较上次 \+32.00 MiB/)
  assert.match(text, /已用 108.00 GiB/)
  assert.deepEqual(await p.evaluate(() => window.exports), [])
  const [header, initial, second] = await exportCsv(p)
  assert.equal(header.length, 12)
  assert.match(header[11], /宿主进程 CPU/)
  assert.deepEqual(initial.slice(1), ['', 8 * GiB, 2 * GiB, '', 6 * GiB, 75, '否', 128 * GiB, 18 * GiB, '', ''].map(String))
  assert.equal(Date.parse(second[0]) - Date.parse(initial[0]), 5000)
  assert.deepEqual(second.slice(1), [5000, 8 * GiB, 2 * GiB - 128 * MiB, -128 * MiB, 6 * GiB + 128 * MiB, 76.56, '否', 128 * GiB, 18 * GiB + 32 * MiB, 32 * MiB, 12.5].map(String))
  await p.clock.runFor(15000)
  assert.equal(await calls(p), 2)
})

test('暂停、失焦、隐藏、离页和系统返回均终止采样，继续后不跨间隔计算增量', async t => {
  const p = await fixture(t)
  await open(p)
  await button(p, '暂停').click()
  await p.clock.runFor(30000)
  assert.equal(await calls(p), 1)
  await button(p, '继续').click()
  await p.clock.runFor(5000)
  assert.equal(await calls(p), 3)
  for (const event of ['blur', 'pagehide', 'visibilitychange']) {
    await p.evaluate(type => {
      if (type === 'visibilitychange') {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event(type))
        delete document.hidden
      } else dispatchEvent(new Event(type))
      dispatchEvent(new Event('focus'))
    }, event)
    await button(p, '继续').waitFor()
    const before = await calls(p)
    await p.clock.runFor(20000)
    assert.equal(await calls(p), before)
    await button(p, '继续').click()
    await p.getByText('等待下一次采样').waitFor()
    assert.equal(await calls(p), before + 1)
  }
  const data = await exportCsv(p)
  for (const r of [data[2], ...data.slice(4)]) for (const i of [1, 4, 10, 11]) assert.equal(r[i], '')
  await button(p, '继续').click()
  await button(p, '收藏').click()
  await button(p, '返回').click()
  await p.locator('.brandbar').waitFor()
  const n = await calls(p)
  await p.clock.runFor(60000)
  assert.equal(await calls(p), n)
  const prefs = await profile(p)
  assert.deepEqual(prefs.recent, ['system.monitor'])
  assert.deepEqual(prefs.favorites, ['system.monitor'])
  assert.doesNotMatch(JSON.stringify(prefs), /8589934592|availableMemory|cpuMillis/)
  await open(p)
  await button(p, '导出 CSV · 1').waitFor()
  assert.equal(await p.evaluate(() => window.superSlimeBack()), true)
  await p.locator('.brandbar').waitFor()
  await p.clock.runFor(60000)
  assert.equal(await calls(p), n + 1)
})

test('无桥环境隐藏工具，异常只显示本地提示，部分缺值、低内存、进程重置和多核按实展示', async t => {
  const web = await fixture(t, 'browser')
  assert.equal(await web.locator('[data-tool="system.monitor"]').count(), 0)
  await web.getByRole('searchbox').fill('system.monitor')
  assert.equal(await web.locator('[data-tool="system.monitor"]').count(), 0)
  await web.close()
  const p = await fixture(t, 'throw')
  await open(p)
  for (const mode of ['empty', 'oversize', 'absent', 'partial']) {
    await p.getByRole('alert').waitFor()
    assert.doesNotMatch(await p.locator('body').innerText(), /private-field/)
    assert.equal(await button(p, /导出 CSV/).isDisabled(), true)
    const n = await calls(p)
    await p.clock.runFor(15000)
    assert.equal(await calls(p), n)
    await p.evaluate(m => { window.mode = m }, mode)
    await button(p, '重试').click()
  }
  await p.getByText('0 B', { exact: true }).waitFor()
  assert.equal(await p.getByText('当前读数不可用').count(), 2)
  await p.evaluate(() => { window.mode = 'low' })
  await p.clock.runFor(5000)
  await p.getByText('内存偏低').waitFor()
  assert.equal(await p.locator('progress').first().getAttribute('value'), '100')
  await p.evaluate(() => { window.mode = 'reset' })
  await p.clock.runFor(5000)
  await p.getByText('等待下一次采样').waitFor()
  await p.evaluate(() => { window.mode = 'multi' })
  await p.clock.runFor(5000)
  await p.getByText('173.98%').waitFor()
  const rows = await exportCsv(p)
  assert.equal(rows[1][3], '')
  assert.equal(rows[1][9], '0')
  assert.equal(rows[2][7], '是')
  assert.equal(rows[3][11], '')
  assert.equal(rows[4][11], '173.98')
})

test('320px 窄屏、暗色和横屏均无横向截断，长时间前台只留最近 120 条', async t => {
  const p = await fixture(t, 'normal', 320)
  await open(p)
  await p.clock.runFor(5000 * 127)
  await button(p, '导出 CSV · 120').waitFor()
  assert.equal(await calls(p), 128)
  assert.equal(await p.locator('.monitor-spark').count(), 3)
  for (const [width, height, colorScheme] of [[320,640,'light'], [390,844,'dark'], [700,350,'light']]) {
    await p.setViewportSize({ width, height })
    await p.emulateMedia({ colorScheme })
    await p.locator('html[data-theme="' + colorScheme + '"]').waitFor()
    const bad = await p.evaluate(() => [...document.querySelectorAll('.monitor,.monitor *')].filter(el =>
      el instanceof HTMLElement && el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(e => e.className))
    assert.deepEqual(bad, [])
    const footer = await p.locator('.action-footer').boundingBox()
    assert.ok(footer.y + footer.height <= height + 1)
    await p.screenshot({ path: join(directory, `monitor-${width}.png`), animations: 'disabled' })
  }
  const csv = await exportCsv(p)
  assert.equal(csv.length, 121)
  assert.equal(Date.parse(csv.at(-1)[0]) - Date.parse(csv[1][0]), 119 * 5000)
})

test('无焦点直接进入时连首次读取也暂停，恢复后读取期间桥不可用则保留旧读数并停止', async t => {
  const p = await fixture(t, 'normal', 320)
  await p.evaluate(() => Object.defineProperty(document, 'hasFocus', { value: () => false, configurable: true }))
  await p.getByRole('searchbox').fill('system.monitor')
  await p.locator('[data-tool="system.monitor"] .entry-body').click()
  await button(p, '继续').waitFor()
  await p.clock.runFor(15000)
  assert.equal(await calls(p), 0)
  await p.evaluate(() => { delete document.hasFocus })
  await button(p, '继续').click()
  await button(p, '导出 CSV · 1').waitFor()
  await p.evaluate(() => { window.mode = 'empty' })
  await p.clock.runFor(5000)
  await button(p, '重试').waitFor()
  await p.clock.runFor(15000)
  assert.equal(await calls(p), 2)
  assert.equal((await exportCsv(p)).length, 2)
})
