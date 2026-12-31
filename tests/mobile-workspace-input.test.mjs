/**
 * First-use checks in a mobile Edge context. The real workspace, picker and
 * job queue run offline. Serve only local npm assets needed by successful jobs.
 */
import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { PDFDocument } from 'pdf-lib'
import sharp from 'sharp'
import { vendors } from '../scripts/vendor-mobile.mjs'
import { readVendor } from '../scripts/mobile-assets.mjs'

const edge = [process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(dir => join(dir, 'Microsoft/Edge/Application/msedge.exe')),
].find(p => p && existsSync(p))
const origin = 'https://appassets.androidplatform.net/'
const assets = await vendors()
const urls = new Map(Object.values(assets).map(a => [a.url, a]))
const errors = []
let browser, js, css

before(async () => {
  assert.ok(edge, '请通过 SUPER_SLIME_TEST_EDGE 指定 Edge')
  const bundle = await build({
    entryPoints: ['mobile/app.tsx'], outdir: 'fixture', write: false, bundle: true,
    platform: 'browser', format: 'iife', target: 'chrome120', jsx: 'automatic', minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl' },
    plugins: [{ name: 'workspace-fixture', setup(b) {
      b.onResolve({ filter: /^super-slime:mobile-/ }, args => ({ path: args.path, namespace: 'fixture' }))
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
        resolveDir: process.cwd(),
        contents: args.path.endsWith('-tools') ? `
          import pdf from './mobile/plugins/pdf.ts'
          import speech from './mobile/plugins/speech.ts'
          import cutout from './mobile/plugins/cutout.ts'
          import subtitles from './mobile/plugins/subtitles.ts'
          import media from './mobile/plugins/media.ts'
          const tools=[...pdf,...speech,...cutout,...subtitles,...media]
          export const icons={}, tokens=Object.fromEntries(tools.map(t=>[t.id,[]]))
          export default tools
        ` : 'export const builtinReader=null, version="test", assets='+JSON.stringify(assets),
      }))
      b.onResolve({ filter: /^(?:pdf-lib|jsqr|exifr|mediabunny)$/ }, a => ({ path: a.path, namespace: 'vendor' }))
      b.onLoad({ filter: /.*/, namespace: 'vendor' }, a => ({ contents: 'module.exports=globalThis.__slimeVendor('+JSON.stringify(a.path)+')' }))
    }}],
  })
  js = Buffer.from(bundle.outputFiles.find(f => f.path.endsWith('.js')).contents)
  css = Buffer.from(bundle.outputFiles.find(f => f.path.endsWith('.css')).contents)
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
})
after(async () => {
  await browser?.close()
  assert.deepEqual(errors, [])
})

const image = async (w, h, name = '中文 样本.png') => ({
  name, mimeType: 'image/png',
  buffer: await sharp({ create: { width: w, height: h, channels: 3, background: '#427bbb' } }).png().toBuffer(),
})
const picture = await image(248, 208)
const clip = audio => ({
  name: audio ? '带 音轨.mp4' : '无 音轨.mp4', mimeType: 'video/mp4',
  buffer: execFileSync(process.env.SUPER_SLIME_TEST_FFMPEG || 'ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=256x192:d=2',
    ...(audio ? ['-f', 'lavfi', '-i', 'sine=frequency=340:duration=2', '-c:a', 'aac'] : ['-an']),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov', 'pipe:1',
  ], { windowsHide: true }),
})

async function session(t, id, width = 390) {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', isMobile: true,
    hasTouch: true, viewport: { width, height: 780 }, locale: 'zh-CN' })
  t.after(() => context.close())
  const requests = []
  const page = await context.newPage()
  page.setDefaultTimeout(18000)
  page.on('pageerror', err => errors.push(err.message))
  await context.route('**/*', async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html;charset=utf-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self' blob:; connect-src https://cdn.jsdelivr.net https://huggingface.co; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src blob:; font-src data:" },
      body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    })
    if (url === origin + 'app.js') return route.fulfill({ body: js, contentType: 'text/javascript;charset=utf-8' })
    if (url === origin + 'app.css') return route.fulfill({ body: css, contentType: 'text/css' })
    const item = urls.get(url)
    if (!item) { errors.push(url); return route.abort() }
    requests.push(item.id)
    const allow = ['exifr', 'pdf-lib'].includes(item.id)
    return route.fulfill({ status: allow ? 200 : 503, body: allow ? await readVendor(item) : 'offline',
      headers: { 'access-control-allow-origin': '*' } })
  })
  await page.addInitScript(() => {
    window.SuperSlimeAndroid = {
      saveBase64(name, type, body) {
        window.saved = { name, type, body }
        queueMicrotask(() => window.dispatchEvent(new CustomEvent('super-slime-save', { detail: { ok: true } })))
        return true
      },
    }
  })
  const button = name => page.getByRole('button', { name, exact: true }).first()
  const open = async tool => {
    if (await page.getByLabel('搜索工具').count()) await page.getByLabel('搜索工具').fill(tool)
    await page.locator('[data-tool="'+tool+'"] .entry-body').click()
    await page.locator('.workspace').waitFor()
  }
  const choose = files => page.getByLabel('选择本地文件', { exact: true }).setInputFiles(files)
  const error = async pattern => {
    const alert = page.getByRole('alert').filter({ hasText: pattern })
    await alert.waitFor()
    assert.deepEqual(requests, [], '无效输入不应获取任何组件')
  }
  await page.goto(origin)
  await page.locator('.hero').waitFor()
  if (id) await open(id)
  assert.deepEqual(requests, [])
  return { page, button, open, requests, choose, error }
}

test('首页分批选入 PDF 并调整顺序，返回匹配页保留新顺序，重选只保留新一批', async t => {
  const { page, button, requests } = await session(t, undefined, 320)
  const pdf = async (name, width) => {
    const doc = await PDFDocument.create()
    doc.addPage([width, 450])
    return { name, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }
  }
  const first = await pdf('文档 甲.pdf', 324)
  const second = await pdf('文档 乙.pdf', 480)
  const pick = async (name, files) => {
    const selection = page.waitForEvent('filechooser')
    await button(name).tap()
    await (await selection).setFiles(files)
  }
  const merge = page.locator('[data-tool="pdf.merge"] .entry-body')
  await pick('打开文件选择器', [first])
  assert.match(await merge.innerText(), /还需 1 个文件/)
  const query = page.getByLabel('搜索工具', { exact: true })
  await query.fill('合并')
  await pick('添加文件', [second])
  assert.equal(await query.inputValue(), '合并')
  assert.equal(await page.locator('.entry').first().getAttribute('data-tool'), 'pdf.merge')
  assert.doesNotMatch(await merge.innerText(), /还需/)
  assert.deepEqual(requests, [])
  await merge.tap()
  await button('上移第 2 项 文档 乙.pdf').tap()
  await button('开始处理').tap()
  await page.locator('.output .download').tap()
  await page.waitForFunction(() => !!window.saved)
  const result = await PDFDocument.load(Buffer.from(await page.evaluate(() => window.saved.body), 'base64'))
  assert.deepEqual(result.getPages().map(p => p.getWidth()), [480, 324])
  await button('返回').tap()
  await page.locator('.file-summary>.line').tap()
  assert.deepEqual(await page.locator('.picked b').allInnerTexts(), [second.name, first.name])
  await button('移除第 2 项 文档 甲.pdf').tap()
  assert.match(await merge.innerText(), /还需 1 个文件/)
  await pick('重选', [picture])
  assert.equal(await query.inputValue(), '')
  assert.equal(await page.locator('.file-summary>.line b').innerText(), picture.name)
  assert.equal(await merge.count(), 0)
  assert.deepEqual(requests, ['pdf-lib'])
})

test('清空任务需要确认，返回可取消，确认期间完成的结果仍可查看', async t => {
  const { page, button, requests, choose } = await session(t, 'image.resize', 320)
  await choose([picture])
  await button('开始处理').tap()
  await page.locator('.output .download').waitFor()
  await button('返回').tap()
  await button('任务').tap()
  await button('清空已结束').tap()
  const prompt = page.getByRole('group', { name: '确认清空任务' })
  assert.match(await prompt.innerText(), /未另存的结果会丢失/)
  await page.keyboard.press('Escape')
  await prompt.waitFor({ state: 'hidden' })
  const rows = page.locator('.task-head')
  assert.equal(await rows.count(), 1)
  await rows.first().tap()
  await button('清空已结束').tap()
  await button('重新执行').tap()
  await page.locator('.task').first().locator('.download').waitFor()
  assert.equal(await rows.count(), 2)
  await button('确认清空').tap()
  assert.equal(await rows.count(), 1)
  await page.locator('.task .download').tap()
  await page.waitForFunction(() => !!window.saved)
  const output = Buffer.from(await page.evaluate(() => window.saved.body), 'base64')
  assert.ok((await sharp(output).metadata()).width > 0)
  await button('清空已结束').tap()
  await button('确认清空').tap()
  await page.getByText('暂无任务', { exact: true }).waitFor()
  assert.deepEqual(requests, [])
})

test('首页带入坏图，移除后同一工具可立即处理保留的好图', async t => {
  const { page, open, button, error, requests } = await session(t)
  await page.getByLabel('选择待处理文件').setInputFiles([picture, { ...picture, name: '损坏.png', buffer: Buffer.from('oops') }])
  await open('image.exif')
  await error(/图片尺寸|有效的/)
  assert.equal(await button('请更换文件').isDisabled(), true)
  await button('移除第 2 项 损坏.png').click()
  await button('开始处理').click()
  await page.locator('.output table').waitFor()
  assert.match(await page.locator('.output').innerText(), /248 × 208 px/)
  assert.deepEqual(requests, ['exifr'])
})

test('抠图预检执行单张与整批像素限制，缓存过的图片仍参与总量计算', async t => {
  const { page, choose, error, requests, button } = await session(t, 'image.cutout')
  await choose(await image(4160, 3120))
  await error(/1280 万/)
  assert.equal(await page.locator('.picked').count(), 0)
  const large = await image(3500, 3500)
  await choose([large, { ...large, name: '第二张.png' }])
  await error(/2400 万/)
  assert.equal(await page.locator('.picked').count(), 0)
  await choose(large)
  await button('重试').waitFor()
  assert.equal(requests.length, 3)
  await choose({ ...large, name: '第三张.png' })
  await page.getByRole('alert').filter({ hasText: /2400 万/ }).waitFor()
  assert.equal(await page.locator('.picked .file-item').count(), 1)
  assert.equal(requests.length, 3)
})

test('无音轨短片不会请求语音组件，换成带声短片才准备且失败能重试', async t => {
  const { page, button, choose, error, requests } = await session(t, 'video.transcribe')
  await choose(clip(false))
  await error(/没有可解码的音轨/)
  await choose(clip(true))
  await button('重试').waitFor()
  assert.deepEqual([...requests].sort(), ['whisper-js', 'whisper-model', 'whisper-wasm'])
  const request = page.waitForRequest(assets['whisper-model'].url)
  await button('重试').click()
  await request
  await button('重试').waitFor()
  assert.equal(requests.length, 6)
  assert.deepEqual(await page.locator('.picked b').allInnerTexts(), ['带 音轨.mp4'])
})

test('图片转 PDF 支持长截图，回读 Android 保存桥收到的单页副本', async t => {
  const { page, button, choose, requests } = await session(t, 'pdf.fromImages', 320)
  await choose(await image(1000, 9000, '页面 长截图.png'))
  await page.locator('.picked').waitFor()
  await button('开始处理').click()
  await page.locator('.output .download').click()
  const file = await page.waitForFunction(() => window.saved).then(h => h.jsonValue())
  assert.equal(file.type, 'application/pdf')
  const pdf = await PDFDocument.load(Buffer.from(file.body, 'base64'))
  assert.equal(pdf.getPageCount(), 1)
  assert.deepEqual(requests, ['pdf-lib'])
  assert.ok(await page.locator('.workspace').evaluate(el => el.scrollWidth <= el.clientWidth))
})

test('PDF 阅读、视觉对比和图片转 PDF 在组件请求前限制单份与总容量', async t => {
  for (const [id, sizes, pattern] of [
    ['pdf.text', [25], /24 MB/], ['pdf.visual', [13, 13], /24 MB/],
    ['pdf.fromImages', [13], /12 MB/], ['pdf.merge', [21, 20], /40 MB/],
  ]) {
    const { page, error } = await session(t, id)
    await page.evaluate(({ sizes, suffix }) => {
      const data = new DataTransfer()
      sizes.forEach((size, i) => data.items.add(new File(['%PDF-1.7\n', new Uint8Array(size * 1024 * 1024)], '大文件 '+i+suffix)))
      const picker = document.querySelector('input[aria-label="选择本地文件"]')
      picker.files = data.files
      picker.dispatchEvent(new Event('change', { bubbles: true }))
    }, { sizes, suffix: id === 'pdf.fromImages' ? '.png' : '.pdf' })
    await error(pattern)
  }
})

test('字幕可逐个添加，错误配对不会下载组件或清空第一份', async t => {
  const { page, choose, error } = await session(t, 'video.subtitle-add')
  const sub = { name: '中文 字幕.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:01,000\n你好\n') }
  await choose(sub)
  await page.locator('.picked .file-item').waitFor()
  await choose({ ...sub, name: '新字幕.srt' })
  await error(/一个 WebM/)
  assert.deepEqual(await page.locator('.picked b').allInnerTexts(), [sub.name])
})

test('任务执行时锁定输入，防止新参数与旧的图片结果混淆，完成后可改', async t => {
  const { page, choose, button } = await session(t, 'image.resize', 320)
  await choose(picture)
  const width = page.getByLabel('宽度（像素）', { exact: true })
  await width.fill('100')
  await page.evaluate(() => {
    const original = window.createImageBitmap.bind(window)
    window.createImageBitmap = async (...args) => {
      window.createImageBitmap = original
      await new Promise(r => { window.resumeBitmap = r })
      return original(...args)
    }
  })
  await button('开始处理').click()
  await page.waitForFunction(() => !!window.resumeBitmap)
  assert.equal(await width.isEditable(), false)
  assert.equal(await button('清空').isDisabled(), true)
  await page.evaluate(() => window.resumeBitmap())
  await page.locator('.output .download').waitFor()
  assert.equal(await page.locator('img.preview').evaluate(async el => { await el.decode(); return el.naturalWidth }), 100)
  await width.fill('60')
  assert.equal(await page.locator('.output .download').count(), 0)
  await button('开始处理').click()
  await page.locator('.output .download').waitFor()
  assert.equal(await page.locator('img.preview').evaluate(async el => { await el.decode(); return el.naturalWidth }), 60)
})

test('追加文件读取未结束时清空，迟到的选择不能把旧文件放回列表', async t => {
  const { page, choose, button } = await session(t, 'image.exif')
  await choose(picture)
  await button('开始处理').waitFor()
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      Blob.prototype.arrayBuffer = original
      await new Promise(r => { window.resumeRead = r })
      return original.call(this)
    }
  })
  await choose({ ...picture, name: '刚添加.png' })
  await page.waitForFunction(() => !!window.resumeRead)
  await button('清空').click()
  await page.evaluate(() => window.resumeRead())
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  assert.equal(await page.locator('.picked').count(), 0)
  await choose(picture)
  await page.locator('.picked .file-item').first().waitFor()
  assert.deepEqual(await page.locator('.picked b').allInnerTexts(), [picture.name])
})

test('非法默认值不会覆盖已保存数值，旧版本坏参数逐项回退且不记文本', async t => {
  const { page, choose, button, open } = await session(t, 'image.resize')
  const width = page.getByLabel('宽度（像素）', { exact: true })
  await width.fill('155')
  await button('保存为默认参数').click()
  await width.fill('')
  await button('保存为默认参数').click()
  await page.getByRole('alert').filter({ hasText: /宽度/ }).waitFor()
  await button('返回').click()
  await open('image.resize')
  assert.equal(await width.inputValue(), '155')
  await page.evaluate(() => {
    const k = 'super-slime.profile.v1', prefs = JSON.parse(localStorage.getItem(k))
    prefs.defaults['image.resize'] = { width: '', height: '99', fit: 'retired' }
    localStorage.setItem(k, JSON.stringify(prefs))
  })
  await page.reload()
  await open('image.resize')
  assert.equal(await width.inputValue(), '1280')
  assert.equal(await page.getByLabel('高度（像素）', { exact: true }).inputValue(), '99')
  assert.equal(await page.getByLabel('缩放方式', { exact: true }).inputValue(), 'inside')
  await choose(picture)
  await button('开始处理').click()
  await page.locator('.output .download').waitFor()
  await button('返回').click()
  await open('image.watermark')
  await page.getByLabel('水印内容').fill('测试署名')
  await button('保存为默认参数').click()
  await page.waitForFunction(() => !!JSON.parse(localStorage.getItem('super-slime.profile.v1')).defaults['image.watermark'])
  assert.equal(await page.evaluate(() => localStorage.getItem('super-slime.profile.v1').includes('测试署名')), false)
})

test('空白二维码工作流等待文字输入，首次有效内容才准备后续抠图组件', async t => {
  const { page, button, requests, error } = await session(t)
  await page.waitForFunction(() => !!localStorage.getItem('super-slime.profile.v1'))
  await page.evaluate(() => {
    const key = 'super-slime.profile.v1'
    const profile = JSON.parse(localStorage.getItem(key))
    profile.flows = [{ id: 'input-test', name: '生成透明二维码', steps: [
      { id: 'image.qrcode', options: { format: 'png' } }, { id: 'image.cutout', options: {} },
    ] }]
    localStorage.setItem(key, JSON.stringify(profile))
  })
  await page.reload()
  await button('工作流').click()
  await button('使用工作流').click()
  const text = page.getByLabel('输入内容', { exact: true })
  await text.fill('   ')
  await button('运行工作流').click()
  await error(/请输入二维码内容/)
  await text.fill('本地测试')
  await button('重试').waitFor()
  assert.deepEqual([...requests].sort(), ['ort-js', 'ort-wasm', 'u2netp'])
  await button('清空输入').click()
  await button('运行工作流').waitFor()
  assert.equal(await text.inputValue(), '')
})
