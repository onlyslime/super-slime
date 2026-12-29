/** Browser-level local conversion tests. FFmpeg generates colour geometry and test tones in memory. */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const ffmpeg = process.env.SUPER_SLIME_TEST_FFMPEG || 'ffmpeg'
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(path => join(path, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const moduleMode = process.env.SUPER_SLIME_TEST_FILM_ESM === '1'
const MiB = 1024 ** 2
const requests = [], errors = []
let browser, context, page

function generate(name, { audio = 1, width = 320, height = 180, seconds = 2.5, fps = 16,
  dense = false, tracks = 1, badAudio = false, tagged = true, hdr = false,
  marker = 'red', tone = 440, soundLength = seconds, sampleRate = 48000, bFrames = 0, vp9 = false } = {}) {
  const web = name.endsWith('.webm')
  const base = (dense ? 'testsrc2=' : 'color=c=0x303030:') + 's=' + width + 'x' + height + ':r=' + fps + ':d=' + seconds
  const clip = [
    base, 'drawbox=x=0:y=0:w=iw/4:h=ih:color=' + marker + ':t=fill',
    'drawbox=x=iw*3/4:y=0:w=iw/4:h=ih:color=blue:t=fill',
    "drawbox=x=iw/4:y=0:w=iw/2:h=ih:color=lime:t=fill:enable='gte(t,1.25)'",
  ].join(',')
  const args = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', clip]
  if (audio) {
    args.push('-f', 'lavfi', '-i', 'sine=frequency=' + tone + ':sample_rate=' + sampleRate + ':duration=' + soundLength)
    args.push('-map', '0:v')
    for (let i = 0; i < tracks; i++) args.push('-map', '1:a')
    args.push('-ac', String(audio))
  } else args.push('-an')
  args.push('-g', '12', '-pix_fmt', 'yuv420p')
  if (hdr) args.push('-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc')
  else if (tagged) args.push('-color_primaries', 'smpte170m', '-color_trc', 'smpte170m', '-colorspace', 'smpte170m')
  if (web) args.push('-c:v', vp9 ? 'libvpx-vp9' : 'libvpx', '-crf', '8', '-b:v', '900k', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '64k', '-f', 'webm')
  else {
    args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-bf', String(bFrames),
      '-c:a', badAudio ? 'libmp3lame' : 'aac', '-b:a', '96k')
    if (name.endsWith('.mkv')) args.push('-f', 'matroska')
    else args.push('-movflags', 'frag_keyframe+empty_moov', '-f', name.endsWith('.mov') ? 'mov' : 'mp4')
  }
  const bytes = execFileSync(ffmpeg, [...args, 'pipe:1'], { windowsHide: true, maxBuffer: 16 * MiB })
  return { name, base64: bytes.toString('base64'), bytes: bytes.length }
}

function rotate(source, degrees) {
  const data = execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-display_rotation:v:0', String(degrees), '-i', 'pipe:0', '-map', '0', '-c', 'copy',
    '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1',
  ], { input: Buffer.from(source.base64, 'base64'), windowsHide: true })
  return { name: '竖屏 旋转.mp4', base64: data.toString('base64') }
}

before(async () => {
  assert.ok(edge, '请安装 Edge 或提供 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/mobile-film/in-memory')
  const official = await readFile('node_modules/mediabunny/dist/bundles/mediabunny.min.mjs')
  const bundle = await build({
    entryPoints: ['mobile/plugins/film.ts'], bundle: true, minify: true, write: false, platform: 'browser', outdir,
    charset: 'utf8', target: 'chrome120', metafile: true, supported: { 'inline-script': true },
    ...(moduleMode ? { format: 'esm', splitting: true } : { format: 'iife', globalName: 'superSlimeFilm' }),
    plugins: [{
      name: 'local-film',
      setup(b) {
        b.onResolve({ filter: /^mediabunny$/ }, args => {
          assert.equal(args.kind, 'dynamic-import')
          return { path: 'mediabunny', namespace: 'film' }
        })
        b.onLoad({ filter: /.*/, namespace: 'film' }, () => ({
          contents: 'module.exports=globalThis.__slimeVendor("mediabunny")', loader: 'js',
        }))
      },
    }],
  })
  assert.ok(Object.keys(bundle.metafile.inputs).every(name => !name.includes('node_modules/mediabunny/')))
  const origin = 'https://super-slime.test/'
  const assets = new Map(bundle.outputFiles.map(x => [origin + relative(outdir, x.path).replaceAll('\\', '/'), x.contents]))
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-CN', deviceScaleFactor: 2, hasTouch: true,
    isMobile: true, offline: true, serviceWorkers: 'block', permissions: [],
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html;charset=utf-8', body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>本地短片</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self' blob:; worker-src blob:; img-src blob: data:; media-src blob: data:" },
    })
    if (!assets.has(url)) { requests.push(url); return route.abort() }
    return route.fulfill({ contentType: 'text/javascript;charset=utf-8', body: Buffer.from(assets.get(url)) })
  })
  page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.on('download', () => errors.push('不应自动下载'))
  await page.goto(origin)
  if (!moduleMode) await page.addScriptTag({ url: origin + 'film.js' })
  await page.evaluate(async ({ code, moduleMode }) => {
    const tools = moduleMode ? (await import('./film.js')).default : window.superSlimeFilm.default
    window.tools = new Map(tools.map(x => [x.id, x]))
    window.executed = new Set()
    window.handles = []
    window.urls = new Set()
    window.violations = []
    window.addEventListener('securitypolicyviolation', e => window.violations.push(e.blockedURI))
    for (const name of ['VideoDecoder', 'VideoEncoder', 'AudioDecoder', 'AudioEncoder']) {
      if (typeof window[name] !== 'function') throw new Error('请使用支持 WebCodecs 的 Edge')
      window[name] = new Proxy(window[name], {
        construct(target, args) {
          const instance = Reflect.construct(target, args)
          window.handles.push(instance)
          return instance
        },
      })
    }
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); window.urls.add(url); return url }
    URL.revokeObjectURL = url => { window.urls.delete(url); revoke(url) }
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    let vendor
    try { vendor = await import(url) }
    finally { URL.revokeObjectURL(url) }
    window.__slimeVendor = name => {
      if (name !== 'mediabunny') throw new Error('错误组件')
      return vendor
    }
  }, { code: official.toString(), moduleMode })
  console.log('mobile-film', browser.version(), moduleMode ? 'esm' : 'iife', 'scripts', assets.size,
    'bytes', [...assets.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...assets.values()].reduce((n, b) => n + gzipSync(b).length, 0),
    'official', official.length, 'gzip', gzipSync(official).length)
})

after(async () => {
  try {
    if (page && await page.evaluate(() => !!window.executed)) {
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.executed.has(id))), [])
      assert.deepEqual(await page.evaluate(() => window.violations), [])
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
    }
  } finally {
    await context?.close()
    await browser?.close()
  }
})

const clip = generate('几何 片段.mp4')
const webm = generate('浏览器 片段.webm', { audio: 2 })
const silent = generate('静音 几何.m4v', { audio: 0 })
const dense = generate('图案 压缩.mp4', { dense: true, width: 720, height: 404, seconds: 3 })

async function run(action, inputs, options = {}, controls = {}) {
  return page.evaluate(async ({ action, inputs, options, controls }) => {
    const id = 'video.' + action
    window.executed.add(id)
    const input = item => item.saved == null
      ? new File([item.size ? new Uint8Array(item.size) : Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))], item.name)
      : new File([window.finished[item.saved].blob], item.name)
    const files = inputs.map(input)
    window.originals = files
    const digest = async f => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].join(',')
    const fingerprints = await Promise.all(files.map(digest))
    const controller = new AbortController(), steps = []
    if (controls.before) controller.abort()
    const encoder = window.VideoEncoder, sound = window.AudioEncoder, timer = window.setTimeout
    if (controls.missing) window.VideoEncoder = undefined
    if (controls.noAudio) window.AudioEncoder = undefined
    if (controls.timeout) window.setTimeout = (fn, ms, ...args) => timer(fn, ms === 180000 ? 5 : ms, ...args)
    let restore, probeFinished = false, initialized, deadline
    if (controls.interruptRead) {
      // Interrupt exactly when Mediabunny starts its first real frame read.
      // Instrument this page's SDK only. No synthetic frames or codec delays.
      const { Conversion, VideoSampleSink } = window.__slimeVendor('mediabunny')
      const init = Conversion.init, get = VideoSampleSink.prototype.getSample
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 180000) deadline = fn
        return timer(fn, ms, ...args)
      }
      Conversion.init = async function (...args) {
        initialized = await init.apply(this, args)
        return initialized
      }
      VideoSampleSink.prototype.getSample = async function (...args) {
        const reading = get.apply(this, args)
        if (controls.interruptRead === 'timeout') deadline()
        else controller.abort()
        const frame = await reading
        probeFinished = !!frame
        return frame
      }
      restore = () => {
        Conversion.init = init
        VideoSampleSink.prototype.getSample = get
      }
    }
    try {
      const result = await window.tools.get(id).run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (steps.at(-1) ?? 0) || v > 1) throw new Error('进度错误')
          steps.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (steps[0] !== 0 || steps.at(-1) !== 1) throw new Error('任务进度未完成')
      window.finished = result.outputs
      const outputs = result.outputs.map(x => ({ name: x.name, type: x.blob.type, bytes: x.blob.size }))
      return { outputs, summary: result.summary, table: result.table, steps: steps.length }
    } catch (error) {
      return { error: error.message, type: error.name, steps: steps.length }
    } finally {
      window.VideoEncoder = encoder
      window.AudioEncoder = sound
      window.setTimeout = timer
      restore?.()
      if (controls.interruptRead) {
        if (!probeFinished) throw new Error('首帧读取未收尾就已返回')
        if (action !== 'merge' && (initialized?.state !== 'canceled' ||
          initialized.output.state !== 'canceled' || !initialized.input.disposed)) {
          throw new Error('超时后完成初始化的转换未被取消')
        }
        if (window.handles.some(h => h.state !== 'closed')) throw new Error('任务返回时编解码器仍在运行')
      }
      for (const [index, file] of files.entries()) if (await digest(file) !== fingerprints[index]) throw new Error('原件内容改变')
      await new Promise(resolve => setTimeout(resolve, 35))
      const active = window.handles.filter(x => x.state !== 'closed').map(x => x.constructor.name + '.' + x.state)
      window.handles.length = 0
      if (active.length || window.urls.size) throw new Error('未释放资源 ' + active.join(',') + ' URL ' + window.urls.size)
    }
  }, { action, inputs, options, controls })
}

async function success(action, inputs, options) {
  const result = await run(action, inputs, options)
  assert.ifError(result.error)
  assert.equal(result.outputs.length, action === 'merge' ? 1 : inputs.length)
  assert.equal(result.table.rows.length, inputs.length)
  assert.ok(result.outputs.every(out => out.bytes > 0 && !inputs.some(f => f.name === out.name)))
  assert.ok(result.steps > 5)
  return result
}

// Independent playback verification. No Mediabunny functions are used here.
async function read(index = 0, time = .1, original = false) {
  return page.evaluate(async ({ index, time, original }) => {
    const blob = original ? window.originals[index] : window.finished[index].blob
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    const url = URL.createObjectURL(blob)
    const wait = (event, begin) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('视频回读超时')), 10000)
      video.addEventListener(event, () => { clearTimeout(timer); resolve() }, { once: true })
      video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('视频回读失败')) }, { once: true })
      begin()
    })
    try {
      await wait('loadeddata', () => { video.src = url; video.load() })
      await wait('seeked', () => { video.currentTime = Math.min(video.duration - .05, time) })
      const canvas = document.createElement('canvas')
      const w = canvas.width = video.videoWidth, h = canvas.height = video.videoHeight
      const g = canvas.getContext('2d', { willReadFrequently: true })
      g.drawImage(video, 0, 0)
      const sample = (x, y) => [...g.getImageData(Math.floor(x * w), Math.floor(y * h), 1, 1).data].slice(0, 3)
      const pixels = { left: sample(.1, .5), right: sample(.9, .5), center: sample(.5, .5), top: sample(.1, .05) }
      canvas.width = canvas.height = 1
      const audio = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(await blob.arrayBuffer()).catch(() => null)
      let rms = 0, frequency = 0
      if (audio) {
        const values = audio.getChannelData(0)
        for (const v of values) rms += v * v
        rms = Math.sqrt(rms / values.length)
        const start = Math.floor(Math.max(0, time - .1) * audio.sampleRate)
        const stop = Math.min(values.length, start + Math.round(.2 * audio.sampleRate))
        let count = 0
        for (let i = start + 1; i < stop; i++) if (values[i - 1] < 0 && values[i] >= 0) count++
        if (stop > start) frequency = count * audio.sampleRate / (stop - start)
      }
      return { w, h, duration: video.duration, pixels, channels: audio?.numberOfChannels, audioSeconds: audio?.duration, rms, frequency }
    } finally {
      video.pause()
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(url)
    }
  }, { index, time, original })
}

function near(pixel, color, delta = 25) {
  assert.ok(pixel.every((n, i) => Math.abs(n - color[i]) <= delta), '实际 ' + pixel + ' 与目标 ' + color + ' 不符')
}
function sound(media, channels) {
  assert.equal(media.channels, channels)
  assert.ok(media.rms > .02 && media.rms < .2, '无法读回测试正弦波 ' + media.rms)
  assert.ok(Math.abs(media.audioSeconds - media.duration) < .2)
}

test('格式转换与中文重名批量，H.264 / AAC 和 VP9 / Opus 互转保留声音', async () => {
  const first = await success('convert', [clip, clip], { format: 'webm' })
  assert.deepEqual(first.outputs.map(f => f.name), ['几何 片段_转换.webm', '几何 片段_转换 (2).webm'])
  assert.equal(first.outputs[0].type, 'video/webm')
  for (let i = 0; i < 2; i++) {
    const result = await read(i)
    assert.deepEqual([result.w, result.h], [320, 180])
    near(result.pixels.left, [255, 0, 0])
    near(result.pixels.right, [0, 0, 255])
    sound(result, 1)
  }
  await success('convert', [{ saved: 0, name: '生成副本.webm' }], { format: 'mp4' })
  sound(await read(), 1)
  const second = await success('convert', [webm], { format: 'mp4' })
  assert.equal(second.outputs[0].type, 'video/mp4')
  const back = await read()
  sound(back, 2)
  assert.ok(Math.abs(back.duration - 2.5) < .15)
})

test('压缩确实缩小高码率素材，保留声音并限制最长边', async () => {
  const output = await success('compress', [dense], { ratio: '35', maxSide: '640' })
  console.log('compressed bytes', dense.bytes, '->', output.outputs[0].bytes)
  assert.ok(output.outputs[0].bytes < dense.bytes)
  assert.match(output.summary, /减少/)
  const decoded = await read()
  assert.deepEqual([decoded.w, decoded.h], [640, 360])
  sound(decoded, 1)
})

test('非关键帧起点剪辑，片尾截短，截取时长与中央色块独立核对', async () => {
  await success('trim', [clip], { start: 1.4, duration: .72 })
  const scene = await read()
  const original = await read(0, 1.5, true)
  near(original.pixels.center, [0, 255, 0])
  near(scene.pixels.center, original.pixels.center)
  assert.ok(Math.abs(scene.duration - .72) < .12)
  sound(scene, 1)
  const result = await success('trim', [webm], { start: 1.8, duration: 5, format: 'webm' })
  assert.match(result.summary, /片尾/)
  const tail = await read()
  assert.ok(Math.abs(tail.duration - .7) < .12)
  sound(tail, 2)
})

test('调整分辨率时可使用原比例、留黑边、居中铺满或拉伸，无声输入保持无声', async () => {
  await success('resize', [silent], { width: 160 })
  const scaled = await read()
  assert.deepEqual([scaled.w, scaled.h, scaled.channels], [160, 90, undefined])
  for (const fit of ['contain', 'cover', 'stretch']) {
    await success('resize', [clip], { width: 160, height: 160, fit })
    const media = await read()
    assert.deepEqual([media.w, media.h], [160, 160])
    near(media.pixels.top, fit === 'contain' ? [0, 0, 0] : fit === 'stretch' ? [255, 0, 0] : [48, 48, 48])
    sound(media, 1)
  }
})

test('居中裁切和指定坐标区域，右侧选区只保留蓝色画面', async () => {
  await success('crop', [webm])
  const center = await read()
  assert.deepEqual([center.w, center.h], [180, 180])
  near(center.pixels.center, [48, 48, 48])
  sound(center, 2)
  await success('crop', [clip], { width: 80, height: 120, x: 240, y: 0, origin: 'custom', format: 'webm' })
  const region = await read()
  assert.deepEqual([region.w, region.h], [80, 120])
  for (const pixel of Object.values(region.pixels)) near(pixel, [0, 0, 255])
  sound(region, 1)
})

async function failure(action, inputs, expected, options = {}, controls = {}) {
  const result = await run(action, inputs, options, controls)
  assert.match(result.error ?? '', expected)
  assert.equal(result.outputs, undefined)
}

function tone(media, hz) {
  assert.ok(Math.abs(media.frequency - hz) < 10, '实际音调 ' + media.frequency + ' Hz，预期 ' + hz + ' Hz')
}

async function identicalPackets() {
  const same = await page.evaluate(async () => {
    const m = window.__slimeVendor('mediabunny')
    async function packets(blob) {
      const input = new m.Input({ source: new m.BlobSource(blob), formats: [m.MP4, m.WEBM] })
      const result = { video: [], audio: [] }
      try {
        for (const track of await input.getTracks()) {
          for await (const packet of new m.EncodedPacketSink(track).packets()) result[track.type].push(packet.data)
        }
        return result
      } finally { input.dispose() }
    }
    const sources = await Promise.all(window.originals.map(packets))
    const out = await packets(window.finished[0].blob)
    return ['video', 'audio'].every(key => {
      const expected = sources.flatMap(x => x[key])
      return out[key].length === expected.length && expected.every((p, i) =>
        p.length === out[key][i].length && p.every((value, j) => out[key][i][j] === value))
    })
  })
  assert.equal(same, true, '重封装必须保留原始音视频包和轨道内的顺序')
}

test('视频合并保留 MP4 编码包，三段顺序、音调和接缝前后色块可独立核对', async () => {
  const second = generate('蓝 片段.mp4', { marker: 'blue', tone: 660, seconds: 1.5 })
  const last = generate('绿 片段.m4v', { marker: 'lime', tone: 880, seconds: 2 })
  const result = await success('merge', [clip, second, last])
  assert.equal(result.outputs[0].name, '几何 片段_合并.mp4')
  assert.equal(result.outputs[0].type, 'video/mp4')
  assert.match(result.summary, /3 段/)
  await identicalPackets()
  for (const [index, [color, hz]] of [[[255, 0, 0], 440], [[0, 0, 255], 660], [[0, 255, 0], 880]].entries()) {
    const row = result.table.rows[index]
    for (const t of [.18, parseFloat(row[3]) - .18]) {
      const media = await read(0, parseFloat(row[2]) + t)
      sound(media, 1)
      tone(media, hz)
      near(media.pixels.left, color)
      assert.ok(Math.abs(media.duration - 6) < .12)
    }
  }
})

test('视频合并 WebM 双声道 VP8、VP9 与 Opus，顺序和内容保持，首尾接缝可播放', async () => {
  for (const vp9 of [false, true]) {
    const first = vp9 ? generate('九号片段.webm', { audio: 2, vp9 }) : webm
    const next = generate('另一 段.webm', { marker: 'lime', tone: 660, seconds: 1.5, audio: 2, vp9 })
    const result = await success('merge', [next, first])
    assert.equal(result.outputs[0].type, 'video/webm')
    await identicalPackets()
    const before = await read(0, 1.3), after = await read(0, 1.7)
    near(before.pixels.left, [0, 255, 0])
    near(after.pixels.left, [255, 0, 0])
    tone(before, 660)
    tone(after, 440)
    sound(after, 2)
    assert.ok(Math.abs(after.duration - 4) < .1)
  }
})

test('视频合并无声素材与含 B 帧的片段，合并不需要启用编码器', async () => {
  const videos = [silent, silent]
  await success('merge', videos)
  await identicalPackets()
  const media = await read(0, 2.9)
  assert.equal(media.channels, undefined)
  assert.ok(Math.abs(media.duration - 5) < .05)
  const b = generate('重排 B 帧.mp4', { bFrames: 2, audio: 0 })
  await success('merge', [b, b])
  await identicalPackets()
  near((await read(0, 2.8)).pixels.center, [48, 48, 48])
  const result = await run('merge', [clip, clip], {}, { missing: true, noAudio: true })
  assert.ifError(result.error)
  sound(await read(), 1)
})

test('竖拍 MP4 同向合并保留方向，拒绝反向拼接，44.1 kHz 音频也可加速', async () => {
  const sample = generate('手机 录制.mp4', { sampleRate: 44100 })
  const vertical = rotate(sample, 90)
  await success('merge', [vertical, vertical])
  await identicalPackets()
  for (const t of [.3, 3]) {
    const result = await read(0, t)
    assert.deepEqual([result.w, result.h], [180, 320])
    near(result.pixels.top, [0, 0, 255])
    tone(result, 440)
  }
  await failure('merge', [vertical, rotate(sample, 270)], /方向/)
  await failure('merge', [clip, sample], /音轨/)
  await success('speed', [vertical], { rate: '1.25' })
  const moved = await read(0, .5)
  near(moved.pixels.top, [0, 0, 255])
  tone(moved, 550)
})

test('手机内先统一转换再合并，两种输出容器均支持复用已生成文件', async () => {
  const other = generate('不同输入.webm', { marker: 'lime', tone: 660, seconds: 2 })
  for (const format of ['mp4', 'webm']) {
    const converted = await success('convert', [clip, other], { format })
    await success('merge', converted.outputs.map((f, saved) => ({ saved, name: f.name })))
    await identicalPackets()
    const before = await read(0, 1), after = await read(0, 3.5)
    tone(before, 440)
    tone(after, 660)
    near(after.pixels.left, [0, 255, 0])
  }
})

test('视频合并对来源、编码参数、声音、体积和总时长做严格预检', async () => {
  await failure('merge', [clip], /2 至 3/)
  await failure('merge', Array(4).fill(clip), /2 至 3/)
  await failure('merge', [clip, { name: '过大.mp4', size: 24 * MiB }], /合计/)
  await failure('merge', [clip, { name: '空白.mp4', base64: '' }], /不能合并/)
  await failure('merge', [clip, { name: '错误.mp4', base64: 'YWJj' }], /无法读取/)
  await failure('merge', [clip, { ...clip, name: '误选.mov' }], /不支持的文件格式/)
  await failure('merge', [clip, webm], /容器或编码/)
  await failure('merge', [clip, dense], /尺寸或方向/)
  await failure('merge', [clip, silent], /音轨/)
  await failure('merge', [clip, generate('颜色参数.mp4', { tagged: false })], /编码参数/)
  await failure('merge', [clip, generate('双声道.mp4', { audio: 2 })], /音轨/)
  await failure('merge', [clip, generate('少声音.mp4', { soundLength: 1.5 })], /音画边界/)
  const long = generate('分段.mp4', { seconds: 32, fps: 2, width: 64, height: 48, audio: 0 })
  await failure('merge', [long, long], /合计不能超过 60 秒/)
})

test('视频合并在检查、写入、封装、回读均可取消，之后可重试', async () => {
  for (const controls of [{ before: true }, { abortAt: .08 }, { abortAt: .3 }, { abortAt: .83 }, { abortAt: .89 }]) {
    const result = await run('merge', [clip, clip], {}, controls)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  await failure('merge', [clip, clip, clip], /合并超过 3 分钟/, {}, { timeout: true })
  const result = await success('merge', [clip, { ...clip, name: '几何 片段_合并.mp4' }])
  assert.equal(result.outputs[0].name, '几何 片段_合并 (2).mp4')
})

test('倍速五档逐项回读 MP4 和 WebM 的画面位置、时长、采样音调与声道', async () => {
  for (const [rate, format] of [[.5, 'mp4'], [.75, 'webm'], [1.25, 'mp4'], [1.5, 'webm'], [2, 'mp4']]) {
    const input = format === 'mp4' ? webm : clip
    const output = await success('speed', [input], { rate: String(rate), format })
    assert.match(output.summary, /变调/)
    assert.equal(output.outputs[0].type, 'video/' + format)
    assert.ok(output.outputs[0].name.endsWith('_' + rate + '倍速.' + format))
    for (const [time, color] of [[.6, [48, 48, 48]], [1.7, [0, 255, 0]]]) {
      const movie = await read(0, time / rate)
      near(movie.pixels.center, color)
      assert.ok(Math.abs(movie.duration - 2.5 / rate) < .13)
      sound(movie, input === webm ? 2 : 1)
      tone(movie, 440 * rate)
    }
  }
})

test('跨越重采样器的五秒缓冲区，慢放后两侧的声音和画面连续', async () => {
  const long = generate('长片段.webm', { seconds: 6, audio: 2, width: 160, height: 90 })
  await success('speed', [long], { rate: '0.5', format: 'mp4' })
  for (const t of [9.7, 10.3, 11.6]) {
    const media = await read(0, t)
    near(media.pixels.center, [0, 255, 0])
    tone(media, 220)
    sound(media, 2)
    assert.ok(Math.abs(media.duration - 12) < .1)
  }
})

test('默认加速 1.5 倍，同名批处理、无声与有声片段均能回读', async () => {
  const output = await success('speed', [silent, silent, clip])
  assert.equal(output.outputs[1].name, '静音 几何_1.5倍速 (2).mp4')
  for (const index of [0, 1]) {
    const media = await read(index)
    assert.equal(media.channels, undefined)
    assert.ok(Math.abs(media.duration - 2.5 / 1.5) < .1)
  }
  tone(await read(2, .5), 660)
})

test('倍速限制输出时长与帧率，缺少音频编码、异常值、取消时均不提供半成品', async () => {
  const bounds = { audio: 0, width: 64, height: 48 }
  await failure('speed', [clip], /播放倍速/, { rate: '1.1' })
  await failure('speed', [clip], /音频编解码器/, {}, { noAudio: true })
  await failure('speed', [generate('慢放.mp4', { ...bounds, seconds: 32, fps: 2 })], /0.25 至 60 秒/, { rate: '0.5' })
  await failure('speed', [generate('太短.mp4', { ...bounds, seconds: .375 })], /0.25 至 60 秒/, { rate: '2' })
  await failure('speed', [generate('高帧率.mp4', { ...bounds, fps: 40 })], /变速后平均帧率/, { rate: '2' })
  for (const abortAt of [.33, .94]) {
    const result = await run('speed', [clip], { rate: '0.5' }, { abortAt })
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  await success('speed', [clip], { rate: '2' })
  tone(await read(0, .5), 880)
})

test('无色彩矩阵的标清输入在结果中标注潜在色差，时长填 0 保留至片尾', async () => {
  const file = generate('未标记 颜色.mp4', { tagged: false })
  const result = await success('trim', [file], { start: 1, duration: 0 })
  assert.match(result.summary, /色差/)
  const media = await read()
  assert.ok(Math.abs(media.duration - 1.5) < .15)
  sound(media, 1)
})

test('不支持的音轨与多音轨视频明确停止，防止静默丢失声音', async () => {
  const bad = generate('不支持音轨.mp4', { badAudio: true })
  const multiple = generate('两条音轨.mp4', { tracks: 2 })
  await failure('convert', [bad], /避免丢失声音/)
  await failure('convert', [multiple], /多条音轨/)
  await failure('convert', [clip, multiple], /多条音轨/)
})

test('文件、格式、批量、时长和解析错误，以及设备无 WebCodecs', async () => {
  await failure('convert', [], /请选择/)
  await failure('convert', Array(4).fill(clip), /3 个文件/)
  await failure('convert', [{ name: '其他.txt', base64: 'YQ==' }], /不支持的文件格式/)
  await failure('convert', [{ name: '空白.mp4', base64: '' }], /空视频/)
  await failure('convert', [{ name: '无法识别.mp4', base64: 'YQ==' }], /无法读取容器|检查文件/)
  await failure('convert', [{ name: '过大.mp4', size: 32 * MiB + 1 }], /单个文件/)
  await failure('convert', [clip], /输出格式/, { format: 'gif' })
  await failure('convert', [clip], /WebCodecs/, {}, { missing: true })
  await failure('convert', [generate('超长.mp4', { audio: 0, seconds: 61, fps: 2, width: 64, height: 48 })], /60 秒/)
  await failure('convert', [generate('高帧率.mp4', { audio: 0, fps: 75, width: 64, height: 48 })], /60 帧/)
  await failure('resize', [generate('总像素.mp4', { seconds: 32, width: 64, height: 48, audio: 0 })], /10 亿/, { width: 1920, height: 1080 })
})

test('裁剪坐标、奇数宽高、失效时间或缩放模式拒绝执行', async () => {
  await failure('crop', [clip], /超出原始画面/, { origin: 'custom', width: 120, height: 80, x: 260 })
  await failure('crop', [clip], /偶数/, { width: 65, height: 32 })
  await failure('resize', [clip], /同时为 0/, { width: 0, height: 0 })
  await failure('resize', [clip], /短边最多/, { width: 1440, height: 1440 })
  await failure('resize', [clip], /至少 16/, { width: 20, height: 4 })
  await failure('resize', [clip], /同时指定宽高/, { fit: 'unknown' })
  await failure('trim', [clip], /至少需要/, { duration: .15 })
  await failure('trim', [clip], /开始时间/, { start: 3 })
})

test('开始、预检、编码过程中与回读阶段均可取消，关闭原生编解码器后同页重试', async () => {
  for (const controls of [{ before: true }, { abortAt: .05 }, { abortAt: .33 }, { abortAt: .94 }]) {
    const result = await run('convert', [dense], {}, controls)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  const result = await success('resize', [clip], { width: 0, height: 90, format: 'webm' })
  assert.equal(result.outputs[0].type, 'video/webm')
  const back = await read()
  assert.deepEqual([back.w, back.h], [160, 90])
  sound(back, 1)
})

test('HDR 标记与缺少音频编码时停止；无声原件仍能使用仅视频的编解码器', async () => {
  await failure('convert', [generate('高动态范围.mp4', { hdr: true })], /HDR/)
  await failure('convert', [clip], /音频编解码器/, {}, { noAudio: true })
  const result = await run('convert', [silent], {}, { noAudio: true })
  assert.ifError(result.error)
  assert.equal((await read()).channels, undefined)
})

test('竖屏方向标记先落实到画面，再裁切；输出可重新作为普通 MP4 输入', async () => {
  await success('convert', [rotate(clip, 90)])
  const portrait = await read()
  assert.deepEqual([portrait.w, portrait.h], [180, 320])
  near(portrait.pixels.top, [0, 0, 255])
  sound(portrait, 1)
  await success('crop', [{ saved: 0, name: '转码结果.mp4' }], { width: 90, height: 70, origin: 'custom', x: 10, y: 0 })
  const crop = await read()
  assert.deepEqual([crop.w, crop.h], [90, 70])
  near(crop.pixels.center, [0, 0, 255])
  sound(crop, 1)
})

test('模拟设备超时后释放资源，下一任务可继续运行', async () => {
  await failure('convert', [dense], /超过 3 分钟/, {}, { timeout: true })
  const next = await success('compress', [clip], { ratio: '75', maxSide: '0' })
  assert.match(next.summary, /减少|增加/)
  sound(await read(), 1)
})

test('首帧探测和合并回读时超时或取消，返回前已关闭真实编解码器并取消迟到的转换', async () => {
  for (const [action, inputs] of [['convert', [dense]], ['merge', [clip, clip]]]) {
    await failure(action, inputs, /超过 3 分钟/, {}, { interruptRead: 'timeout' })
    const aborted = await run(action, inputs, {}, { interruptRead: 'abort' })
    assert.equal(aborted.type, 'AbortError')
    assert.equal(aborted.outputs, undefined)
  }
})

test('QuickTime 和 Matroska 容器内的 H.264 + AAC 转成浏览器可播放的 MP4、WebM', async () => {
  const mov = generate('手机 片段.mov')
  const mkv = generate('本地 片段.mkv', { audio: 2 })
  for (const format of ['mp4', 'webm']) {
    await success('convert', [mov, mkv], { format })
    for (const [i, channels] of [1, 2].entries()) {
      const media = await read(i)
      assert.deepEqual([media.w, media.h], [320, 180])
      near(media.pixels.left, [255, 0, 0])
      near(media.pixels.right, [0, 0, 255])
      sound(media, channels)
    }
  }
})
