import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const key = 'super-slime.profile.v1'
const marker = 'SYNTHETIC-PROFILE-DO-NOT-ECHO'
const flow = { id: 'sample-flow', name: '二维码加署名', steps: [
  { id: 'image.qrcode', options: { format: 'png' } }, { id: 'image.watermark', options: { text: '测试文字' } },
] }
const defaults = { theme: 'system', palette: 'classic', favorites: [], recent: [], hidden: [], defaults: {}, flows: [] }
const errors = []
let browser, js, css
before(async () => {
  const edge = [process.env.SUPER_SLIME_TEST_EDGE,
    ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .map(dir => join(dir, 'Microsoft/Edge/Application/msedge.exe'))].find(p => p && existsSync(p))
  assert.ok(edge, '请通过 SUPER_SLIME_TEST_EDGE 指定 Edge')
  const bundle = await build({
    entryPoints: ['mobile/app.tsx'], outdir: 'fixture', write: false, bundle: true,
    platform: 'browser', format: 'iife', target: 'chrome120', jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
    plugins: [{ name: 'profile-fixture', setup(b) {
      b.onResolve({ filter: /^super-slime:mobile-/ }, args => ({ path: args.path, namespace: 'fixture' }))
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
        resolveDir: process.cwd(), contents: args.path.endsWith('-tools') ? `
          import monitor from './mobile/plugins/system-monitor.ts'
          import {editors} from './mobile/plugins/images/edit.ts'
          import {codes} from './mobile/plugins/images/qr.ts'
          const tools=[...monitor,...editors,...codes]
          export const icons={},tokens=Object.fromEntries(tools.map(t=>[t.id,[]]))
          export default tools
        ` : 'export const builtinReader=null, version="test", assets={}',
      }))
    }}],
  })
  js = bundle.outputFiles.find(f => f.path.endsWith('.js')).text
  css = bundle.outputFiles.find(f => f.path.endsWith('.css')).text
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
})
after(async () => {
  await browser?.close()
  assert.deepEqual(errors, [])
})

async function fixture(t, { raw = null, native = false, fail = '' } = {}) {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', isMobile: true,
    hasTouch: true, viewport: { width: 320, height: 720 }, locale: 'zh-CN', colorScheme: 'light' })
  t.after(() => context.close())
  const origin = native ? 'https://appassets.androidplatform.net/' : 'https://local.test/'
  await context.route('**/*', async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html;charset=utf-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:" },
      body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    })
    if (url === origin + 'app.js') return route.fulfill({ body: js, contentType: 'text/javascript;charset=utf-8' })
    if (url === origin + 'app.css') return route.fulfill({ body: css, contentType: 'text/css' })
    errors.push('unexpected request')
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror', () => errors.push('unhandled page error'))
  page.on('console', m => { if (m.text().includes(marker)) errors.push('logged profile content') })
  await page.addInitScript(({ key, raw, native, fail, marker }) => {
    const storage = window.localStorage
    const initial = !sessionStorage.seeded
    if (initial && raw !== null) storage.setItem(key, raw)
    sessionStorage.seeded = '1'
    if (native) window.SuperSlimeAndroid = {
      systemSnapshot: () => JSON.stringify({ version: 1, processCpuMillis: 1000,
        info: { totalMemoryBytes: 8e9, availableMemoryBytes: 2e9, lowMemory: false },
        volume: { totalBytes: 128e9, freeBytes: 20e9, availableBytes: 18e9 } }),
    }
    const { getItem, setItem } = Storage.prototype
    window.rawProfile = () => getItem.call(storage, key)
    window.writes = []
    window.failWrite = initial && fail === 'write'
    Storage.prototype.setItem = function (k, v) {
      if (this === storage) {
        window.writes.push(k)
        if (window.failWrite) throw new DOMException(marker, 'QuotaExceededError')
      }
      setItem.call(this, k, v)
    }
    if (initial && fail === 'read') Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException(marker, 'SecurityError') },
    })
    if (initial && fail === 'theme') {
      const match = window.matchMedia.bind(window)
      let first = true
      window.matchMedia = query => {
        if (first && query.includes('prefers-color-scheme')) {
          first = false
          return { matches: true }
        }
        return match(query)
      }
    }
  }, { key, raw, native, fail, marker })
  const ready = async () => {
    await page.locator('.hero').waitFor()
    await page.waitForFunction(() => !!document.documentElement.dataset.theme)
  }
  await page.goto(origin)
  await ready()
  const button = name => page.getByRole('button', { name, exact: true }).first()
  const open = async id => {
    await page.getByLabel('搜索工具').fill(id)
    await page.locator('[data-tool="'+id+'"] .entry-body').click()
  }
  return {
    page, button, open,
    reload: async () => { await page.reload(); await ready() },
    value: () => page.evaluate(() => window.rawProfile()),
    writes: () => page.evaluate(() => window.writes),
  }
}

for (const native of [false, true]) test((native ? 'Android 桥接' : '浏览器')+'首次写入与重开保留默认参数、主题、收藏和使用记录', async t => {
  const { page, button, open, reload, value, writes } = await fixture(t, { native })
  assert.deepEqual(JSON.parse(await value()), defaults)
  assert.deepEqual(await writes(), [key])
  await button('设置').click()
  await button('深色').click()
  await button('墨黑').click()
  await button('返回').click()
  await open('image.resize')
  await button('收藏').click()
  const width = page.getByLabel('宽度（像素）', { exact: true })
  await width.fill('352')
  await button('保存为默认参数').click()
  await button('返回').click()
  const id = native ? 'system.monitor' : 'image.qrcode'
  await open(id)
  if (!native) {
    await page.getByLabel('输入内容', { exact: true }).fill(marker)
    await button('开始处理').click()
    await page.locator('.output .download').waitFor()
  }
  await page.waitForFunction(() => JSON.parse(window.rawProfile()).recent.length === 1)
  const raw = await value(), prefs = JSON.parse(raw)
  assert.ok(!raw.includes(marker))
  assert.equal(prefs.defaults['image.resize'].width, 352)
  assert.deepEqual(prefs.recent, [id])
  assert.deepEqual(prefs.favorites, ['image.resize'])
  await reload()
  assert.equal(await value(), raw)
  assert.deepEqual(await writes(), [])
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'ink')
  await open('image.resize')
  await button('取消收藏').waitFor()
  assert.equal(await width.inputValue(), '352')
})

test('错误字段逐项恢复，保留工作流参数和停用项，主动修改前不改写旧记录', async t => {
  const disabled = { ...flow, id: 'other', steps: [flow.steps[0], { id: 'image.rotate', options: {} }] }
  const raw = JSON.stringify({ favorites: null, recent: { bogus: marker }, theme: 'dark', palette: [],
    hidden: ['image.rotate', 'image.rotate', false, null, 'missing.tool'], extra: marker,
    defaults: { 'image.resize': { width: '193', height: {}, fit: 'retired' }, 'image.watermark': { text: marker }, 'image.convert': false },
    flows: [flow, flow, null, { ...flow, id: 'bad', steps: [flow.steps[0], { id: 'image.watermark', options: { text: {} } }] }, disabled],
  })
  const { page, button, open, reload, value, writes } = await fixture(t, { raw })
  await button('设置').click()
  await page.getByText(/已保留旧记录/).waitFor()
  await button('深色').click()
  assert.equal(await page.evaluate(() => document.body.innerText.includes('SYNTHETIC-')), false)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await button('返回').click()
  await button('工作流').click()
  assert.equal(await page.locator('.flow').count(), 2)
  assert.equal(await button('请先启用相应工具').isDisabled(), true)
  await button('使用工作流').click()
  await page.getByLabel('输入内容', { exact: true }).fill('仅用于本地测试')
  await button('运行工作流').click()
  await page.locator('.output .download').waitFor()
  assert.equal(await value(), raw)
  assert.deepEqual(await writes(), [])
  await reload()
  await open('image.resize')
  assert.equal(await page.getByLabel('宽度（像素）', { exact: true }).inputValue(), '193')
  assert.equal(await page.getByLabel('缩放方式', { exact: true }).inputValue(), 'inside')
  await button('收藏').click()
  await page.waitForFunction(() => window.writes.length === 1)
  const updated = await value()
  assert.ok(!updated.includes(marker))
  assert.deepEqual(JSON.parse(updated), { ...defaults, favorites: ['image.resize'], theme: 'dark',
    defaults: { 'image.resize': { width: 193 }, 'image.watermark': {} }, hidden: ['image.rotate'], flows: [flow, disabled] })
  assert.deepEqual(await writes(), [key])
  await reload()
  await button('设置').click()
  assert.equal(await page.getByText(/已保留旧记录/).count(), 0)
})

test('不可读 JSON、错误根结构以及非数组列表在启动、浏览和自动最近使用时原样保留', async t => {
  const invalid = [marker+'{', '', 'null', '[]', '"text"', '0', 'false',
    JSON.stringify({ favorites: [null, {}, 'image.resize'], hidden: {}, recent: false, defaults: [], flows: 'broken' })]
  const { page, button, open, value, writes, reload } = await fixture(t, { native: true, raw: invalid[0] })
  for (const raw of invalid) {
    if (raw !== invalid[0]) {
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, raw])
      await reload()
    }
    assert.equal(await value(), raw)
    assert.deepEqual(await writes(), [])
    await button('设置').click()
    await page.getByText(/已保留旧记录/).waitFor()
    await button('返回').click()
    await open('system.monitor')
    await button('返回').click()
    await button('清空搜索').click()
    await button('工具').click()
    await button('最近').click()
    await page.locator('[data-tool="system.monitor"] .entry-body').waitFor()
    await button('首页').click()
    assert.equal(await value(), raw)
    assert.deepEqual(await writes(), [])
  }
  await button('切换明暗').click()
  await page.waitForFunction(() => window.writes.length > 0)
  assert.deepEqual(JSON.parse(await value()), { ...defaults, theme: 'dark', favorites: ['image.resize'], recent: ['system.monitor'] })
})

test('存储读权限受阻时不覆盖旧记录，同一会话仅提示一次，重开恢复', async t => {
  const raw = JSON.stringify({ theme: 'light', palette: 'ink', flows: [flow] })
  const { page, button, reload, value, writes } = await fixture(t, { raw, fail: 'read' })
  await button('设置').click()
  await page.getByText(/无法读取本机偏好/).waitFor()
  await button('深色').click()
  await page.locator('.toast').filter({ hasText: '本次会话' }).click()
  await button('墨黑').click()
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'ink')
  assert.equal(await page.locator('.toast').count(), 0)
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  assert.deepEqual(await writes(), [])
  assert.equal(await value(), raw)
  await reload()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  assert.equal(await page.locator('html').getAttribute('data-palette'), 'ink')
  await button('工作流').click()
  await button('使用工作流').waitFor()
  assert.equal(await value(), raw)
})

test('写入失败不清空旧值，不反复提示，后续主动设置可重试并保存所有会话改动', async t => {
  const raw = JSON.stringify({ flows: [flow], favorites: ['image.resize'] })
  const { page, button, open, reload, writes, value } = await fixture(t, { raw, native: true, fail: 'write' })
  await button('设置').click()
  await button('深色').click()
  await page.getByText(/偏好保存失败/).waitFor()
  await page.locator('.toast').filter({ hasText: '本次会话' }).click()
  await button('墨黑').click()
  await page.waitForFunction(() => window.writes.length === 2)
  assert.equal(await page.locator('.toast').count(), 0)
  assert.equal(await value(), raw)
  await button('返回').click()
  await open('system.monitor')
  await button('返回').click()
  assert.deepEqual(await writes(), [key, key])
  assert.equal(await value(), raw)
  await page.evaluate(() => { window.failWrite = false })
  await button('设置').click()
  await button('浅色').click()
  await page.getByText(/偏好保存失败/).waitFor({ state: 'hidden' })
  const expected = { ...defaults, ...JSON.parse(raw), theme: 'light', palette: 'ink', recent: ['system.monitor'] }
  assert.deepEqual(JSON.parse(await value()), expected)
  await reload()
  assert.deepEqual(JSON.parse(await value()), expected)
  assert.deepEqual(await writes(), [])
})

test('首次初始化失败时使用记录不反复写入，恢复存储后可用原主题重试', async t => {
  const { page, button, open, reload, writes, value } = await fixture(t, { native: true, fail: 'write' })
  assert.equal(await value(), null)
  assert.deepEqual(await writes(), [key])
  await open('system.monitor')
  await button('返回').click()
  assert.equal(await page.locator('.toast').count(), 0)
  assert.deepEqual(await writes(), [key])
  await button('设置').click()
  await page.getByText(/偏好保存失败/).waitFor()
  await page.evaluate(() => { window.failWrite = false })
  await button('系统').click()
  await page.getByText(/偏好保存失败/).waitFor({ state: 'hidden' })
  assert.deepEqual(await writes(), [key, key])
  await reload()
  assert.deepEqual(JSON.parse(await value()), { ...defaults, recent: ['system.monitor'] })
})

test('系统主题在首次渲染与注册监听之间变化时立即同步，后续跟随系统', async t => {
  const { page, value } = await fixture(t, { fail: 'theme' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  assert.deepEqual(JSON.parse(await value()), defaults)
})
