/** Offline browser extraction of synthetic and remuxed video subtitles. */
import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, mkdir, writeFile, unlink, realpath } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join, resolve, relative } from 'node:path'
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
let browser, context, page, first, mp4, fragment, mkv, ass, webm, plain, mov

const zh = '1\n00:00:00,125 --> 00:00:00,875\n中文 Test 123\n第二行\n\n2\n00:00:01,025 --> 00:00:02,301\n下一条字幕 🟦\n'
const en = '1\n00:00:00,003 --> 00:00:00,724\nFirst caption\n\n2\n00:00:01,000 --> 00:00:02,203\nSecond, line\n'
const vtt = 'WEBVTT\n\n00:00:00.100 --> 00:00:01.000\n中文 &amp; Test\n第二行\n\n00:00:01.200 --> 00:00:02.500\n下一条字幕 🟦\n'
const source = (data, name) => ({ name, base64: Buffer.from(data).toString('base64') })
const bytes = input => Buffer.from(input.base64, 'base64')
const normalize = text => text.replaceAll('\r', '').trim() + '\n'
const windowsHide = true
function cli(executable, args, input) {
  return execFileSync(executable, ['-hide_banner', '-v', 'error', ...args], { input, windowsHide, maxBuffer: 5 * 1024 ** 2 })
}

async function fixtures() {
  // Normal MP4 muxing requires a seekable file. Only touch paths reserved
  // for this process. Keep all pre-existing files and directories intact.
  const root = resolve('.cache/mobile-subtitle-extract')
  await mkdir(root, { recursive: true })
  const folder = await realpath(root)
  assert.equal(folder.toLowerCase(), root.toLowerCase())
  const files = []
  const pathOf = suffix => {
    const name = join(folder, randomUUID() + ' 临时测试 ' + suffix)
    assert.equal(dirname(name), folder)
    return name
  }
  try {
    const chinese = pathOf('中文.srt'), english = pathOf('English.srt')
    for (const [path, text] of [[chinese, zh], [english, en]]) {
      await writeFile(path, text, { flag: 'wx' })
      files.push(path)
    }
    async function mux(name, codec, extra = []) {
      const out = pathOf(name)
      const args = ['-n', '-f', 'lavfi', '-i', 'color=c=blue:s=240x136:r=12:d=3']
      if (codec) args.push('-f', 'srt', '-i', chinese, '-f', 'srt', '-i', english, '-map', '0:v', '-map', '1:s', '-map', '2:s',
        '-metadata:s:s:0', 'language=zho', '-metadata:s:s:1', 'language=eng', '-c:s', codec)
      if (name.endsWith('.webm')) args.push('-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8')
      else args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-g', '12')
      cli(ffmpeg, [...args, ...extra, out])
      files.push(out)
      return source(await readFile(out), name)
    }
    first = await mux('纯色 视频.webm', null)
    plain = await mux('无字幕 片段.mp4', null, ['-movflags', '+faststart'])
    mp4 = await mux('双语 片段.mp4', 'mov_text', ['-movflags', '+faststart'])
    mov = await mux('双语 视频.mov', 'mov_text', ['-movflags', '+faststart'])
    fragment = await mux('分片 视频.mp4', 'mov_text', ['-movflags', 'frag_keyframe+empty_moov+default_base_moof'])
    webm = await mux('内封 双语.webm', 'webvtt')
    mkv = await mux('内封 双语.mkv', 'srt')
    ass = await mux('特效 纯文字.mkv', 'ass')
  } finally {
    for (const path of files) {
      assert.equal(dirname(path), folder)
      assert.equal((await realpath(path)).toLowerCase(), path.toLowerCase())
      await unlink(path)
    }
  }
}

before(async () => {
  assert.ok(edge, '请安装 Edge 或指定 SUPER_SLIME_TEST_EDGE')
  await fixtures()
  const outdir = resolve('.cache/mobile-subtitle-extract/in-memory')
  const official = await readFile('node_modules/mediabunny/dist/bundles/mediabunny.min.mjs')
  const bundle = await build({
    stdin: {
      contents: "import read from './mobile/plugins/subtitle-extract.ts'; import add from './mobile/plugins/subtitles.ts'; export default [...read,...add]",
      loader: 'js', resolveDir: resolve('.'), sourcefile: 'subtitle-entry.js',
    },
    entryNames: 'subtitles', bundle: true, minify: true, write: false, platform: 'browser', outdir,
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
    window.tools = new Map(list.map(tool => [tool.id, tool]))
    if (window.tools.size !== 2 || !window.tools.has('video.subtitle-extract')) throw new Error('工具注册失败')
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
  console.log('mobile-subtitle-extract', browser.version(), moduleMode ? 'esm' : 'iife', 'bytes',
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
    if (controls.timeout) window.setTimeout = (fn, ms, ...args) => timer(fn, ms >= 30000 ? 0 : Math.max(ms, 8), ...args)
    try {
      const tool = window.tools.get(controls.add ? 'video.subtitle-add' : 'video.subtitle-extract')
      const result = await tool.run({
        files, text: '', options, signal: controller.signal,
        progress(v) {
          if (!Number.isFinite(v) || v < (steps.at(-1) ?? 0) || v > 1) throw new Error('进度错误')
          steps.push(v)
          if (v >= controls.abortAt) controller.abort()
        },
      })
      if (steps[0] !== 0 || steps.at(-1) !== 1) throw new Error('任务进度未完成')
      if (!controls.add) {
        if (window.handles.length) throw new Error('提取不应调用音视频编解码器')
        const outputs = await Promise.all(result.outputs.map(async ({ name, blob }) => ({
          name, type: blob.type, text: await blob.text(), size: blob.size,
        })))
        return { ...result, outputs, steps }
      }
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


function extractSrt(file, track = 0) {
  const data = cli(ffmpeg, ['-i', 'pipe:0', '-map', '0:s:' + track, '-f', 'srt', 'pipe:1'], bytes(file))
  return normalize(data.toString('utf8'))
}
function cueList(text, format) {
  const data = cli(ffprobe, ['-f', format, '-show_packets', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', 'pipe:0'], text)
  return JSON.parse(data).packets.map(p => [Math.round(p.pts_time * 1000), Math.round(p.duration_time * 1000)])
}
function packetTimes(file, track) {
  // Fragment boundaries can change the duration of a mov_text sample in
  // FFmpeg's muxer. Compare with the actual container instead of its source.
  const raw = cli(ffprobe, ['-select_streams', 's:' + track, '-show_packets', '-show_entries',
    'packet=size,pts_time,duration_time', '-of', 'json', 'pipe:0'], bytes(file))
  return JSON.parse(raw).packets.filter(p => Number(p.size) > 2)
    .map(p => [Math.round(p.pts_time * 1000), Math.round(p.duration_time * 1000)])
}
async function ok(inputs, options, controls) {
  const result = await run(inputs, options, controls)
  assert.ifError(result.error)
  if (!controls?.add) {
    assert.ok(result.outputs.length > 0)
    assert.equal(new Set(result.outputs.map(v => v.name)).size, result.outputs.length)
    for (const file of result.outputs) {
      assert.equal(file.size, Buffer.byteLength(file.text))
      assert.equal(file.type, (options?.format === 'vtt' ? 'text/vtt' : 'application/x-subrip') + ';charset=utf-8')
    }
  }
  return result
}
async function failure(inputs, expect, options, controls) {
  const result = await run(inputs, options, controls)
  assert.match(result.error ?? '', expect)
  assert.equal(result.outputs, undefined)
}
async function twoTracks(file) {
  const result = await ok([file])
  assert.equal(result.outputs.length, 2)
  assert.equal(result.text, undefined)
  assert.match(result.summary, /2 条文字轨，共 4 条字幕/)
  assert.deepEqual(result.table.rows.map(row => [row[1], row[2], row[4]]), [[1, 'zho', 2], [2, 'eng', 2]])
  for (const [i, out] of result.outputs.entries()) {
    const ffmpeg = extractSrt(file, i)
    assert.equal(out.text, ffmpeg)
    assert.deepEqual(cueList(out.text, 'srt'), packetTimes(file, i))
  }
  return result
}

test('WebM 软字幕往返，中文、换行、实体、表情符号与毫秒回读', async () => {
  const initial = await ok([first, source(vtt, '中文 字幕.vtt')], { language: 'zho' }, { add: true })
  const a = await ok([initial], { format: 'vtt' })
  assert.equal(a.outputs.length, 1)
  assert.equal(a.text, vtt)
  assert.equal(a.outputs[0].text, vtt)
  assert.equal(a.outputs[0].name, '纯色 视频_带字幕_字幕1_zho.vtt')
  assert.deepEqual(cueList(a.text, 'webvtt'), [[100, 900], [1200, 1300]])
  const next = await ok([first, source(a.text, a.outputs[0].name)], { language: 'eng' }, { add: true })
  const b = await ok([next])
  assert.equal(b.text, extractSrt(next))
  assert.deepEqual(cueList(b.text, 'srt'), [[100, 900], [1200, 1300]])
})
test('普通 MP4 mov_text，中英双轨逐条对比 FFmpeg，可指定第二轨', async () => {
  const result = await twoTracks(mp4)
  assert.equal(result.outputs[0].name, '双语 片段_字幕1_zho.srt')
  assert.equal(result.outputs[0].text, zh)
  assert.equal(result.outputs[1].text, en)
  const single = await ok([mp4], { mode: 'one', track: 2 })
  assert.deepEqual(single.outputs, [result.outputs[1]])
  assert.equal(single.text, en)
})
test('分片 MP4 mov_text 的分片起点和样本时长', async () => {
  assert.ok(bytes(fragment).includes(Buffer.from('moof')))
  await twoTracks(fragment)
})
test('FFmpeg 生成的双语 WebM 文字轨', async () => { await twoTracks(webm) })
test('Matroska UTF-8 字幕含中文、英文、标点符号与多行文本', async () => { await twoTracks(mkv) })
test('Matroska ASS 文字轨，丢弃样式信息，保留换行与英文逗号', async () => { await twoTracks(ass) })

async function withCues(format, text = vtt) {
  const m = await import('mediabunny')
  const input = new m.Input({ formats: [m.MP4], source: new m.BufferSource(bytes(plain)) })
  try {
    const video = await input.getPrimaryVideoTrack()
    const target = new m.BufferTarget()
    const output = new m.Output({
      target, format: format === 'mp4' ? new m.Mp4OutputFormat({ fastStart: 'in-memory' }) : new m.MkvOutputFormat(),
    })
    const videoSource = new m.EncodedVideoPacketSource(await video.getCodec())
    const subtitles = new m.TextSubtitleSource('webvtt')
    output.addVideoTrack(videoSource)
    output.addSubtitleTrack(subtitles, { languageCode: 'zho' })
    await output.start()
    await subtitles.add(text)
    subtitles.close()
    const decoderConfig = await video.getDecoderConfig()
    for await (const packet of new m.EncodedPacketSink(video).packets()) await videoSource.add(packet, { decoderConfig })
    videoSource.close()
    await output.finalize()
    return source(new Uint8Array(target.buffer), '内封 文字.' + format)
  } finally { input.dispose() }
}

test('Mediabunny 生成的 MKV WebVTT 轨与 MP4 wvtt 样本', async () => {
  for (const ext of ['mkv', 'mp4']) {
    const input = await withCues(ext)
    const result = await ok([input], { format: 'vtt' })
    assert.equal(result.text, vtt)
    assert.equal(result.table.rows[0][3], ext === 'mp4' ? 'wvtt' : 'S_TEXT/WEBVTT')
  }
})
test('批量处理和重名保护，可选择同序号的单轨', async () => {
  const same = { ...webm, name: '双语 片段.webm' }
  const result = await ok([mp4, mp4, same], { mode: 'one', track: 1 })
  assert.deepEqual(result.outputs.map(v => v.text), [zh, zh, zh])
  assert.deepEqual(result.outputs.map(v => v.name), ['双语 片段_字幕1_zho.srt', '双语 片段_字幕1_zho (2).srt', '双语 片段_字幕1_zho (3).srt'])
  assert.ok(result.steps.length > 10)
})
test('无字幕、文件名、轨道选择与总量边界，批内失败没有半成品', async () => {
  for (const video of [first, plain]) await failure([video], /没有内封字幕轨/)
  await failure([mp4, first], /没有内封字幕轨/)
  await failure([mkv], /仅有 2 条字幕轨/, { mode: 'one', track: 3 })
  await failure([mkv], /字幕轨序号/, { mode: 'one', track: 1.5 })
  await failure([mp4], /输出格式/, { format: 'ass' })
  await failure([], /1 至 3/)
  await failure([mp4, mp4, mp4, mp4], /1 至 3/)
  await failure([source('', '空白.mp4')], /为空/)
  await failure([source('test', '错误 扩展名.avi')], /格式/)
  await failure([source('test', '伪装视频.MP4')], /无法识别/)
  await failure([{ name: '太大.mkv', size: 32 * 1024 ** 2 + 1 }], /最多 32 MB/)
  await failure(Array(3).fill({ name: '太多.mkv', size: 22 * 1024 ** 2 }), /合计超过 64 MB/)
})
test('取消和超时后可继续运行，无编解码器残留', async () => {
  for (const controls of [{ before: true }, { abortAt: .08 }, { abortAt: .5 }, { abortAt: .91 }]) {
    const result = await run([mkv], {}, controls)
    assert.equal(result.type, 'AbortError')
    assert.equal(result.outputs, undefined)
  }
  await failure([mp4], /超时/, {}, { timeout: true })
  assert.equal((await ok([mp4], { mode: 'one', track: 1 })).text, zh)
})

function change(file, search, edit, last = true) {
  const data = bytes(file)
  const p = last ? data.lastIndexOf(search) : data.indexOf(search)
  assert.ok(p >= 0, '样本未找到 ' + search)
  edit(data, p)
  return source(data, file.name)
}
function substitute(file, original, replacement, last = true) {
  const value = Buffer.from(replacement)
  assert.equal(Buffer.byteLength(original), value.length)
  return change(file, original, (bytes, i) => value.copy(bytes, i), last)
}
test('跳过不支持或外部引用的轨道并保留原序号，明确说明原因', async () => {
  const image = substitute(mkv, 'S_TEXT/UTF8', 'S_HDMV/PGS\0', false)
  const unknown = substitute(mp4, 'tx3g', 'stpp', false)
  const external = change(mp4, 'url ', (b, i) => b.writeUInt32BE(0, i + 4))
  for (const [input, skip, expected] of [[image, 1, /图片/], [unknown, 1, /编码/], [external, 2, /外部引用/]]) {
    const result = await ok([input])
    assert.equal(result.outputs.length, 1)
    assert.equal(result.text, skip === 1 ? en : zh)
    assert.match(result.summary, /跳过 1 条/)
    assert.match(result.table.rows[skip - 1][5], expected)
    await failure([input], expected, { mode: 'one', track: skip })
  }
})
test('MP4 中 UTF-16 的两种字节序和无效文字，WebVTT 导出不解释标签', async () => {
  for (const endian of ['le', 'be']) {
    const data = Buffer.from('\uFEFF测试 数字', 'utf16le')
    const input = substitute(mp4, 'Second, line', endian === 'be' ? data.swap16() : data)
    assert.equal((await ok([input], { mode: 'one', track: 2 })).text, en.replace('Second, line', '测试 数字'))
  }
  const literal = substitute(mp4, 'First caption', '<b>text</b> &')
  const v = await ok([literal], { mode: 'one', track: 2, format: 'vtt' })
  assert.match(v.text, /&lt;b&gt;text&lt;\/b&gt; &amp;/)
  await failure([change(mp4, 'First caption', (b, p) => b[p] = 255)], /编码无效/)
  await failure([change(mp4, 'First caption', (b, p) => b[p] = 0)], /控制字符/)
})
test('异常 MP4 子块、样本计数和长度、引用边界、分片偏移与时间均拒绝', async () => {
  const mutations = [
    [mp4, 'stsz', (b, p) => b.writeUInt32BE(0x7fffffff, p - 4)],
    [mp4, 'stsz', (b, p) => b.writeUInt32BE(0xffffffff, p + 12)],
    [mp4, 'stsz', (b, p) => b.writeUInt32BE(16385, p + 16)],
    [mp4, 'stsc', (b, p) => b.writeUInt32BE(0xffffffff, p + 16)],
    [mp4, 'stts', (b, p) => b.writeUInt32BE(0xffffffff, p + 12)],
    [mp4, 'stco', (b, p) => b.writeUInt32BE(8, p + 12)],
    [mp4, 'stco', (b, p) => b.writeUInt32BE(b.length - 1, p + 12)],
    [mp4, 'First caption', (b, p) => b.writeUInt16BE(0xffff, p - 2)],
    [mp4, 'mdat', (b, p) => { b.writeUInt32BE(1, p - 4); b.writeBigUInt64BE(1n << 60n, p + 4) }],
    [fragment, 'trun', (b, p) => b.writeUInt32BE(0xfffffffe, p + 8)],
    [fragment, 'trun', (b, p) => b.writeInt32BE(-2147483647, p + 12)],
    [fragment, 'tfdt', (b, p) => b.writeBigUInt64BE(1n << 60n, p + 8)],
  ]
  for (const [file, id, op] of mutations) {
    await failure([change(file, id, op)], /字幕容器|超过限制/)
  }
  const wvtt = await withCues('mp4')
  for (const id of ['vttc', 'payl']) {
    await failure([change(wvtt, id, (b, p) => b.writeUInt32BE(4, p - 4))], /字幕容器/)
  }
})
test('Matroska 截断、不完整 EBML 子项、损坏编码应完整失败', async () => {
  for (const file of [mp4, fragment, webm, mkv]) {
    await failure([source(bytes(file).subarray(0, -4), file.name)], /字幕容器/)
  }
  const cluster = Buffer.from([0x1f, 0x43, 0xb6, 0x75])
  await failure([change(mkv, cluster, (b, p) => b[p + 4] = 0)], /字幕容器/)
  await failure([change(mkv, cluster, (b, p) => b[p + 4] = 255)], /字幕容器/)
  await failure([change(webm, '中文 Test', (b, p) => b[p] = 255)], /编码无效/)
})
test('QuickTime MOV 文字与 M4V 扩展名、Matroska 兼容字幕编码', async () => {
  for (const file of [mov, { ...mp4, name: '短片.m4v' }, substitute(ass, 'S_TEXT/ASS', 'S_TEXT/SSA'),
    substitute(webm, 'D_WEBVTT/SUBTITLES', 'D_WEBVTT/CAPTIONS\0')]) {
    const result = await ok([file])
    assert.deepEqual(result.outputs.map(v => v.text), [zh, en])
  }
})
