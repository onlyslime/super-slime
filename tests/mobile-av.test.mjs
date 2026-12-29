/** The only fixtures are synthetic PCM test signals and two generated WebM clips. */
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

// Generated locally with FFmpeg, no external material. Both clips contain six VP8 frames,
// three red and three blue (64 × 32 at 5 fps). One adds a silent 16 kHz Opus channel.
// Inputs: color=c=red:s=64x32:r=5:d=0.6, color=c=blue:s=64x32:r=5:d=0.6,
// anullsrc=sample_rate=16000:channel_layout=mono:d=1.2. Video filter: concat=n=2:v=1:a=0.
const withSound = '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'
const noSound = 'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAANrEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggL67AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECSwAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBQLqBIJqBAlWwhFW5gQESVMNn0HNzzWPAi2PFiAAAAAAAAAABZ8iYRaOHRU5DT0RFUkSHi0xhdmMgbGlidnB4Z8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMS4yMDAwMDAwMDAAH0O2dUGM54EAo8CBAACAUAMAnQEqQAAgAABHCIWFiIWEiAICAnWqA/gD+gIHhId82uUA/v1u8//jmTcwxP+Obf/xYTwOKMj/8VEAo8CBAMiAUAMAnQEqQAAgAABHCIWFiIWEiAICAnWqA/gD+gIHhId82uUA/v1u8//jmTcwxP+Obf/xYTwOKMj/8VEAo8CBAZCAUAMAnQEqQAAgAABHCIWFiIWEiAICAnWqA/gD+gIHhId82uUA/v1u8//jmTcwxP+Obf/xYTwOKMj/8VEAo7+BAliAEAMAnQEqQAAgAABHCIWFiIWEiAICAnWqA/gCB1CDNHGGgP7/TRL//FhX8WFfxYV/8WFf/PzO7cX85gCjv4EDIIAQAwCdASpAACAAAEcIhYWIhYSIAgICdaoD+AIHUIM0cYaA/v9NEv/8WFfxYV/FhX/xYV/8/M7txfzmAKO/gQPogBADAJ0BKkAAIAAARwiFhYiFhIgCAgJ1qgP4AgdQgzRxhoD+/00S//xYV/FhX8WFf/FhX/z8zu3F/OYAHFO7a+y7j7OBALeK94EB8YIBaPCBA7uPs4HIt4r3gQHxggFo8IFFu5CzggGQt4r3gQHxggFo8IGHu5CzggJYt4r3gQHxggFo8IHJu5GzggMgt4v3gQHxggFo8IIBCruRs4ID6LeL94EB8YIBaPCCAUs='

function wav({ rate = 16000, channels = 1, seconds = 1, level = .25, tone = false } = {}) {
  const count = Math.round(rate * seconds), stride = channels * 2
  const result = Buffer.alloc(44 + count * stride)
  result.write('RIFF', 0)
  result.writeUInt32LE(result.length - 8, 4)
  result.write('WAVEfmt ', 8)
  result.writeUInt32LE(16, 16)
  result.writeUInt16LE(1, 20)
  result.writeUInt16LE(channels, 22)
  result.writeUInt32LE(rate, 24)
  result.writeUInt32LE(rate * stride, 28)
  result.writeUInt16LE(stride, 32)
  result.writeUInt16LE(16, 34)
  result.write('data', 36)
  result.writeUInt32LE(result.length - 44, 40)
  for (let i = 0; i < count; i++) {
    const amplitude = level * (tone ? Math.sin(2 * Math.PI * i * 400 / rate) : 1)
    for (let c = 0; c < channels; c++) {
      result.writeInt16LE(Math.round(32767 * amplitude * (c ? .5 : 1)), 44 + i * stride + c * 2)
    }
  }
  return result.toString('base64')
}
const fixtures = {
  stereo: ['测试 双声道.wav', wav({ channels: 2 })],
  tone: ['测试 频率.wav', wav({ tone: true })],
  negative: ['第二 段.wav', wav({ rate: 8000, level: -.3, seconds: .5 })],
  video: ['红蓝 画面.webm', withSound],
  silent: ['没有 音轨.webm', noSound],
  broken: ['损坏 画面.webm', 'AAAA'],
  bad: ['错误 数据.wav', 'AAAA'],
  other: ['其他.txt', 'AAAA'],
  empty: ['空白.wav', ''],
}

let browser, context, page
const requests = [], errors = []
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))

before(async () => {
  assert.ok(edge, '请安装 Edge，或指定 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/mobile-media/in-memory')
  const bundled = await build({
    entryPoints: ['mobile/plugins/av.ts'], bundle: true, minify: true, write: false,
    platform: 'browser', format: 'esm', target: 'chrome120', charset: 'utf8', splitting: true, outdir, metafile: true,
  })
  assert.ok(Object.keys(bundled.metafile.inputs).every(key => !/node_modules/.test(key)))
  const origin = 'https://super-slime.test/'
  const files = new Map(bundled.outputFiles.map(item => [origin + relative(outdir, item.path).replaceAll('\\', '/'), item.contents]))
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block', permissions: [],
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><title>本地音视频</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; media-src blob: data:; img-src blob: data:" },
    })
    if (files.has(url)) return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(files.get(url)) })
    requests.push(url)
    return route.abort()
  })
  page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(origin)
  await page.evaluate(async data => {
    const av = (await import('./av.js')).default
    window.tools = new Map(av.map(tool => [tool.id, tool]))
    window.executed = new Set()
    window.files = new Map(Object.entries(data).map(([key, [name, encoded]]) =>
      [key, new File([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], name)]))
    window.urls = new Set()
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => {
      const url = create(blob)
      window.urls.add(url)
      return url
    }
    URL.revokeObjectURL = url => { window.urls.delete(url); revoke(url) }
  }, fixtures)
  console.log('mobile-av', browser.version(), 'chunks', files.size, 'bytes', [...files.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...files.values()].reduce((n, b) => n + gzipSync(b).length, 0))
})

after(async () => {
  try {
    if (page) {
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.executed.has(id))), [])
      assert.equal(await page.evaluate(() => window.urls.size), 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
    }
  } finally {
    await context?.close()
    await browser?.close()
  }
})

async function run(id, keys, options = {}, hooks = {}) {
  return page.evaluate(async ({ id, keys, options, hooks }) => {
    const files = keys.map(item => typeof item === 'string' ? window.files.get(item)
      : new File([item.size ? new Uint8Array(item.size) : Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))], item.name))
    const digest = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const before = await Promise.all(files.map(digest))
    const tool = window.tools.get(id), controller = new AbortController()
    const create = document.createElement.bind(document)
    const timeout = window.setTimeout
    const decode = OfflineAudioContext.prototype.decodeAudioData
    const media = [], canvases = [], fractions = []
    document.createElement = (...args) => {
      const element = create(...args)
      if (element instanceof HTMLMediaElement) {
        media.push(element)
        if (hooks.stallMedia) Object.defineProperty(element, 'src', { set() {}, get() { return '' } })
      }
      if (element instanceof HTMLCanvasElement) {
        canvases.push(element)
        if (hooks.badCanvas) element.toBlob = done => done(null)
      }
      return element
    }
    if (hooks.stallDecode) OfflineAudioContext.prototype.decodeAudioData = () => new Promise(() => {})
    if (hooks.stallDecode || hooks.stallMedia) {
      window.setTimeout = (fn, delay, ...args) => timeout(fn, delay >= 12000 ? 20 : delay, ...args)
    }
    if (hooks.cancelBefore) controller.abort()
    try {
      const result = await tool.run({
        files, options, signal: controller.signal, text: '',
        progress(fraction) {
          if (!(fraction >= (fractions.at(-1) ?? 0) && fraction <= 1)) throw new Error('任务进度回退')
          fractions.push(fraction)
          if (fraction >= hooks.abortAt) controller.abort()
        },
      })
      if (fractions[0] !== 0 || fractions.at(-1) !== 1) throw new Error('任务进度不完整')
      const outputs = []
      for (const { name, blob } of result.outputs ?? []) {
        if (blob.type.startsWith('image/')) {
          const bitmap = await createImageBitmap(blob)
          try {
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), context = canvas.getContext('2d')
            context.drawImage(bitmap, 0, 0)
            const pixel = [...context.getImageData(10, 10, 1, 1).data]
            outputs.push({ name, type: blob.type, width: bitmap.width, height: bitmap.height, pixel })
          } finally { bitmap.close() }
        } else {
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(blob)
          })
          const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer())
          outputs.push({ name, type: blob.type, base64, duration: audio.duration })
        }
      }
      window.executed.add(id)
      return { ...result, outputs }
    } finally {
      document.createElement = create
      window.setTimeout = timeout
      OfflineAudioContext.prototype.decodeAudioData = decode
      if (window.urls.size || media.some(node => !node.paused || node.hasAttribute('src'))) throw new Error('媒体资源未释放')
      if (canvases.some(canvas => canvas.width !== 1 || canvas.height !== 1)) throw new Error('画布未释放')
      if ((await Promise.all(files.map(digest))).join('|') !== before.join('|')) throw new Error('原件发生变化')
    }
  }, { id, keys, options, hooks })
}

function readWav(output, rate, channels, count) {
  const raw = Buffer.from(output.base64, 'base64')
  assert.equal(output.type, 'audio/wav')
  assert.equal(raw.subarray(0, 4).toString(), 'RIFF')
  assert.equal(raw.readUInt32LE(4), raw.length - 8)
  assert.equal(raw.subarray(8, 16).toString(), 'WAVEfmt ')
  assert.equal(raw.readUInt32LE(16), 16)
  assert.equal(raw.readUInt16LE(20), 1)
  assert.equal(raw.readUInt16LE(22), channels)
  assert.equal(raw.readUInt32LE(24), rate)
  assert.equal(raw.readUInt32LE(28), rate * 2 * channels)
  assert.equal(raw.readUInt16LE(32), 2 * channels)
  assert.equal(raw.readUInt16LE(34), 16)
  assert.equal(raw.subarray(36, 40).toString(), 'data')
  assert.equal(raw.readUInt32LE(40), raw.length - 44)
  const frames = (raw.length - 44) / (2 * channels)
  if (count != null) assert.equal(frames, count)
  assert.ok(Math.abs(frames / rate - output.duration) < .001)
  return { frames, value: (i, channel = 0) => raw.readInt16LE(44 + (i * channels + channel) * 2) / 32768 }
}
const settings = { sampleRate: '16000' }
const close = (actual, expected, tolerance = .001) => assert.ok(Math.abs(actual - expected) < tolerance, actual + ' vs ' + expected)

test('audio.info 和 video.info · 文件名、时长、WAV 参数与画面分辨率', async () => {
  assert.equal(await page.evaluate(() => window.tools.size), 8)
  const audio = await run('audio.info', ['stereo', 'negative'])
  assert.deepEqual(audio.table.rows[0].slice(0, 6), ['测试 双声道.wav', 'WAV', 1, 16000, 2, 16])
  assert.deepEqual(audio.table.rows[1].slice(0, 6), ['第二 段.wav', 'WAV', .5, 8000, 1, 16])
  assert.equal(audio.table.rows[0].at(-1), 64044)
  const video = await run('video.info', ['video', 'silent'])
  assert.equal(video.table.rows.length, 2)
  assert.deepEqual(video.table.rows[0].slice(3, 5), [64, 32])
  close(video.table.rows[0][2], 1.2, .02)
  assert.equal(video.table.rows[0].at(-1), Buffer.from(withSound, 'base64').length)
})

test('audio.convert · 批量重名、立体声、单声道与重采样', async () => {
  const result = await run('audio.convert', ['stereo', 'stereo'], settings)
  assert.deepEqual(result.outputs.map(o => o.name), ['测试 双声道_转换.wav', '测试 双声道_转换 (2).wav'])
  for (const output of result.outputs) {
    const samples = readWav(output, 16000, 2, 16000)
    close(samples.value(1000), .25)
    close(samples.value(1000, 1), .125)
  }
  const mono = await run('audio.convert', ['stereo'], { sampleRate: '48000', mono: true })
  close(readWav(mono.outputs[0], 48000, 1, 48000).value(5000), .1875)
})

test('audio.trim · 片段起点、时长和截取至文件尾', async () => {
  const first = await run('audio.trim', ['tone'], { ...settings, start: .251, length: .5 })
  const trimmed = readWav(first.outputs[0], 16000, 1, 8000)
  close(trimmed.value(0), .25 * Math.sin(2 * Math.PI * 400 * .251))
  const rest = await run('audio.trim', ['tone'], { ...settings, start: .75, length: 0 })
  readWav(rest.outputs[0], 16000, 1, 4000)
  await assert.rejects(run('audio.trim', ['tone'], { start: 1.1 }), /超出音轨/)
})

test('audio.volume · 增益、峰值保护与未限制时的削波提示', async () => {
  const amplified = await run('audio.volume', ['tone'], { ...settings, gain: 6 })
  close(readWav(amplified.outputs[0], 16000, 1, 16000).value(10), .25 * 10 ** .3)
  const limited = await run('audio.volume', ['tone'], { ...settings, gain: 24 })
  assert.match(limited.summary, /限制峰值/)
  close(readWav(limited.outputs[0], 16000, 1, 16000).value(10), .98)
  const clipped = await run('audio.volume', ['tone'], { ...settings, gain: 24, limit: false })
  assert.match(clipped.summary, /削波/)
  close(readWav(clipped.outputs[0], 16000, 1, 16000).value(30), -1)
})

test('audio.merge · 不同采样率、不同声道、拼接顺序与时长', async () => {
  const joined = await run('audio.merge', ['stereo', 'negative'], settings)
  assert.equal(joined.outputs.length, 1)
  const samples = readWav(joined.outputs[0], 16000, 2, 24000)
  close(samples.value(1000), .25)
  close(samples.value(1000, 1), .125)
  close(samples.value(20000), -.3)
  close(samples.value(20000, 1), -.3)
  await assert.rejects(run('audio.merge', ['tone']), /2 至/)
})

test('video.audio · 提取静音 Opus 音轨、截取片段与无音轨提示', async () => {
  const extracted = await run('video.audio', ['video'], { ...settings, start: .1, length: .5, mono: true })
  const samples = readWav(extracted.outputs[0], 16000, 1, 8000)
  for (let i = 0; i < samples.frames; i += 113) close(samples.value(i), 0)
  await assert.rejects(run('video.audio', ['silent']), /音轨/)
})

test('video.frame · 首帧、精确到秒的选择、间隔抽取和回读像素', async () => {
  const first = await run('video.frame', ['video'])
  assert.equal(first.outputs[0].name, '红蓝 画面_帧_000000ms.png')
  assert.equal(first.outputs[0].type, 'image/png')
  assert.equal(first.outputs[0].width, 64)
  assert.equal(first.outputs[0].height, 32)
  assert.match(first.image, /^data:image\/jpeg;base64,/)
  assert.ok(first.outputs[0].pixel[0] > 230 && first.outputs[0].pixel[2] < 20)
  const blue = await run('video.frame', ['silent'], { start: .9, format: 'jpg', quality: 95 })
  assert.equal(blue.outputs[0].type, 'image/jpeg')
  assert.ok(blue.outputs[0].pixel[2] > 230 && blue.outputs[0].pixel[0] < 20)
  const multiple = await run('video.frame', ['video'], { mode: 'interval', start: .1, interval: .7, limit: 4 })
  assert.equal(multiple.outputs.length, 2)
  assert.ok(multiple.outputs[0].pixel[0] > 230 && multiple.outputs[1].pixel[2] > 230)
  await assert.rejects(run('video.frame', ['video'], { start: 3 }), /超出视频时长/)
})

test('异常输入、批量上限、文件大小、时长和字段校验', async () => {
  await assert.rejects(run('video.info', ['broken']), /无法读取/)
  await assert.rejects(run('audio.convert', ['bad']), /无法读取/)
  await assert.rejects(run('audio.info', ['other']), /格式/)
  await assert.rejects(run('audio.info', ['empty']), /为空/)
  await assert.rejects(run('audio.trim', ['tone'], { sampleRate: 'invalid' }), /采样率/)
  await assert.rejects(run('video.frame', ['video'], { mode: 'interval', limit: 2.5 }), /最多抽取/)
  await assert.rejects(run('video.frame', ['video', 'video', 'video'], { mode: 'interval', limit: 12 }), /24 张/)
  await assert.rejects(run('audio.convert', [{ name: '太 大.wav', size: 16 * 1024 ** 2 + 1 }]), /16 MB/)
  await assert.rejects(run('audio.convert', [{ name: '太 长.wav', base64: wav({ seconds: 91, rate: 8000 }) }]), /90 秒/)
})

test('取消、媒体加载与解码超时、编码失败及资源回收', async () => {
  await assert.rejects(run('video.info', ['video'], {}, { cancelBefore: true }), /AbortError|aborted/)
  await assert.rejects(run('video.frame', ['video'], {}, { abortAt: .1 }), /AbortError|aborted/)
  await assert.rejects(run('audio.merge', ['tone', 'stereo'], {}, { abortAt: .5 }), /AbortError|aborted/)
  await assert.rejects(run('audio.volume', ['tone'], {}, { abortAt: .6 }), /AbortError|aborted/)
  await assert.rejects(run('video.info', ['video'], {}, { stallMedia: true }), /加载媒体超时/)
  await assert.rejects(run('audio.convert', ['tone'], {}, { stallDecode: true }), /解码音频超时/)
  await assert.rejects(run('video.frame', ['video'], {}, { badCanvas: true }), /生成指定格式/)
  for (let i = 0; i < 5; i++) {
    const next = await run('video.frame', ['video', 'video'], { start: .8, format: 'jpg' })
    assert.equal(next.outputs.length, 2)
    assert.notEqual(next.outputs[0].name, next.outputs[1].name)
  }
})
