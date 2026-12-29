/** Local test material only. No user media, external resources, or files written by these tests. */
import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

const iife = process.env.SUPER_SLIME_TEST_ANIMATED_IIFE === '1'
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(path => join(path, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const MiB = 1024 ** 2, raw = item => Buffer.from(item.base64, 'base64')
const file = (name, data) => ({ name, base64: Buffer.from(data).toString('base64') })
const svg = (name, body, size = 'viewBox="0 0 80 40"') => file(name, `<svg xmlns="http://www.w3.org/2000/svg" ${size}>${body}</svg>`)
const create = async (name, width, height, background) => file(name,
  await sharp({ create: { width, height, channels: 4, background } }).png().toBuffer())
// Synthetic, silent local FFmpeg VP8 clips. First, 80x48 at 6 fps, 1s red followed by 1s blue,
// drawbox=x=2:y=2:w=12:h=8:color=white:t=fill. Second, color=c=yellow:s=640x360:r=2:d=8.
const clip = { name: '几何 片段.webm', base64: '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' }
const wide = { name: '黄色 画面.webm', base64: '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' }
const red = await create('首张 红色.png', 80, 40, '#ff0000')
const tall = await create('竖屏 蓝色.png', 20, 60, '#0000ff')
const transparent = await create('透明 图层.png', 10, 10, '#00000000')
const circle = svg('圆形 图标.svg', '<circle cx="40" cy="20" r="15" fill="#ff0000"/>')
const requests = [], errors = []
let browser, context, page

before(async () => {
  assert.ok(edge, '请安装 Edge 或指定 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/mobile-animated/in-memory')
  const bundle = await build({
    entryPoints: ['mobile/plugins/animated.ts'], bundle: true, minify: true, write: false, metafile: true, outdir,
    charset: 'utf8', platform: 'browser', target: 'chrome120', supported: { 'inline-script': true },
    ...(iife ? { format: 'iife', globalName: 'superSlimeAnimations' } : { format: 'esm', splitting: true }),
    plugins: [{
      name: 'local-gif-worker',
      setup(b) {
        b.onLoad({ filter: /gif\.worker\.js$/ }, async args => {
          const worker = await readFile(args.path, 'utf8')
          assert.equal(createHash('sha256').update(worker).digest('hex'), 'ca9e3048557ec05d619e18b83403cd3669c88939e5fa2d6034ce7625d445970d')
          const notices = await Promise.all(['TypedNeuQuant', 'GIFEncoder', 'LZWEncoder'].map(async name => {
            const source = await readFile('node_modules/gif.js/src/' + name + '.js', 'utf8')
            return source.match(/\/\*[\s\S]*?\*\//)[0]
          }))
          return { contents: [...notices, worker].join('\n'), loader: 'text' }
        })
      },
    }],
  })
  assert.deepEqual(Object.keys(bundle.metafile.inputs).filter(name => name.includes('node_modules/gif.js/')), ['node_modules/gif.js/dist/gif.worker.js'])
  const origin = 'https://super-slime.test/'
  const assets = new Map(bundle.outputFiles.map(output => [origin + relative(outdir, output.path).replaceAll('\\', '/'), output.contents]))
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    offline: true, serviceWorkers: 'block', hasTouch: true, isMobile: true, permissions: [],
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html;charset=utf-8', body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>离线图形</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src blob:; img-src blob: data:; media-src blob: data:" },
    })
    if (!assets.has(url)) { requests.push(url); return route.abort() }
    return route.fulfill({ contentType: 'text/javascript;charset=utf-8', body: Buffer.from(assets.get(url)) })
  })
  page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.on('download', () => errors.push('工具不应自动下载'))
  await page.goto(origin)
  if (iife) await page.addScriptTag({ url: origin + 'animated.js' })
  assert.deepEqual(errors, [])
  await page.evaluate(async bundled => {
    const tools = bundled ? window.superSlimeAnimations.default : (await import('./animated.js')).default
    window.tools = new Map(tools.map(tool => [tool.id, tool]))
    window.executed = new Set()
    window.urls = new Set()
    window.live = new Set()
    window.bitmaps = new Set()
    window.external = []
    window.userScript = 0
    window.addEventListener('securitypolicyviolation', e => window.external.push(e.blockedURI))
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => {
      const url = create(blob)
      window.urls.add(url)
      return url
    }
    URL.revokeObjectURL = url => { window.urls.delete(url); revoke(url) }
    const decode = window.createImageBitmap.bind(window), close = ImageBitmap.prototype.close
    window.createImageBitmap = async (...args) => {
      const image = await decode(...args)
      window.bitmaps.add(image)
      return image
    }
    ImageBitmap.prototype.close = function () { window.bitmaps.delete(this); return close.call(this) }
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(...args) {
        if (window.controls.refuse) throw new Error('不支持线程')
        super(...args)
        window.live.add(this)
      }
      postMessage(input, buffers) {
        window.transfers++
        if (window.controls.abortWorker) return setTimeout(() => window.controller.abort(), 10)
        if (window.controls.stall) return
        super.postMessage(input, buffers)
        if (input.data.byteLength) throw new Error('画面没有通过转移列表传递')
      }
      terminate() { window.live.delete(this); return super.terminate() }
    }
    const nativeTimer = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => nativeTimer(fn, window.controls?.stall && window.live.size && ms === 12000 ? 100 : ms, ...args)
  }, iife)
  console.log('mobile-animated', browser.version(), iife ? 'iife' : 'esm', 'chunks', assets.size,
    'bytes', [...assets.values()].reduce((n, bytes) => n + bytes.length, 0),
    'gzip', [...assets.values()].reduce((n, bytes) => n + gzipSync(bytes).length, 0))
})

after(async () => {
  try {
    if (page && await page.evaluate(() => !!window.tools)) {
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.executed.has(id))), [])
      assert.deepEqual(await page.evaluate(() => window.external), [])
      assert.equal(await page.evaluate(() => window.userScript), 0)
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
    }
  } finally {
    await context?.close()
    await browser?.close()
  }
})

async function run(id, inputs, options = {}, controls = {}) {
  return page.evaluate(async ({ id, inputs, options, controls }) => {
    const tool = window.tools.get(id)
    window.executed.add(id)
    window.transfers = 0
    window.controls = controls
    const controller = window.controller = new AbortController()
    if (controls.before) controller.abort()
    const files = inputs.map(item => {
      const body = item.bytes ? new Uint8Array(item.bytes) : Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))
      return new File([body], item.name)
    })
    const hash = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const originals = await Promise.all(files.map(hash))
    const save = ({ name, blob }) => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve({ name, type: blob.type, base64: reader.result.split(',')[1] })
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    const progress = []
    try {
      const result = await tool.run({
        files, options, text: '', signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (progress.at(-1) ?? 0) || v > 1) throw new Error('进度值错误')
          progress.push(v)
          if (v >= controls.stopAt) controller.abort()
        },
      })
      if (progress[0] !== 0 || progress.at(-1) !== 1) throw new Error('任务进度不完整')
      return { outputs: await Promise.all(result.outputs.map(save)), preview: result.image?.slice(0, 24), summary: result.summary, transfers: window.transfers }
    } catch (e) { return { error: e.message, type: e.name } }
    finally {
      for (const [i, file] of files.entries()) if (await hash(file) !== originals[i]) throw new Error('源文件发生变化')
      if (window.live.size || window.urls.size || window.bitmaps.size) throw new Error('线程、临时 URL 或位图未释放')
    }
  }, { id, inputs, options, controls })
}

async function success(id, inputs, options) {
  const result = await run(id, inputs, options)
  assert.ifError(result.error)
  assert.ok(result.outputs.length && result.outputs.every(output => output.base64?.length && !inputs.some(input => input.name === output.name)))
  return result
}
async function failure(id, inputs, pattern, options = {}, controls = {}) {
  const result = await run(id, inputs, options, controls)
  assert.match(result.error ?? '', pattern)
  assert.equal(result.outputs, undefined)
}
async function read(output) {
  const data = raw(output)
  const source = sharp(data, { animated: true })
  const { pages = 1, pageHeight, width, height, format, delay, loop } = await source.metadata()
  const pixels = await source.ensureAlpha().raw().toBuffer()
  const h = pageHeight ?? height
  const pixel = (x, y, frame = 0) => {
    const i = 4 * ((frame * h + y) * width + x)
    return Array.from(pixels.subarray(i, i + 4))
  }
  if (format === 'gif') {
    assert.equal(data.subarray(0, 6).toString(), 'GIF89a')
    assert.equal(data.at(-1), 0x3b)
    assert.equal(output.type, 'image/gif')
  }
  return { width, height: h, pages, delay, loop, format, pixel }
}
function near(actual, expected, range = 16) {
  assert.ok(expected.every((c, i) => Math.abs(actual[i] - c) <= range), '实际颜色 ' + actual + '，预期 ' + expected)
}

test('静态 SVG 批量栅格化，PNG 透明像素、重复文件名、原始尺寸及缩放', async () => {
  const result = await success('image.svg', [circle, circle], { width: 0 })
  assert.match(result.preview, /^data:image\/png;/)
  assert.deepEqual(result.outputs.map(item => item.name), ['圆形 图标_矢量.png', '圆形 图标_矢量 (2).png'])
  const picture = await read(result.outputs[0])
  assert.deepEqual([picture.format, picture.width, picture.height], ['png', 80, 40])
  assert.deepEqual(picture.pixel(40, 20), [255, 0, 0, 255])
  assert.equal(picture.pixel(0, 0)[3], 0)
  const other = await read((await success('image.svg', [circle], { width: 160, format: 'jpg', background: '#0011ee' })).outputs[0])
  assert.deepEqual([other.format, other.width, other.height], ['jpeg', 160, 80])
  near(other.pixel(3, 3), [0, 17, 238])
  near(other.pixel(80, 40), [255, 0, 0])
})

test('图片按顺序制成 GIF，保持比例、补齐留白与透明背景、正确输出延时和循环次数', async () => {
  const result = await success('image.gif', [red, tall, transparent], { delay: 127, loop: 3, background: '#00ff00' })
  assert.equal(result.outputs[0].name, '首张 红色_动画.gif')
  assert.match(result.preview, /^data:image\/gif;/)
  assert.equal(result.transfers, 3)
  const gif = await read(result.outputs[0])
  assert.deepEqual([gif.width, gif.height, gif.pages, gif.loop], [80, 40, 3, 3])
  assert.deepEqual(gif.delay, [130, 130, 130])
  near(gif.pixel(40, 20, 0), [255, 0, 0])
  near(gif.pixel(40, 20, 1), [0, 0, 255])
  near(gif.pixel(3, 20, 1), [0, 255, 0])
  near(gif.pixel(40, 20, 2), [0, 255, 0])
})

test('真实本地视频批量转 GIF，时长、尺寸、帧数、前后画面及颜色独立回读', async () => {
  const result = await success('video.gif', [clip, clip], { width: 64, duration: 2, fps: 4 })
  assert.equal(result.transfers, 16)
  assert.deepEqual(result.outputs.map(item => item.name), ['几何 片段_动图.gif', '几何 片段_动图 (2).gif'])
  for (const item of result.outputs) {
    const gif = await read(item)
    assert.deepEqual([gif.width, gif.height, gif.pages, gif.loop], [64, 38, 8, 0])
    assert.deepEqual(gif.delay, Array(8).fill(250))
    near(gif.pixel(20, 20), [255, 0, 0])
    near(gif.pixel(20, 20, 7), [0, 0, 255])
    near(gif.pixel(6, 5, 4), [255, 255, 255])
  }
})

test('本地渐变、几何变换、样式中的受限呈现属性、文字与实际单位，WebP 独立回读', async () => {
  const gradient = svg('渐变 图形.svg', `<defs><linearGradient id="cool" x1="0%" x2="100%">
    <stop offset="0%" stop-color="#ff0000"/><stop offset="100%" style="stop-color:#0000ff"/>
    </linearGradient></defs>
    <g transform="translate(0 0)"><path d="M0 0 H 96 V 48 H 0 Z" style="fill:url(#cool);stroke:none;"/></g>
    <text x="12" y="15" font-family="sans-serif" font-size="10" fill="white">色块</text>`, 'width="1in" height="36pt"')
  const picture = await read((await success('image.svg', [gradient], { width: 0, format: 'webp', quality: 98 })).outputs[0])
  assert.deepEqual([picture.format, picture.width, picture.height], ['webp', 96, 48])
  near(picture.pixel(2, 30), [255, 0, 0], 25)
  near(picture.pixel(93, 30), [0, 0, 255], 25)
  const icon = svg('矢量.svg', '<path d="M8 12h8M12 8v8"/>', 'class="icon" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"')
  const picture2 = await read((await success('image.svg', [icon], { width: 72 })).outputs[0])
  assert.deepEqual(picture2.pixel(36, 36), [0, 0, 0, 255])
})

test('SVG 拒绝脚本、外部资源和不可控内容，处理期间不尝试加载网络请求', async () => {
  const bad = [
    '<script>window.userScript++</script>',
    '<image href="https://resource.invalid/image.png" width="60" height="50"/>',
    '<use href="#shape"/>', '<foreignObject width="50" height="40"><p>文字</p></foreignObject>',
    '<style>@import url(https://resource.invalid/image.css);</style>',
    '<path d="M0 0L3 3" onclick="window.userScript++"/>',
    '<rect width="100%" height="100%" fill="url(https://resource.invalid/a)"/>',
    '<rect width="100%" height="100%" style="fill:url(https://resource.invalid/b)"/>',
    '<rect width="100%" height="100%" style="background:url(https://resource.invalid/c)"/>',
    '<circle r="10"><animate attributeName="r" values="0;10"/></circle>',
    '<filter id="f"><feGaussianBlur stdDeviation="3"/></filter>',
    '<a href="https://resource.invalid/link"><rect width="12" height="12"/></a>',
  ]
  for (const content of bad) await failure('image.svg', [svg('不支持.svg', content)], /静态 SVG/)
  await failure('image.svg', [svg('缺失.svg', '<rect width="10" height="10" fill="url(#missing)"/>')], /未定义/)
  await failure('image.svg', [file('指令.svg', '<?xml-stylesheet href="https://resource.invalid/a.css"?><svg/>')], /处理指令/)
  await failure('image.svg', [file('实体.svg', '<!DOCTYPE svg><svg/>')], /文档类型/)
  assert.equal(await page.evaluate(() => window.userScript), 0)
  assert.deepEqual(requests, [])
})

test('SVG 文件、XML 结构、尺寸与批量像素限制，失败后不保留临时资源', async () => {
  await failure('image.svg', [file('损坏.svg', '<svg>')], /有效的 SVG/)
  await failure('image.svg', [svg('空白.svg', '<title>标题</title>')], /可渲染/)
  await failure('image.svg', [file('错误.svg', [0xff])], /UTF-8/)
  await failure('image.svg', [file('大文件.svg', new Uint8Array(512 * 1024 + 1))], /512 KB/)
  await failure('image.svg', [svg('无尺寸.svg', '<circle r="1"/>', '')], /宽高/)
  await failure('image.svg', [svg('无效.svg', '', 'viewBox="0 0 0 8"')], /宽高/)
  await failure('image.svg', [svg('过深.svg', '<g>'.repeat(34) + '</g>'.repeat(34))], /32 层/)
  await failure('image.svg', [svg('过多.svg', '<circle r="2"/>'.repeat(5001))], /标签或属性过多/)
  await failure('image.svg', [circle], /600 万/, { width: 4000 })
  await failure('image.svg', [circle, circle, circle], /1600 万/, { width: 3300 })
  await failure('image.svg', Array(7).fill(circle), /6 张/)
  await failure('image.svg', [red], /SVG 文件/)
  await failure('image.svg', [circle], /背景颜色/, { format: 'jpg', background: 'red' })
})

test('GIF 播放一次、无限循环、重复画面、动图首帧输入和缩小尺寸', async () => {
  const first = (await success('image.gif', [red, red, tall], { width: 40, loop: 1 })).outputs[0]
  const one = await read(first)
  assert.deepEqual([one.pages, one.loop, one.width, one.height], [3, 1, 40, 20])
  near(one.pixel(20, 10, 0), [255, 0, 0])
  near(one.pixel(20, 10, 1), [255, 0, 0])
  near(one.pixel(20, 10, 2), [0, 0, 255])
  const copy = await read((await success('image.gif', [first, tall])).outputs[0])
  assert.deepEqual([copy.pages, copy.loop], [2, 0])
  near(copy.pixel(20, 10, 0), [255, 0, 0])
  near(copy.pixel(20, 10, 1), [0, 0, 255])
})

test('GIF 输入数量、总时长、编码像素和源图片头部限制', async () => {
  await failure('image.gif', [red], /2 张/)
  await failure('image.gif', Array(25).fill(red), /24 张/)
  await failure('image.gif', Array(7).fill(red), /30 秒/, { delay: 5000 })
  await failure('image.gif', [red, file('空白.png', [])], /为空/)
  await failure('image.gif', [red, file('错误.png', [1, 2, 3])], /有效的 JPEG/)
  await failure('image.gif', [red, red], /留白颜色/, { background: 'url(#bad)' })
  const huge = raw(red)
  huge.writeUInt32BE(1000000, 16)
  await failure('image.gif', [file('超大.png', huge), red], /原图尺寸/)
  const square = await create('尺寸.png', 800, 800, 'orange')
  await failure('image.gif', Array(24).fill(square), /1200 万/, { width: 720 })
  await failure('image.gif', [await create('高.png', 270, 1400, 'red'), red], /1080/)
})

test('视频按起点裁剪与片尾截断，非整数毫秒的帧间隔校正总时长', async () => {
  const result = await success('video.gif', [clip], { start: 1, duration: 3, fps: 12, width: 128 })
  const gif = await read(result.outputs[0])
  assert.match(result.summary, /实际剩余时长/)
  assert.deepEqual([gif.width, gif.height, gif.pages], [80, 48, 12])
  assert.ok(gif.delay.every(delay => [80, 90].includes(delay)))
  assert.equal(gif.delay.reduce((a, b) => a + b, 0), 1000)
  for (let i = 0; i < gif.pages; i++) near(gif.pixel(40, 20, i), [0, 0, 255])
})

test('视频只接受有限的本地片段，限制实际帧数、宽度、批量和解码像素', async () => {
  await failure('video.gif', [clip], /开始时间/, { start: 3 })
  await failure('video.gif', [clip], /至少需要 2 帧/, { start: 1.98 })
  await failure('video.gif', [wide], /60 帧/, { duration: 8, fps: 9 })
  await failure('video.gif', [wide, wide], /90 帧/, { duration: 8, fps: 6, width: 40 })
  await failure('video.gif', [wide], /1200 万/, { duration: 8, fps: 7, width: 640 })
  await failure('video.gif', [clip], /截取时长/, { duration: 9 })
  await failure('video.gif', [clip], /每秒帧数/, { fps: 2.5 })
  await failure('video.gif', [clip], /目标宽度/, { width: 755 })
  await failure('video.gif', Array(4).fill(clip), /3 个文件/)
  await failure('video.gif', [file('空白.mp4', [])], /空视频/)
  await failure('video.gif', [file('破损.webm', '样本')], /无法读取媒体/)
})

test('线程不可用、真实编码中断、超时、解码前取消与重新使用，逐任务检查线程、URL 和位图计数归零', async () => {
  await failure('image.gif', [red, tall], /线程/, {}, { refuse: true })
  await failure('image.gif', [red, tall], /编码超过/, {}, { stall: true })
  for (const [id, inputs, flags] of [
    ['image.gif', [red, tall], { before: true }], ['image.gif', [red, tall], { abortWorker: true }],
    ['image.svg', [circle], { stopAt: .3 }], ['image.gif', [red, tall], { stopAt: .5 }],
    ['video.gif', [clip], { stopAt: .26 }], ['video.gif', [clip], { abortWorker: true }],
  ]) {
    const result = await run(id, inputs, {}, flags)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  const retry = (await success('image.gif', [red, red])).outputs[0]
  assert.equal((await read(retry)).pages, 2)
})

test('较大动画只预览缩小首帧，避免再次载入整份动图', async () => {
  const w = 440, h = 300, data = Buffer.alloc(w * h * 3)
  // A generated grid of flat, differently coloured pixels. No external art.
  for (let i = 0; i < w * h; i++) {
    const x = i % w, y = Math.floor(i / w)
    data[i * 3] = x * y + y * 19
    data[i * 3 + 1] = x * 169 + 53 * y
    data[i * 3 + 2] = x ^ y
  }
  const grid = file('彩色 方格.png', await sharp(data, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer())
  const result = await success('image.gif', Array(10).fill(grid), { width: w })
  assert.ok(raw(result.outputs[0]).length > 768 * 1024)
  assert.match(result.preview, /^data:image\/png;/)
  assert.match(result.summary, /首帧/)
  assert.equal((await read(result.outputs[0])).pages, 10)
})

test('低文件体积但较高解码内存的动图仍使用小海报，最小 1×1 输入可正常保存', async () => {
  const result = await success('video.gif', [wide], { width: 640, duration: 8, fps: 2 })
  assert.ok(raw(result.outputs[0]).length < 768 * 1024)
  assert.match(result.preview, /^data:image\/png;/)
  const gif = await read(result.outputs[0])
  assert.deepEqual([gif.width, gif.height, gif.pages], [640, 360, 16])
  near(gif.pixel(300, 200), [255, 255, 0])
  const small = await create('微型.png', 1, 1, '#ff0000')
  const one = await read((await success('image.gif', [small, small])).outputs[0])
  assert.deepEqual([one.width, one.height, one.pages], [1, 1, 2])
  near(one.pixel(0, 0), [255, 0, 0])
})
