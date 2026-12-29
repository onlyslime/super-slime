/** Real browser tests using in-memory fixtures. No test page or files are served over the network. */
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import sharp from 'sharp'

let browser, context, page
const requests = []
const errors = []
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(value => value && existsSync(value))

before(async () => {
  assert.ok(edge, '请安装 Edge，或指定 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/mobile-media/in-memory')
  const bundled = await build({
    entryPoints: ['mobile/plugins/media.ts'], bundle: true, minify: true, write: false,
    platform: 'browser', format: 'esm', target: 'chrome120', charset: 'utf8', splitting: true, outdir,
    chunkNames: 'chunks/[name]-[hash]',
  })
  const origin = 'https://super-slime.test/'
  const files = new Map(bundled.outputFiles.map(item => [origin + relative(outdir, item.path).replaceAll('\\', '/'), item.contents]))
  console.log('mobile-media chunks', files.size, 'bytes', [...files.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...files.values()].reduce((n, b) => n + gzipSync(b).length, 0))
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  // Serve the split browser modules from memory only. Reject all other HTTPS or HTTP requests.
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><title>离线图片插件回归</title>' })
    if (files.has(url)) return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(files.get(url)) })
    requests.push(url)
    return route.abort()
  })
  page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(origin)
  await page.evaluate(async () => { window.SuperSlimeImages = await import('./media.js') })
  const jpeg = await sharp({ create: { width: 160, height: 90, channels: 3, background: '#ff0000' } })
    .withMetadata({ orientation: 6 }).withExifMerge({
      IFD0: { Artist: 'super-slime', Make: 'MobileTest' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 0/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '120/1 0/1 0/1' },
    }).jpeg().toBuffer()
  const gif = await sharp(Buffer.concat([Buffer.alloc(8 * 8 * 3, 255), Buffer.alloc(8 * 8 * 3, 0)]),
    { raw: { width: 8, height: 16, pageHeight: 8, channels: 3 } }).gif({ delay: [100, 100] }).toBuffer()
  await page.evaluate(async ({ jpeg, gif }) => {
    const tools = new Map(window.SuperSlimeImages.default.map(item => [item.id, item]))
    const files = new Map()
    const bytes = raw => Uint8Array.from(atob(raw), c => c.charCodeAt(0))
    files.set('jpeg', new File([bytes(jpeg)], '方向 相机.jpg', { type: 'image/jpeg' }))
    files.set('gif', new File([bytes(gif)], '两 帧.gif', { type: 'image/gif' }))
    const make = async (key, name, w, h, paint) => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const g = canvas.getContext('2d')
      paint(g)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      files.set(key, new File([blob], name, { type: blob.type }))
      canvas.width = canvas.height = 1
    }
    const solid = color => g => { g.fillStyle = color; g.fillRect(0, 0, g.canvas.width, g.canvas.height) }
    await make('pair', '左右 分色.png', 160, 90, g => {
      solid('#ff0000')(g)
      g.fillStyle = '#0000ff'
      g.fillRect(80, 0, 80, 90)
    })
    await make('red', '红 色.png', 160, 90, solid('#ff0000'))
    await make('blue', '蓝 色.png', 80, 80, solid('#0000ff'))
    await make('alpha', '半透明.png', 80, 80, solid('rgba(0, 0, 255, 0.5)'))
    await make('big', '较 大.png', 1280, 720, solid('#00cc33'))
    files.set('same', new File([files.get('red')], '复制 1.png', { type: 'image/png' }))
    files.set('broken', new File(['invalid'], '损坏 图.png', { type: 'image/png' }))
    files.set('empty', new File([], '空白.png', { type: 'image/png' }))
    const fake = await files.get('red').slice(0, 32).arrayBuffer()
    new DataView(fake).setUint32(16, 120000)
    files.set('huge', new File([fake], '异常尺寸.png', { type: 'image/png' }))
    const original = new Map()
    for (const [key, file] of files) original.set(key, new Uint8Array(await file.arrayBuffer()))
    const active = new Set(), urls = new Set()
    const bitmap = window.createImageBitmap.bind(window)
    const createElement = document.createElement.bind(document)
    const createUrl = URL.createObjectURL.bind(URL)
    const revokeUrl = URL.revokeObjectURL.bind(URL)
    const close = ImageBitmap.prototype.close
    ImageBitmap.prototype.close = function () { active.delete(this); close.call(this) }
    URL.createObjectURL = blob => { const url = createUrl(blob); urls.add(url); return url }
    URL.revokeObjectURL = url => { urls.delete(url); revokeUrl(url) }
    window.verify = async () => {
      for (const [key, value] of original) {
        const raw = new Uint8Array(await files.get(key).arrayBuffer())
        if (raw.length !== value.length || raw.some((n, i) => n !== value[i])) throw new Error('原始文件变化 ' + key)
      }
      return { bitmaps: active.size, urls: urls.size, tools: tools.size }
    }
    window.runImage = async ({ id, keys, options, text, save, mode }) => {
      const tool = tools.get('image.' + id)
      if (!tool) throw new Error('找不到工具 ' + id)
      const controller = new AbortController()
      const canvases = []
      const progress = []
      const toBlob = HTMLCanvasElement.prototype.toBlob
      if (mode === 'unsupported') {
        HTMLCanvasElement.prototype.toBlob = function (cb) { toBlob.call(this, cb, 'image/png') }
      }
      document.createElement = (...args) => {
        const element = createElement(...args)
        if (element instanceof HTMLCanvasElement) canvases.push(element)
        return element
      }
      window.createImageBitmap = mode === 'fallback' ? undefined : async (...args) => {
        const result = await bitmap(...args)
        active.add(result)
        if (mode === 'abortDecode') controller.abort()
        return result
      }
      if (mode === 'abort') controller.abort()
      try {
        const result = await tool.run({
          files: keys.map(key => files.get(key)), text, options,
          signal: controller.signal, progress(value) {
            if (!Number.isFinite(value) || value < 0 || value > 1 || value < (progress.at(-1) ?? 0)) throw new Error('无效进度')
            progress.push(value)
            if (mode === 'abortDraw' && value >= 0.2) controller.abort()
          },
        })
        if (progress[0] !== 0 || progress.at(-1) !== 1) throw new Error('进度没有覆盖完整任务')
        const outputs = []
        for (const [index, output] of (result.outputs ?? []).entries()) {
          const { name, blob } = output
          if (!(blob instanceof Blob) || !blob.size) throw new Error('无有效 Blob')
          const file = new File([blob], name, { type: blob.type })
          if (save) files.set(save + index, file)
          if (blob.type === 'image/svg+xml') {
            const xml = await file.text()
            outputs.push({ name, type: blob.type, size: blob.size, svg: xml.slice(0, 200) })
          } else {
            const decoded = await bitmap(file)
            try { outputs.push({ name, type: blob.type, width: decoded.width, height: decoded.height, size: blob.size }) }
            finally { decoded.close() }
          }
        }
        return { outputs, summary: result.summary, text: result.text, table: result.table, image: result.image?.slice(0, 50) }
      } finally {
        document.createElement = createElement
        window.createImageBitmap = bitmap
        HTMLCanvasElement.prototype.toBlob = toBlob
        if (active.size || urls.size || canvases.some(c => c.width > 1 || c.height > 1)) throw new Error('资源没有释放')
      }
    }
    window.samplePixel = async ({ key, x, y, brightest }) => {
      const image = await bitmap(files.get(key))
      const canvas = createElement('canvas')
      try {
        canvas.width = image.width
        canvas.height = image.height
        const g = canvas.getContext('2d')
        g.drawImage(image, 0, 0)
        if (!brightest) return Array.from(g.getImageData(x, y, 1, 1).data)
        const bytes = g.getImageData(0, 0, image.width, image.height).data
        let hits = 0
        for (let j = 1; j < bytes.length; j += 4) if (bytes[j] > 150) hits++
        return hits
      } finally {
        image.close()
        canvas.width = canvas.height = 1
      }
    }
  }, { jpeg: jpeg.toString('base64'), gif: gif.toString('base64') })
})

after(async () => {
  try {
    if (page) assert.deepEqual(await page.evaluate(() => window.verify()), { bitmaps: 0, urls: 0, tools: 15 })
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  } finally {
    await context?.close()
    await browser?.close()
  }
})

const run = (id, keys = [], options = {}, save = '', text = '', mode = '') =>
  page.evaluate(args => window.runImage(args), { id, keys, options, save, text, mode })
const pixel = (key, x = 0, y = 0, brightest = false) => page.evaluate(args => window.samplePixel(args), { key, x, y, brightest })
const dims = item => [item.width, item.height]

test('移动端 · 多格式转换、透明度、动图首帧及重名保护', async () => {
  for (const format of ['png', 'jpg', 'webp']) {
    const out = await run('convert', ['red', 'red', 'blue'], { format }, format)
    assert.equal(out.outputs.length, 3)
    assert.equal(out.outputs[0].name, '红 色_转换.' + format)
    assert.equal(out.outputs[1].name, '红 色_转换 (2).' + format)
    assert.equal(out.outputs[0].type, format === 'jpg' ? 'image/jpeg' : 'image/' + format)
    assert.deepEqual(dims(out.outputs[2]), [80, 80])
    assert.ok((await pixel(format + '0'))[0] > 235)
    assert.ok((await pixel(format + '2'))[2] > 235)
    assert.match(out.image, /^data:image\/png;base64,/)
  }
  await run('convert', ['alpha'], { format: 'jpg' }, 'matted')
  const matted = await pixel('matted0')
  assert.ok(matted[0] > 110 && matted[0] < 145 && matted[2] > 230 && matted[3] === 255)
  await run('convert', ['gif'], { format: 'png' }, 'first')
  assert.deepEqual(await pixel('first0'), [255, 255, 255, 255])
  const back = await run('convert', ['webp0'], { format: 'png' })
  assert.deepEqual(dims(back.outputs[0]), [160, 90])
})

test('移动端 · 压缩、缩放、裁剪与旋转翻转的实际像素', async () => {
  const compressed = await run('compress', ['big'], { maxSide: 640, quality: 75 }, 'smaller')
  assert.deepEqual(dims(compressed.outputs[0]), [640, 360])
  assert.match(compressed.summary, /体积/)
  const resized = await run('resize', ['pair'], { width: 80 }, 'half')
  assert.deepEqual(dims(resized.outputs[0]), [80, 45])
  await run('resize', ['pair'], { width: 80, height: 80, fit: 'contain' }, 'padded')
  assert.deepEqual(await pixel('padded0', 25), [255, 255, 255, 255])
  await run('crop', ['pair'], { anchor: 'offset', left: 100, width: 40, height: 60 }, 'rect')
  assert.deepEqual(await pixel('rect0'), [0, 0, 255, 255])
  const turned = await run('rotate', ['pair'], { turn: '90' }, 'rotated')
  assert.deepEqual(dims(turned.outputs[0]), [90, 160])
  assert.deepEqual(await pixel('rotated0', 10, 10), [255, 0, 0, 255])
  assert.deepEqual(await pixel('rotated0', 10, 125), [0, 0, 255, 255])
  await run('rotate', ['pair'], { turn: 'flop' }, 'mirrored')
  assert.deepEqual(await pixel('mirrored0', 10, 10), [0, 0, 255, 255])
})

test('移动端 · 图片拼接、中文水印和纯色抠除', async () => {
  const joined = await run('join', ['red', 'blue'], { gap: 3, side: 80 }, 'joined')
  assert.deepEqual(dims(joined.outputs[0]), [80, 128])
  assert.deepEqual(await pixel('joined0', 2, 10), [255, 0, 0, 255])
  assert.deepEqual(await pixel('joined0', 2, 46), [255, 255, 255, 255])
  assert.deepEqual(await pixel('joined0', 2, 80), [0, 0, 255, 255])
  const horizontal = await run('join', ['red', 'blue'], { direction: 'horizontal', gap: 5, side: 90 })
  assert.deepEqual(dims(horizontal.outputs[0]), [255, 90])
  await run('watermark', ['red'], { text: '中文签名', size: 20, opacity: 100 }, 'watermark')
  assert.ok(await pixel('watermark0', 0, 0, true) > 30)
  await run('remove-bg', ['pair', 'alpha'], { key: '#ff0000' }, 'masked')
  assert.equal((await pixel('masked0', 10, 10))[3], 0)
  assert.deepEqual(await pixel('masked0', 120, 10), [0, 0, 255, 255])
  assert.ok(Math.abs((await pixel('masked1'))[3] - 128) <= 1)
})

test('移动端 · EXIF 方向、隐藏 GPS、显式查看和清除元数据', async () => {
  const before = await run('exif', ['jpeg'])
  assert.ok(before.table.rows.some(r => r[1] === '作者' && r[2] === 'super-slime'))
  assert.ok(before.table.rows.some(r => r[1] === '显示尺寸' && r[2] === '90 × 160 px'))
  assert.ok(!before.table.rows.some(r => /经度|纬度/.test(r[1])))
  const explicit = await run('exif', ['jpeg'], { gps: true })
  assert.ok(explicit.table.rows.some(r => r[1] === '纬度' && r[2] === '30'))
  const cleaned = await run('clean', ['jpeg'], {}, 'clean')
  assert.deepEqual(dims(cleaned.outputs[0]), [90, 160])
  const after = await run('exif', ['clean0'], { gps: true })
  assert.ok(!after.table.rows.some(r => /经度|纬度|作者|相机型号|原始拍摄方向/.test(r[1])))
})

test('移动端 · 主色板、像素取色、透明度、相似度对比及查重', async () => {
  const palette = await run('palette', ['pair'])
  assert.deepEqual(palette.table.rows.map(r => r[1]).sort(), ['#0000FF', '#FF0000'])
  assert.equal(palette.table.rows[0][3], '50.0%')
  const point = await run('palette', ['pair'], { mode: 'point', x: 100, y: 10 })
  assert.equal(point.table.rows[0][1], '#0000FF')
  const alpha = await run('palette', ['alpha'], { mode: 'point' })
  assert.match(alpha.table.rows[0][3], /^50\./)
  assert.match((await run('compare', ['red', 'same'])).summary, /100\.00%/)
  const diff = await run('compare', ['red', 'blue'])
  assert.doesNotMatch(diff.summary, /100\.00%/)
  assert.match(diff.image, /^data:image\/png;base64,/)
  const grouped = await run('duplicates', ['red', 'same', 'blue'])
  assert.deepEqual(grouped.table.rows.map(r => r[1]), ['红 色.png', '复制 1.png'])
  assert.equal((await run('duplicates', ['red', 'blue'])).table.rows.length, 0)
})

test('移动端 · 二维码离线中文、表情、批量、SVG 和识别失败', async () => {
  const message = '离线工具箱 😀 <图像> 100%'
  const qr = await run('qrcode', [], {}, 'code', message)
  assert.equal(qr.outputs[0].type, 'image/png')
  assert.deepEqual(dims(qr.outputs[0]), [512, 512])
  assert.equal((await run('scan', ['code0'])).text, message)
  const vector = await run('qrcode', [], { format: 'svg' }, '', message)
  assert.match(vector.outputs[0].svg, /^<svg/)
  const batch = await run('qrcode', [], { lines: true }, 'batch', '第一行\n\nhttps://example.invalid/q')
  assert.equal(batch.outputs.length, 2)
  const read = await run('scan', ['batch0', 'batch1', 'red'])
  assert.match(read.text, /第一行[\s\S]+example\.invalid[\s\S]+未识别/)
  await assert.rejects(run('scan', ['red']), /二维码/)
  await assert.rejects(run('qrcode', [], { dark: '#ffffff' }, '', 'a'), /颜色/)
  await assert.rejects(run('qrcode', [], { lines: true }, '', 'a\n'.repeat(33)), /32/)
})

test('移动端 · 尺寸及参数上限、错误格式、取消、降级解码及资源释放', async () => {
  await assert.rejects(run('convert', ['empty']), /为空/)
  await assert.rejects(run('convert', ['broken']), /有效的/)
  await assert.rejects(run('convert', ['huge']), /原图尺寸/)
  await assert.rejects(run('convert', Array(13).fill('red')), /最多选择/)
  await assert.rejects(run('resize', ['red'], { width: 8192, height: 8192, fit: 'fill' }), /结果缩小/)
  await assert.rejects(run('resize', ['red'], { width: 0, height: 0 }), /宽高/)
  await assert.rejects(run('crop', ['red'], { width: 300 }), /超出/)
  await assert.rejects(run('palette', ['red'], { mode: 'point', x: 300 }), /坐标/)
  await assert.rejects(run('convert', ['red'], { format: 'webp' }, '', '', 'unsupported'), /不支持/)
  await assert.rejects(run('resize', ['red'], {}, '', '', 'abort'), /取消/)
  await assert.rejects(run('resize', ['red'], {}, '', '', 'abortDecode'), /取消/)
  await assert.rejects(run('remove-bg', ['big'], {}, '', '', 'abortDraw'), /取消/)
  const fallback = await run('convert', ['red'], {}, 'fallback', '', 'fallback')
  assert.deepEqual(dims(fallback.outputs[0]), [160, 90])
  assert.deepEqual(await pixel('fallback0'), [255, 0, 0, 255])
})
