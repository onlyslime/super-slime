/** Offline transcription of two original Windows SAPI phrases in a real Edge mobile viewport. */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const host = 'https://appassets.androidplatform.net/'
const modules = process.env.SUPER_SLIME_TEST_FILM_ESM === '1'
const ffmpeg = process.env.SUPER_SLIME_TEST_FFMPEG || 'ffmpeg'
const ffprobe = process.env.SUPER_SLIME_TEST_FFPROBE || 'ffprobe'
const filenames = {
  'whisper-js': 'whisper-node.js',
  'whisper-wasm': 'whisper-node.wasm',
  'whisper-model': 'ggml-tiny-q5_1.bin',
}
const paths = Object.values(filenames).map(name => {
  if (process.env.SUPER_SLIME_MOBILE_ASSETS) return resolve(process.env.SUPER_SLIME_MOBILE_ASSETS, name)
  const common = resolve('.cache/mobile-assets', name)
  if (existsSync(common)) return common
  return resolve('.cache/v10-research', name.endsWith('.bin') ? '' : 'fugood', name)
})
const assets = new Map()
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(p => join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(p => p && existsSync(p))
const contexts = [], requests = [], errors = []
const MiB = 1024 ** 2
let browser, page, markup, chinese, english, clip, silent, webm

function speech(culture) {
  // Windows' installed desktop SAPI voices synthesize a new phrase entirely in memory.
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$memory = [System.IO.MemoryStream]::new()
try {
  $voices = $speaker.GetInstalledVoices() | Where-Object { $_.Enabled }
  $chosen = $voices | Where-Object { $_.VoiceInfo.Culture.Name -eq '${culture}' } | Select-Object -First 1
  if (!$chosen) { throw 'Missing local voice pack for ${culture}' }
  $speaker.SelectVoice($chosen.VoiceInfo.Name)
  $layout = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $speaker.SetOutputToAudioStream($memory, $layout)
  $phrase = if ($chosen.VoiceInfo.Culture.Name -eq 'zh-CN') { '大家好，今天天气很好。欢迎来到北京。这是一个语音识别测试。' } else { 'Hello everyone! Today is a beautiful day. This is a test of the local speech recognition system.' }
  $speaker.Speak($phrase)
  $speaker.SetOutputToNull()
  $bytes = $memory.ToArray()
  [Console]::OpenStandardOutput().Write($bytes,0,$bytes.Length)
} finally {
  $speaker.Dispose()
  $memory.Dispose()
}`
  const bytes = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { windowsHide: true, maxBuffer: 3 * 1024 ** 2, stdio: ['ignore', 'pipe', 'pipe'] })
  const values = new Float32Array(bytes.length / 2)
  for (let i = 0; i < values.length; i++) values[i] = bytes.readInt16LE(i * 2) / 32768
  return values
}

function wave(name, track, sampleRate = 48000, channels = 1) {
  const bytes = Buffer.alloc(44 + track.length * channels * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(channels, 22)
  bytes.writeUInt32LE(sampleRate, 24)
  bytes.writeUInt32LE(sampleRate * channels * 2, 28)
  bytes.writeUInt16LE(channels * 2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  for (let i = 0; i < track.length; i++) {
    const n = Math.round(Math.min(1, Math.max(-1, track[i])) * 32767)
    for (let c = 0; c < channels; c++) bytes.writeInt16LE(n, 44 + (i * channels + c) * 2)
  }
  return { name, base64: bytes.toString('base64') }
}

async function video(audio, ext = 'mp4', extra = 0) {
  const data = audio ? Buffer.from(audio.base64, 'base64') : undefined
  const duration = (data ? (data.length - 44) / data.readUInt32LE(28) : 2) + extra
  const args = ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=orange:s=160x96:r=20:d=' + duration.toFixed(4)]
  if (audio) args.push('-f', 'wav', '-i', 'pipe:0', '-map', '0:v', '-map', '1:a', '-c:a', ext === 'mp4' ? 'aac' : 'libopus')
  if (ext === 'mp4') args.push('-c:v', 'libx264', '-bf', '0', '-preset', 'ultrafast', '-movflags', 'frag_keyframe+empty_moov+default_base_moof')
  else args.push('-c:v', 'libvpx', '-deadline', 'realtime')
  const raw = execFileSync(ffmpeg, [...args, '-f', ext, 'pipe:1'], { input: data, windowsHide: true })
  // The CLI writes a nonseekable stream. Only the test uses Mediabunny to
  // remux it with a finite declared duration, entirely in memory.
  const m = await import('mediabunny')
  const input = new m.Input({ formats: [m.MP4, m.WEBM], source: new m.BufferSource(raw) })
  try {
    const format = ext === 'mp4' ? new m.Mp4OutputFormat({ fastStart: 'in-memory' }) : new m.WebMOutputFormat()
    const target = new m.BufferTarget()
    const output = new m.Output({ target, format })
    const videoTrack = await input.getPrimaryVideoTrack()
    const audioTrack = await input.getPrimaryAudioTrack()
    assert.ok(videoTrack)
    assert.equal(Boolean(audio), Boolean(audioTrack))
    const picture = new m.EncodedVideoPacketSource(await videoTrack.getCodec())
    const sound = audioTrack && new m.EncodedAudioPacketSource(await audioTrack.getCodec())
    output.addVideoTrack(picture)
    if (sound) output.addAudioTrack(sound)
    const start = Math.min(await videoTrack.getFirstTimestamp(), audioTrack ? await audioTrack.getFirstTimestamp() : 0)
    async function copy(track, destination) {
      const decoderConfig = await track.getDecoderConfig()
      for await (const packet of new m.EncodedPacketSink(track).packets()) {
        await destination.add(packet.clone({ timestamp: packet.timestamp - start }), { decoderConfig })
      }
      destination.close()
    }
    await output.start()
    await Promise.all([copy(videoTrack, picture), sound && copy(audioTrack, sound)])
    await output.finalize()
    return { name: '演讲 示例.' + ext, base64: Buffer.from(target.buffer).toString('base64') }
  } finally { input.dispose() }
}

async function environment(allowWasm = true) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-CN', deviceScaleFactor: 2, isMobile: true,
    offline: true, hasTouch: true, permissions: [], serviceWorkers: 'block',
  })
  contexts.push(context)
  await context.route(/^https?:/, async route => {
    if (route.request().url() === host) return route.fulfill({
      contentType: 'text/html;charset=utf-8', body: allowWasm ? markup : markup.replace(" 'wasm-unsafe-eval'", ''),
    })
    const asset = assets.get(route.request().url())
    if (asset) return route.fulfill({ contentType: 'text/javascript;charset=utf-8', body: Buffer.from(asset) })
    requests.push(route.request().url())
    return route.abort()
  })
  const current = await context.newPage()
  current.on('download', () => errors.push('意外下载'))
  current.on('pageerror', err => errors.push(err.message))
  await current.goto(host)
  await current.locator('input').setInputFiles(paths)
  await current.evaluate(async ({ modules, filenames }) => {
    const plugins = modules ? (await import('./speech.js')).default : window.superSlimeSpeech.default
    window.tools = new Map(plugins.map(plugin => [plugin.id, plugin]))
    if (window.tools.size !== 2 || !window.tools.has('audio.transcribe') || !window.tools.has('video.transcribe')) throw new Error('注册失败')
    const files = [...document.querySelector('input').files]
    window.assets = Object.fromEntries(Object.entries(filenames).map(([key, filename]) => [key, files.find(f => f.name === filename)]))
    window.live = new Set()
    window.urls = new Set()
    window.timers = new Set()
    const set = window.setInterval.bind(window), clear = window.clearInterval.bind(window)
    window.setInterval = (...args) => { const token = set(...args); window.timers.add(token); return token }
    window.clearInterval = token => { window.timers.delete(token); clear(token) }
    window.violations = []
    window.addEventListener('securitypolicyviolation', event => window.violations.push(event.blockedURI))
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => { const url = create(blob); window.urls.add(url); return url }
    URL.revokeObjectURL = url => { window.urls.delete(url); revoke(url) }
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(...args) {
        if (window.controls?.refuse) throw new Error('Worker 不可用')
        super(...args)
        window.live.add(this)
        window.created++
        this.addEventListener('message', ({ data }) => {
          if (window.controls?.during && data.type === 'speech') setTimeout(() => window.controller.abort(), 20)
        })
      }
      postMessage(data, ...rest) {
        if (window.controls?.stall) return
        super.postMessage(data, ...rest)
      }
      terminate() { window.live.delete(this); super.terminate() }
    }
    const timer = window.setTimeout
    window.setTimeout = (fn, ms, ...rest) => timer(fn, window.controls?.stall && ms >= 30000 ? 120 : ms, ...rest)
  }, { modules, filenames })
  return current
}

before(async () => {
  assert.ok(edge, '请安装 Edge 或指定 SUPER_SLIME_TEST_EDGE')
  assert.ok(paths.every(path => existsSync(path)), '请先准备 .cache/mobile-assets 里的三份 Whisper 资产')
  const outdir = resolve('.cache/mobile-assets/in-memory')
  const built = await build({
    entryPoints: ['mobile/plugins/speech.ts'], bundle: true, minify: true, write: false, charset: 'utf8',
    platform: 'browser', target: 'chrome120', metafile: true, outdir,
    ...(modules ? { format: 'esm', splitting: true } : { format: 'iife', globalName: 'superSlimeSpeech' }),
  })
  assert.ok(Object.keys(built.metafile.inputs).every(name => !name.includes('node_modules/')))
  for (const item of built.outputFiles) assets.set(host + relative(outdir, item.path).replaceAll('\\', '/'), item.contents)
  const code = built.outputFiles[0].text
  const hash = createHash('sha256').update(code).digest('base64')
  const csp = "default-src 'none'; script-src " + (modules ? "'self'" : "'sha256-" + hash + "'") +
    " blob: 'wasm-unsafe-eval'; worker-src blob:; media-src blob: data:; connect-src 'none'"
  markup = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp +
    '"><title>语音转写</title><input type=file multiple>' + (modules ? '' : '<script>' + code + '</script>')
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  page = await environment()
  chinese = wave('普通话 示例.wav', speech('zh-CN'), 48000, 2)
  english = wave('英文 Office 会议.wav', speech('en-US'))
  clip = await video(english)
  webm = await video(chinese, 'webm')
  silent = await video(null)
  console.log('mobile-speech', browser.version(), modules ? 'esm' : 'iife',
    'bytes', [...assets.values()].reduce((n, b) => n + b.length, 0), 'gzip', [...assets.values()].reduce((n, b) => n + gzipSync(b).length, 0))
})

after(async () => {
  try {
    if (page) assert.deepEqual(await page.evaluate(() => window.violations), [])
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  } finally {
    for (const context of contexts) await context.close()
    await browser?.close()
  }
})

async function run(kind, inputs, options = {}, controls = {}, target = page) {
  return target.evaluate(async ({ kind, inputs, options, controls }) => {
    const files = inputs.map(item => new File([
      item.size ? new Uint8Array(item.size) : Uint8Array.from(atob(item.base64), c => c.charCodeAt(0)),
    ], item.name))
    const digest = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const originals = await Promise.all(files.map(digest))
    const controller = window.controller = new AbortController(), steps = []
    window.controls = controls
    window.created = 0
    const calls = []
    if (controls.before) controller.abort()
    const get = key => {
      calls.push(key)
      const part = window.assets[key]
      if (!part) throw new Error('额外组件')
      if (controls.empty === key) return new Blob([])
      if (controls.corrupt === key) return new Blob([new Uint8Array([251]), part.slice(1)])
      return part
    }
    window.__slimeSpeechAsset = controls.missing ? undefined : controls.async ? async key => get(key) : get
    const tool = window.tools.get(kind + '.transcribe')
    try {
      const result = await tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (steps.at(-1) ?? 0) || v > 1) throw new Error('进度异常')
          steps.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (steps[0] !== 0 || steps.at(-1) !== 1) throw new Error('进度未完成')
      const outputs = await Promise.all(result.outputs.map(async ({ name, blob }) => ({
        name, type: blob.type, text: await blob.text(), size: blob.size,
      })))
      return { ...result, outputs, calls, steps, created: window.created }
    } catch (error) {
      return { error: error.message, type: error.name, calls, created: window.created }
    } finally {
      for (const [i, file] of files.entries()) if (await digest(file) !== originals[i]) throw new Error('原件被修改')
      if (window.live.size || window.urls.size || window.timers.size) throw new Error('未释放工作线程、计时器或 Blob 地址')
    }
  }, { kind, inputs, options, controls })
}


async function verify(kind, input, options, format) {
  const result = await run(kind, [input], options, { async: kind === 'video' })
  assert.ifError(result.error)
  assert.equal(result.created, 1)
  assert.deepEqual(result.calls, Object.keys(filenames))
  assert.equal(result.outputs.length, 1)
  const out = result.outputs[0]
  assert.equal(out.name, input.name.replace(/\.\w+$/, '_转写.' + format))
  assert.equal(out.size, Buffer.byteLength(out.text))
  assert.equal(out.type, { txt: 'text/plain', srt: 'application/x-subrip', vtt: 'text/vtt' }[format] + ';charset=utf-8')
  assert.ok(result.table.rows.length >= 1)
  assert.ok(result.steps.length >= 10)
  assert.match(result.summary, /核对/)
  const clock = text => Date.parse('2000-01-01T' + text + 'Z') - Date.UTC(2000, 0, 1)
  const times = result.table.rows.map(([a, b]) => [clock(a), clock(b)])
  let end = 0
  for (const [a, b] of times) {
    assert.ok(a >= end && b > a && b <= 30000)
    end = b
  }
  if (format === 'txt') assert.equal(out.text, result.text + '\n')
  else {
    const raw = execFileSync(ffprobe, ['-v', 'error', '-f', format === 'vtt' ? 'webvtt' : 'srt',
      '-show_packets', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', 'pipe:0'],
    { input: out.text, windowsHide: true })
    assert.deepEqual(JSON.parse(raw).packets.map(packet => [
      Math.round(packet.pts_time * 1000), Math.round((Number(packet.pts_time) + Number(packet.duration_time)) * 1000),
    ]), times)
  }
  console.log('synthetic', kind, format, times, result.text.slice(0, 160))
  return result
}
test('普通话双声道 WAV，自动重采样，中文 TXT 转写', async () => {
  const result = await verify('audio', chinese, { language: 'zh' }, 'txt')
  assert.match(result.text, /今天天[气氣]/)
  assert.match(result.text, /北京/)
})
test('英语单声道 WAV，WebVTT 语音字幕，FFprobe 回读时间轴', async () => {
  const result = await verify('audio', english, { language: 'en', format: 'vtt' }, 'vtt')
  assert.match(result.text, /beautiful day/i)
  assert.match(result.text, /speech recognition/i)
})
test('短视频 MP4 AAC 自动检测英语，SRT 字幕回读', async () => {
  const result = await verify('video', clip, {}, 'srt')
  assert.match(result.text, /beautiful day/i)
  assert.match(result.text, /speech recognition/i)
})
test('WebM Opus 中文语音识别，VTT 字幕可回读', async () => {
  const result = await verify('video', webm, { language: 'zh', format: 'vtt' }, 'vtt')
  assert.match(result.text, /今天天[气氣]/)
  assert.match(result.text, /北京/)
})

async function failed(kind, inputs, expect, options, controls) {
  const result = await run(kind, inputs, options, controls)
  assert.match(result.error ?? '', expect)
  assert.equal(result.outputs, undefined)
  return result
}
test('输入、参数、时长、体积和单任务边界在组件读取前检查', async () => {
  const input = (name, body = '') => ({ name, base64: Buffer.from(body).toString('base64') })
  const samples = n => wave('片段.wav', new Float32Array(16000 * n), 16000)
  for (const [files, message, options] of [
    [[], /1 个文件/], [[english, chinese], /1 个文件/],
    [[english], /讲话语言/, { language: 'invalid' }], [[english], /导出格式/, { format: 'html' }],
    [[input('其他.mp4')], /不支持/], [[input('空白.mp3')], /非空/],
    [[input('损坏.wav', 'not audio')], /无法读取|解码/],
    [[{ name: '太大.wav', size: 16 * MiB + 1 }], /16 MB/],
    [[samples(.5)], /至少 1 秒/], [[samples(31)], /30 秒/], [[samples(30)], /静音/],
    [[wave('多声道.wav', new Float32Array(32000), 16000, 4)], /单声道/],
  ]) {
    const result = await failed('audio', files, message, options)
    assert.deepEqual(result.calls, [])
    assert.equal(result.created, 0)
  }
})
test('无音轨和音画长度明显不符的视频不进入识别', async () => {
  const result = await failed('video', [silent], /音轨/)
  assert.deepEqual(result.calls, [])
  const mismatch = await video(english, 'mp4', 2)
  const second = await failed('video', [mismatch], /长度相差/)
  assert.deepEqual(second.calls, [])
})
test('组件缺失、非预期长度、同长度损坏校验失败时不运行任何代码', async () => {
  const missing = await failed('audio', [english], /组件未就绪/, {}, { missing: true })
  assert.equal(missing.created, 0)
  for (const key of Object.keys(filenames)) {
    for (const controls of [{ empty: key }, { corrupt: key }]) {
      const result = await failed('audio', [english], /校验失败/, {}, controls)
      assert.equal(result.created, 0)
      assert.equal(result.calls.at(-1), key)
    }
  }
})
test('启动失败、WebAssembly 不可用和识别超时，释放 Worker 与所有 Blob 地址', async () => {
  await failed('audio', [english], /无法启动/, {}, { refuse: true })
  await failed('video', [clip], /超时/, {}, { stall: true })
  const restrictive = await environment(false)
  const failedStart = await run('audio', [english], {}, {}, restrictive)
  assert.match(failedStart.error ?? '', /无法启动/)
  assert.equal(failedStart.created, 1)
})
test('启动前、读媒体、模型校验、模型初始化和识别运行中均可取消', async () => {
  for (const controls of [{ before: true }, { abortAt: .06 }, { abortAt: .2 }, { abortAt: .3 }, { during: true }]) {
    const result = await run('audio', [english], {}, controls)
    assert.equal(result.type, 'AbortError', JSON.stringify(result).slice(0, 240))
    assert.equal(result.outputs, undefined)
    if (controls.during) assert.equal(result.created, 1)
  }
})
test('语音与视频转写共用单任务限制，取消后释放占用', async () => {
  const sample = { name: english.name, base64: english.base64 }
  const status = await page.evaluate(async sample => {
    const file = new File([Uint8Array.from(atob(sample.base64), c => c.charCodeAt(0))], sample.name)
    const controller = new AbortController()
    const ctx = { files: [file], text: '', options: {}, signal: controller.signal, progress() {} }
    const tool = window.tools.get('audio.transcribe')
    const first = tool.run(ctx).catch(e => e.name)
    const other = window.tools.get('video.transcribe')
    const duplicate = await other.run({ ...ctx, files: [new File([file], '另一个片段.mp4')] }).catch(e => e.message)
    controller.abort()
    return { duplicate, cancelled: await first, live: window.live.size, urls: window.urls.size }
  }, sample)
  assert.equal(status.cancelled, 'AbortError')
  assert.match(status.duplicate, /已有转写任务/)
  assert.equal(status.live, 0)
  assert.equal(status.urls, 0)
  const result = await failed('audio', [english], /组件未就绪/, {}, { missing: true })
  assert.equal(result.created, 0)
})
