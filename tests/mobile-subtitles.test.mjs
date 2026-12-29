/** Offline browser muxing with independent FFmpeg validation of subtitle text and times. */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const ffmpeg = process.env.SUPER_SLIME_TEST_FFMPEG || 'ffmpeg'
const ffprobe = process.env.SUPER_SLIME_TEST_FFPROBE || 'ffprobe'
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(p => join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(p => p && existsSync(p))
const moduleMode = process.env.SUPER_SLIME_TEST_FILM_ESM === '1'
const origin = 'https://appassets.androidplatform.net/'
const errors = [], requests = []
let browser, context, page, first, silent

function clip(name, codec, tracks = 1, seconds = 3, dense = false) {
  const filter = dense ? 'testsrc2=s=640x360:r=24:d=' : 'color=c=blue:s=240x136:r=12:d='
  const args = ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', filter + seconds]
  if (tracks) {
    args.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=' + seconds, '-map', '0:v')
    for (let i = 0; i < tracks; i++) args.push('-map', '1:a')
    args.push('-ac', '2', '-c:a', 'libopus')
  }
  if (dense) args.push('-b:v', '1300k')
  args.push('-c:v', codec, '-deadline', 'realtime', '-cpu-used', '8', '-f', 'webm', 'pipe:1')
  return { name, base64: execFileSync(ffmpeg, args, { windowsHide: true }).toString('base64') }
}
const textFile = (text, name = '中文 示例.vtt') => ({ name, base64: Buffer.from(text).toString('base64') })
const body = '00:00:00.100 --> 00:00:01.000\n中文 Test 123\n第二行\n\n00:00:01.200 --> 00:00:02.500\n下一条字幕'
const vtt = textFile('WEBVTT\n\n' + body + '\n')
const srt = textFile('\uFEFF1\r\n00:00:00,100 --> 00:00:01,000\r\n中文 Test 123\r\n第二行\r\n\r\n2\r\n00:00:01,200 --> 00:00:02,500\r\n下一条字幕', '示例 记录.SRT')

before(async () => {
  assert.ok(edge, '请安装 Edge 或指定 SUPER_SLIME_TEST_EDGE')
  first = clip('蓝色 片段.webm', 'libvpx')
  silent = clip('无声 片段.WEBM', 'libvpx-vp9', 0)
  const outdir = resolve('.cache/mobile-subtitles/in-memory')
  const official = await readFile('node_modules/mediabunny/dist/bundles/mediabunny.min.mjs')
  const bundle = await build({
    entryPoints: ['mobile/plugins/subtitles.ts'], bundle: true, minify: true, write: false, platform: 'browser', outdir,
    charset: 'utf8', target: 'chrome120', metafile: true,
    ...(moduleMode ? { format: 'esm', splitting: true } : { format: 'iife', globalName: 'superSlimeSubtitles' }),
    plugins: [{
      name: 'local-film',
      setup(builder) {
        builder.onResolve({ filter: /^mediabunny$/ }, args => {
          assert.equal(args.kind, 'dynamic-import')
          return { path: 'mediabunny', namespace: 'film' }
        })
        builder.onLoad({ filter: /.*/, namespace: 'film' }, () => ({
          contents: 'module.exports=globalThis.__slimeVendor("mediabunny")', loader: 'js',
        }))
      },
    }],
  })
  assert.ok(Object.keys(bundle.metafile.inputs).every(name => !name.includes('node_modules/mediabunny/')))
  const assets = new Map(bundle.outputFiles.map(x => [origin + relative(outdir, x.path).replaceAll('\\', '/'), x.contents]))
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    viewport: { width: 390, height: 844 }, locale: 'zh-CN', hasTouch: true, isMobile: true,
    deviceScaleFactor: 2, offline: true, serviceWorkers: 'block', permissions: [],
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html;charset=utf-8', body: '<meta charset="utf-8"><title>字幕测试</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self' blob:; worker-src blob:; media-src blob: data:; connect-src 'none'" },
    })
    if (!assets.has(url)) { requests.push(url); return route.abort() }
    return route.fulfill({ contentType: 'text/javascript;charset=utf-8', body: Buffer.from(assets.get(url)) })
  })
  page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.on('download', () => errors.push('意外下载'))
  await page.goto(origin)
  if (!moduleMode) await page.addScriptTag({ url: origin + 'subtitles.js' })
  await page.evaluate(async ({ code, moduleMode }) => {
    const list = moduleMode ? (await import('./subtitles.js')).default : window.superSlimeSubtitles.default
    window.tool = list[0]
    if (window.tool.id !== 'video.subtitle-add') throw new Error('工具注册失败')
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    try {
      const m = await import(url)
      window.__slimeVendor = name => {
        if (name !== 'mediabunny') throw new Error('错误组件')
        return m
      }
    } finally { URL.revokeObjectURL(url) }
    window.handles = []
    window.violations = []
    window.addEventListener('securitypolicyviolation', e => window.violations.push(e.blockedURI))
    for (const name of ['VideoDecoder', 'VideoEncoder', 'AudioDecoder', 'AudioEncoder']) {
      window[name] = new Proxy(window[name], {
        construct(target, args) {
          const item = Reflect.construct(target, args)
          window.handles.push(item)
          return item
        },
      })
    }
  }, { code: official.toString(), moduleMode })
  console.log('mobile-subtitles', browser.version(), moduleMode ? 'esm' : 'iife', 'bytes',
    [...assets.values()].reduce((n, b) => n + b.length, 0), 'gzip', [...assets.values()].reduce((n, b) => n + gzipSync(b).length, 0))
})

after(async () => {
  try {
    if (page) assert.deepEqual(await page.evaluate(() => window.violations), [])
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  } finally {
    await context?.close()
    await browser?.close()
  }
})

async function run(inputs, options = {}, controls = {}) {
  return page.evaluate(async ({ inputs, options, controls }) => {
    const files = inputs.map(f => new File([f.size ? new Uint8Array(f.size) : Uint8Array.from(atob(f.base64), c => c.charCodeAt(0))], f.name))
    const digest = async file => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].join(',')
    const hashes = await Promise.all(files.map(digest))
    const controller = new AbortController(), steps = []
    if (controls.before) controller.abort()
    const timer = window.setTimeout
    if (controls.timeout) window.setTimeout = (fn, ms, ...args) => timer(fn, ms >= 30000 ? 1 : ms, ...args)
    try {
      const result = await window.tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (steps.at(-1) ?? 0) || v > 1) throw new Error('进度错误')
          steps.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (steps[0] !== 0 || steps.at(-1) !== 1) throw new Error('任务进度未完成')
      if (result.outputs.length !== 1) throw new Error('输出数量错误')
      const out = result.outputs[0], data = new Uint8Array(await out.blob.arrayBuffer())
      let raw = ''
      for (let p = 0; p < data.length; p += 16384) raw += String.fromCharCode(...data.subarray(p, p + 16384))
      return { name: out.name, type: out.blob.type, base64: btoa(raw), summary: result.summary, table: result.table }
    } catch (error) {
      return { error: error.message, type: error.name }
    } finally {
      window.setTimeout = timer
      for (const [i, file] of files.entries()) if (await digest(file) !== hashes[i]) throw new Error('原件变更')
      await new Promise(resolve => setTimeout(resolve, 35))
      const active = window.handles.filter(x => x.state !== 'closed')
      window.handles.length = 0
      if (active.length) throw new Error('编解码器仍在使用')
    }
  }, { inputs, options, controls })
}

function probe(bytes) {
  const raw = execFileSync(ffprobe, [
    '-v', 'error', '-show_packets', '-show_streams', '-show_data_hash', 'sha256', '-show_entries',
    'packet=codec_type,stream_index,pts_time,duration_time,data_hash:stream=codec_type,codec_name,width,height,channels:stream_tags=language',
    '-of', 'json', '-i', 'pipe:0',
  ], { input: bytes, windowsHide: true })
  return JSON.parse(raw)
}
async function verify(inputs, language = 'zho') {
  const result = await run(inputs, { language })
  assert.ifError(result.error)
  assert.equal(result.type, 'video/webm')
  const source = inputs.find(f => /\.webm$/i.test(f.name))
  const data = Buffer.from(result.base64, 'base64')
  const previous = probe(Buffer.from(source.base64, 'base64')), output = probe(data)
  const sub = output.streams.filter(v => v.codec_type === 'subtitle')
  assert.equal(sub.length, 1)
  assert.equal(sub[0].codec_name, 'webvtt')
  if (language !== 'und') assert.equal(sub[0].tags?.language, language)
  for (const type of ['audio', 'video']) {
    const packets = batch => batch.packets.filter(p => p.codec_type === type).map(p => p.data_hash)
    if (type === 'video' || previous.streams.some(t => t.codec_type === type)) assert.ok(packets(previous).length > 0)
    for (const h of packets(previous)) assert.match(h, /^SHA256:[0-9a-f]{64}$/i)
    assert.deepEqual(packets(output), packets(previous))
  }
  const cues = output.packets.filter(p => p.codec_type === 'subtitle')
  assert.deepEqual(cues.map(c => [Number(c.pts_time), Number(c.duration_time)]), [[.1, .9], [1.2, 1.3]])
  const recovered = execFileSync(ffmpeg, ['-v', 'error', '-i', 'pipe:0', '-map', '0:s:0', '-f', 'webvtt', 'pipe:1'],
    { input: data, windowsHide: true }).toString('utf8').replaceAll('\r', '')
  assert.match(recovered, /中文 Test 123\n第二行/)
  assert.match(recovered, /下一条字幕/)
  assert.match(result.summary, /2 条/)
  return result
}
async function failure(inputs, expected, options, controls) {
  const result = await run(inputs, options, controls)
  assert.match(result.error ?? '', expected)
  assert.equal(result.base64, undefined)
}

test('WebM VP8 + Opus 保留原编码，外部 VTT 封入一条中文软字幕', async () => {
  const result = await verify([first, vtt])
  assert.equal(result.name, '蓝色 片段_带字幕.webm')
})
test('无声 VP9、反序选择、SRT、BOM、CRLF、语言标记和多行文字', async () => {
  const result = await verify([srt, silent], 'eng')
  assert.equal(result.name, '无声 片段_带字幕.webm')
})
test('再次封装时只带新字幕，原文件与原音视频内容保留', async () => {
  const previous = await verify([first, srt], 'eng')
  await verify([previous, vtt], 'zho')
})
test('300 条毫秒时间码，中文与符号，跨多个写入块的输出完整可读', async () => {
  const source = clip('复杂测试图.webm', 'libvpx', 1, 4, true)
  const stamp = ms => new Date(ms).toISOString().slice(14, 23)
  const blocks = Array.from({ length: 300 }, (_, i) =>
    stamp(i * 12) + ' --> ' + stamp(i * 12 + 10) + '\n第 ' + (i + 1) + ' 条 & 动态测试 🟦')
  const result = await run([source, textFile('WEBVTT\n\n' + blocks.join('\n\n'))])
  assert.ifError(result.error)
  const bytes = Buffer.from(result.base64, 'base64')
  assert.ok(bytes.length > 512 * 1024)
  const written = probe(bytes).packets.filter(p => p.codec_type === 'subtitle')
  assert.equal(written.length, 300)
  for (const [i, packet] of written.entries()) {
    assert.equal(Number(packet.pts_time), i * 12 / 1000)
    assert.equal(Number(packet.duration_time), .01)
  }
  const s = execFileSync(ffmpeg, ['-v', 'error', '-i', 'pipe:0', '-map', '0:s:0', '-f', 'webvtt', 'pipe:1'],
    { input: bytes, windowsHide: true }).toString('utf8')
  assert.equal((s.match(/动态测试 🟦/gu) ?? []).length, 300)
  // WebVTT stores &amp; inside the packet. FFmpeg decodes it to a plain
  // ampersand for the exported text. Check both the stored and decoded value.
  assert.ok(bytes.includes(Buffer.from('第 300 条 &amp; 动态测试')))
  assert.ok(s.replaceAll('&amp;', '&').includes('第 300 条 & 动态测试'))
})
test('文件配对、空文件、无音视频内容、双音轨、体积和格式异常', async () => {
  await failure([first], /2 个文件/)
  await failure([first, first], /字幕/)
  await failure([srt, vtt], /WebM/)
  await failure([first, { name: '空白.srt', base64: '' }], /空|字幕/)
  await failure([first, { name: '超大.vtt', size: 128 * 1024 + 1 }], /字幕/)
  await failure([{ name: '过大.webm', size: 24 * 1024 ** 2 + 1 }, srt], /单个文件/)
  await failure([{ name: '错误.webm', base64: 'YQ==' }, vtt], /读取|视频/)
  await failure([first, { ...srt, name: '不支持.ass' }], /文件格式/)
  await failure([clip('双音轨.webm', 'libvpx', 2), srt], /多条音轨/)
  await failure([first, vtt], /字幕语言/, { language: 'bad' })
})
test('严格 UTF-8、纯文本、有效时间、字幕条数及视频长度检查，拒绝脚本与附带样式', async () => {
  await failure([first, { name: '错误编码.srt', base64: '//4=' }], /UTF-8/)
  for (const raw of [
    '', 'WEBVTT\n\n', body, 'WEBVTT\n\nSTYLE\n::cue { color: red }\n\n' + body,
    'WEBVTT\n\n' + body.replace('中文', '<img src=https://invalid.example/x>'),
    'WEBVTT\n\n' + body.replace('中文', '<script>bad()</script>'),
    'WEBVTT\n\n' + body.replace('01.000', '00.001'), 'WEBVTT\n\n' + body.replace('01.000', '02.000'),
    'WEBVTT\n\n' + body.replace('02.500', '05.500'), 'WEBVTT\n\n' + body.replace('00.100', '60.100'),
    'WEBVTT\n\n' + body.replace('中文', '\u0000'), 'WEBVTT\n\n' + body.replace('01.000', '01.000 align:end'),
    'WEBVTT\n\n' + body.replace('中文', '过'.repeat(1025)),
  ]) await failure([first, textFile(raw)], /字幕|WebVTT|时长/)
  const blocks = Array(301).fill('00:00:00.000 --> 00:00:00.010\nx')
  await failure([first, textFile('WEBVTT\n\n' + blocks.join('\n\n'))], /300 条/)
})
test('预检、写入和结果校验支持取消，超时后可重试', async () => {
  for (const controls of [{ before: true }, { abortAt: .2 }, { abortAt: .5 }, { abortAt: .9 }]) {
    const result = await run([first, srt], {}, controls)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.base64, undefined)
  }
  await failure([first, vtt], /超时/, {}, { timeout: true })
  await verify([first, srt])
})
