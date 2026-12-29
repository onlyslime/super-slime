/** Offline Edge regression with the actual RNNoise model and an original, locally synthesized phrase. */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const host = 'https://appassets.androidplatform.net/index.html'
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(p => join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(p => p && existsSync(p))
const contexts = [], requests = [], errors = []
const MiB = 1024 ** 2
let browser, page, markup, vendor, noisy, clean, reference

function speech() {
  // Windows' installed desktop SAPI voices synthesize a new phrase entirely in memory.
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$memory = [System.IO.MemoryStream]::new()
try {
  $voices = $speaker.GetInstalledVoices() | Where-Object { $_.Enabled }
  $chosen = $voices | Where-Object { $_.VoiceInfo.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
  if (!$chosen) { $chosen = $voices | Where-Object { $_.VoiceInfo.Culture.Name -eq 'en-US' } | Select-Object -First 1 }
  if (!$chosen) { throw 'A local Chinese or English desktop speech voice is required' }
  $speaker.SelectVoice($chosen.VoiceInfo.Name)
  $layout = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $speaker.SetOutputToAudioStream($memory, $layout)
  $phrase = if ($chosen.VoiceInfo.Culture.Name -eq 'zh-CN') { '今天下午三点，请带上蓝色文件夹，到一楼会议室参加讨论。' } else { 'Please bring the blue folder to the meeting room at three this afternoon.' }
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

function rms(samples) {
  let total = 0
  for (const x of samples) total += x * x
  return Math.sqrt(total / samples.length)
}

function measure(values) {
  const x = clean.subarray(52000, clean.length - 52000)
  const y = values.subarray(52000, clean.length - 52000)
  let error = 0, cross = 0
  for (let i = 0; i < x.length; i++) {
    error += (x[i] - y[i]) ** 2
    cross += x[i] * y[i]
  }
  const noise = rms(values.subarray(16000, 46000))
  return {
    floor: 20 * Math.log10(Math.max(noise, 1e-9)), voiceLevel: rms(y) / rms(x),
    correlation: cross / (x.length * rms(x) * rms(y)),
    snr: 10 * Math.log10(x.length * rms(x) ** 2 / error),
  }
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
    requests.push(route.request().url())
    return route.abort()
  })
  const current = await context.newPage()
  current.on('download', () => errors.push('意外下载'))
  current.on('pageerror', err => errors.push(err.message))
  await current.goto(host)
  await current.evaluate(code => {
    window.tool = window.superSlimeNoise.default[0]
    if (window.tool.id !== 'audio.denoise') throw new Error('插件 ID 不正确')
    window.asset = new Blob([code], { type: 'text/javascript' })
    window.live = new Set()
    window.urls = new Set()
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
      }
      postMessage(data, ...rest) {
        if (window.controls?.stall === data.type) return
        super.postMessage(data, ...rest)
        if (window.controls?.during && data.type === 'filter') setTimeout(() => window.controller.abort(), 2)
      }
      terminate() { window.live.delete(this); super.terminate() }
    }
    const timer = window.setTimeout
    window.setTimeout = (fn, ms, ...rest) => timer(fn, window.controls?.stall && ms >= 30000 ? 120 : ms, ...rest)
  }, vendor)
  return current
}

before(async () => {
  assert.ok(edge, '请安装 Edge 或指定 SUPER_SLIME_TEST_EDGE')
  const built = await build({
    entryPoints: ['mobile/plugins/denoise.ts'], bundle: true, minify: true, write: false, charset: 'utf8',
    platform: 'browser', target: 'chrome120', format: 'iife', globalName: 'superSlimeNoise', metafile: true,
  })
  assert.ok(Object.keys(built.metafile.inputs).every(name => !name.includes('node_modules/')))
  const bundle = built.outputFiles[0].text
  const hash = createHash('sha256').update(bundle).digest('base64')
  const csp = "default-src 'none'; script-src 'sha256-" + hash +
    "' blob: 'wasm-unsafe-eval'; worker-src blob:; media-src blob: data:; connect-src 'none'"
  markup = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp +
    '"><title>本地降噪</title><script>' + bundle + '</script>'
  vendor = await readFile('node_modules/@jitsi/rnnoise-wasm/dist/rnnoise-sync.js', 'utf8')
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  page = await environment()
  const voice = speech()
  assert.ok(voice.length > 48000 && rms(voice) > .001, '测试语音为空')
  clean = new Float32Array(voice.length + 104000)
  const scale = .09 / rms(voice)
  for (let i = 0; i < voice.length; i++) clean[52000 + i] = voice[i] * scale
  let seed = 442
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 }
  const noisyTrack = clean.map(x => x + (random() - .5) * .09)
  reference = measure(noisyTrack)
  noisy = wave('中文 讨论录音.wav', noisyTrack)
  console.log('mobile-denoise', browser.version(), 'bytes', Buffer.byteLength(bundle), 'gzip', gzipSync(bundle).length)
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

async function run(inputs, options = {}, controls = {}, target = page) {
  return target.evaluate(async ({ inputs, options, controls }) => {
    const files = inputs.map(item => new File([
      item.size ? new Uint8Array(item.size) : Uint8Array.from(atob(item.base64), c => c.charCodeAt(0)),
    ], item.name))
    const digest = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const originals = await Promise.all(files.map(digest))
    const controller = window.controller = new AbortController(), steps = []
    window.controls = controls
    window.created = 0
    let calls = 0
    if (controls.before) controller.abort()
    window.__slimeNoiseAsset = controls.missing ? undefined : async () => {
      calls++
      if (controls.empty) return new Blob([])
      if (controls.corrupt) {
        const bytes = new Uint8Array(await window.asset.arrayBuffer())
        bytes[bytes.length - 2] ^= 1
        return new Blob([bytes])
      }
      return window.asset
    }
    try {
      const result = await window.tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (steps.at(-1) ?? 0) || v > 1) throw new Error('进度异常')
          steps.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (steps[0] !== 0 || steps.at(-1) !== 1) throw new Error('进度未完成')
      const outputs = []
      for (const out of result.outputs) {
        const bytes = await out.blob.arrayBuffer(), d = new DataView(bytes)
        if (d.getUint32(0) !== 0x52494646 || d.getUint32(8) !== 0x57415645 ||
            d.getUint32(4, true) !== bytes.byteLength - 8 || d.getUint32(40, true) !== bytes.byteLength - 44 ||
            d.getUint16(20, true) !== 1 || d.getUint16(22, true) !== 1 || d.getUint32(24, true) !== 48000 ||
            d.getUint16(34, true) !== 16) throw new Error('无效 WAV 头部')
        const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes)
        const samples = audio.getChannelData(0)
        if (audio.numberOfChannels !== 1 || !samples.every(Number.isFinite)) throw new Error('无效波形')
        if (controls.summaryOnly) {
          let total = 0
          for (const sample of samples) total += sample * sample
          outputs.push({ length: samples.length, rms: Math.sqrt(total / samples.length) })
          continue
        }
        const view = new Uint8Array(samples.buffer)
        let encoded = ''
        for (let i=0; i<view.length; i+=16384) encoded += String.fromCharCode(...view.subarray(i, i + 16384))
        outputs.push({ name: out.name, type: out.blob.type, values: btoa(encoded) })
      }
      return { outputs, summary: result.summary, table: result.table, calls, created: window.created }
    } catch (error) {
      return { error: error.message, type: error.name, calls, created: window.created }
    } finally {
      for (const [i, file] of files.entries()) if (await digest(file) !== originals[i]) throw new Error('原件被修改')
      if (window.live.size || window.urls.size) throw new Error('未释放工作线程或 Blob 地址')
    }
  }, { inputs, options, controls })
}

async function success(inputs, options) {
  const result = await run(inputs, options)
  assert.ifError(result.error)
  assert.equal(result.calls, 1)
  assert.equal(result.created, 1)
  assert.equal(result.outputs.length, inputs.length)
  assert.equal(result.table.rows.length, inputs.length)
  for (const out of result.outputs) {
    assert.equal(out.type, 'audio/wav')
    const data = Buffer.from(out.values, 'base64')
    out.samples = new Float32Array(data.buffer, data.byteOffset, data.length / 4)
  }
  return result
}
async function failure(inputs, expected, options, controls, target) {
  const result = await run(inputs, options, controls, target)
  assert.match(result.error ?? '', expected)
  assert.equal(result.outputs, undefined)
  return result
}

test('原创离线语音混入白噪声，比较降噪前后底噪、语音相关性、信噪比与采样长度', async () => {
  const result = await success([noisy], { strength: '100' })
  const out = result.outputs[0]
  assert.equal(out.name, '中文 讨论录音_人声降噪.wav')
  assert.equal(out.samples.length, clean.length)
  const processed = measure(out.samples)
  console.log('speech', { reference, processed, noiseReduction: reference.floor - processed.floor })
  assert.ok(reference.floor - processed.floor > 12)
  assert.ok(processed.correlation > .85)
  assert.ok(processed.snr > reference.snr + 1)
  assert.ok(processed.voiceLevel > .65 && processed.voiceLevel < 1.2)
})

test('轻度与均衡档保留更多原声，原始延迟已补偿', async () => {
  const mild = measure((await success([noisy], { strength: '50' })).outputs[0].samples)
  const medium = measure((await success([noisy])).outputs[0].samples)
  assert.ok(mild.floor < reference.floor - 3 && medium.floor < mild.floor - 3)
  assert.ok(mild.correlation > .85 && medium.correlation > .85)
})

test('同名批量、双声道 16 kHz 转为单声道 48 kHz，静音不产生残留声', async () => {
  const tiny = wave('静音 片段.WAV', new Float32Array(16025), 16000, 2)
  const result = await success([tiny, tiny])
  assert.deepEqual(result.outputs.map(o => o.name), ['静音 片段_人声降噪.wav', '静音 片段_人声降噪 (2).wav'])
  for (const out of result.outputs) {
    assert.equal(out.samples.length, 16025 * 3)
    assert.ok(rms(out.samples) < 1e-5)
  }
})

test('压缩录音通过浏览器本机解码，批内状态重置，清晰语音可读回', async () => {
  const wav = wave('原件.wav', clean)
  const mp3 = execFileSync(process.env.SUPER_SLIME_TEST_FFMPEG || 'ffmpeg',
    ['-v', 'error', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1'],
    { windowsHide: true, input: Buffer.from(wav.base64, 'base64') })
  const silent = wave('静音.wav', new Float32Array(50000))
  const result = await success([{ name: '英文 audio.mp3', base64: mp3.toString('base64') }, silent])
  assert.ok(rms(result.outputs[0].samples) > .02)
  assert.ok(rms(result.outputs[1].samples) < 1e-5)
})

// FFmpeg cannot finalize FLAC/WebM duration metadata in a non-seekable pipe.
// Remux those two generated fixtures into seekable, in-memory files for the
// same preflight used with recordings from a phone. No library is added to the app.
async function finalizeRecording(raw, format) {
  const m = await import('mediabunny')
  const input = new m.Input({ formats: [m.WEBM, m.FLAC], source: new m.BufferSource(raw) })
  try {
    const target = new m.BufferTarget()
    const output = new m.Output({ target, format: format === 'flac' ? new m.FlacOutputFormat() : new m.WebMOutputFormat() })
    const conversion = await m.Conversion.init({ input, output, copy: { mode: 'forced' } })
    assert.ok(conversion.isValid)
    await conversion.execute()
    return Buffer.from(target.buffer)
  } finally { input.dispose() }
}

test('本机解码其余候选格式并回读人声 WAV', async () => {
  const wav = wave('原声.wav', clean.subarray(52000, 52000 + 3 * 48000))
  const failures = []
  for (const [extension, codec, format] of [
    ['m4a', 'aac', 'mp4'], ['aac', 'aac', 'adts'], ['ogg', 'libvorbis', 'ogg'], ['opus', 'libopus', 'ogg'],
    ['flac', 'flac', 'flac'], ['weba', 'libopus', 'webm'],
  ]) {
    const args = ['-v', 'error', '-i', 'pipe:0', '-c:a', codec]
    if (format === 'mp4') args.push('-movflags', 'frag_keyframe+empty_moov')
    const original = execFileSync(process.env.SUPER_SLIME_TEST_FFMPEG || 'ffmpeg',
      [...args, '-f', format, 'pipe:1'], { windowsHide: true, input: Buffer.from(wav.base64, 'base64') })
    const audio = format === 'flac' || format === 'webm' ? await finalizeRecording(original, format) : original
    const result = await run([{ name: '本地录音.' + extension, base64: audio.toString('base64') }], {}, { summaryOnly: true })
    if (result.error || !result.outputs?.[0] || result.outputs[0].rms < .02) failures.push([extension, result.error ?? '读回声音太弱'])
  }
  assert.deepEqual(failures, [])
})

test('缺失、长度错误及 SHA-256 不符的组件不可执行，不选文件不加载模型', async () => {
  assert.equal((await failure([], /请选择/)).calls, 0)
  for (const key of ['missing', 'empty', 'corrupt']) {
    const result = await failure([noisy], /组件|校验/, {}, { [key]: true })
    assert.equal(result.created, 0)
  }
})

test('禁用 WebAssembly 的 CSP 和无法创建 Worker 时均有明确提示', async () => {
  const restricted = await environment(false)
  await failure([noisy], /WebAssembly|Worker/, {}, {}, restricted)
  await failure([noisy], /Worker/, {}, { refuse: true })
})

test('异常输入、声道、时长、文件数和体积均有上限，失败批次无输出', async () => {
  const corrupt = { name: '无效.wav', base64: 'eA==' }
  await failure([noisy, corrupt], /媒体|音频/)
  await failure([{ ...corrupt, name: '无效.bin' }], /不支持/)
  await failure([{ ...corrupt, size: 16 * MiB + 1 }], /单个文件/)
  await failure(Array(4).fill(corrupt), /1 至 3/)
  await failure([noisy], /降噪强度/, { strength: '23' })
  await failure([wave('多声道.wav', new Float32Array(16000), 16000, 3)], /声道/)
  await failure([wave('超时.wav', new Float32Array(8000 * 61), 8000)], /60 秒/)
  const long = wave('片段.wav', new Float32Array(8000 * 41), 8000)
  assert.equal((await failure([long, long, long], /120 秒/)).created, 0)
})

test('60 秒输入上限实测，完整写入每个 48 kHz 采样点', async () => {
  const speech = Float32Array.from({ length: 8000 * 60 }, (_, i) => clean[(i * 6) % clean.length])
  const full = await run([wave('完整 一分钟.wav', speech, 8000)], {}, { summaryOnly: true })
  assert.ifError(full.error)
  assert.equal(full.outputs[0].length, 60 * 48000)
  assert.ok(full.outputs[0].rms > .02)
})

test('预检、线程处理中与结束阶段可以取消，模拟超时后同页可重试', async () => {
  for (const controls of [{ before: true }, { abortAt: .1 }, { during: true }, { abortAt: .39 }, { abortAt: .85 }]) {
    const result = await run([noisy], {}, controls)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  for (const stall of ['init', 'filter']) await failure([noisy], /超时/, {}, { stall })
  await success([wave('重试.wav', new Float32Array(24000))])
})
