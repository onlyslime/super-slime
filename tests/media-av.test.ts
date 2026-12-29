import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import type { Options } from '../src/shared/plugin.js'
import plugins from '../src/plugins/media/index.js'
import { executeStep } from '../src/main/execution.js'
import { execute } from './harness.js'

const locate = (name: string) => (process.env.PATH ?? '').split(delimiter)
  .filter(p => isAbsolute(p)).map(p => join(p, process.platform === 'win32' ? name + '.exe' : name)).find(existsSync) ?? ''
const ffmpeg = process.env.SUPER_SLIME_TEST_FFMPEG ?? locate('ffmpeg')
const ffprobe = process.env.SUPER_SLIME_TEST_FFPROBE ?? locate('ffprobe')
const whisper = process.env.SUPER_SLIME_TEST_WHISPER ?? locate('whisper-cli')
const model = process.env.SUPER_SLIME_TEST_MODEL ?? ''
const available = !!(ffmpeg && ffprobe)
const engines = { ffmpeg, ffprobe, whisper, 'whisper-model': model }
const dir = await mkdtemp(join(tmpdir(), 'super-slime 音视频 验收 '))
const red = join(dir, "视频 A - 渲染 ' 100% [01].mp4"), blue = join(dir, '静音 视频 B.mp4')
const tone = join(dir, '合成 测试信号.wav'), noise = join(dir, '模拟 白噪声.wav')
const subtitle = join(dir, '中文字幕 示例.srt'), corrupt = join(dir, '错误 输入.mp4')
const snapshot = new Map<string, Buffer>()
const flags = { windowsHide: true, timeout: 90_000, maxBuffer: 8 * 1024 * 1024 }
const f = (...args: string[]) => execFileSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-n', ...args], flags)
interface Stream { codec_type: string; codec_name: string; width?: number; height?: number; sample_rate?: string; channels?: number }
function probe(file: string) {
  const data = JSON.parse(execFileSync(ffprobe, [
    '-hide_banner', '-v', 'error', '-protocol_whitelist', 'file', '-show_streams', '-show_format', '-of', 'json', file,
  ], { ...flags, encoding: 'utf8' })) as { streams: Stream[]; format: { duration: string } }
  const get = (kind: string) => data.streams.find(s => s.codec_type === kind)
  return {
    video: get('video'), audio: get('audio'), subtitle: get('subtitle'), duration: Number(data.format.duration),
  }
}
function rms(file: string, start = 0, duration = 1) {
  const bytes = f('-ss', String(start), '-t', String(duration), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1')
  let sum = 0
  for (let i = 0; i < bytes.length; i += 2) sum += bytes.readInt16LE(i) ** 2
  return Math.sqrt(sum / (bytes.length / 2))
}
function rgb(file: string, second: number) {
  return f('-ss', String(second), '-i', file, '-an', '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1')
}
function close(actual: number, expected: number, tolerance = 0.12) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected} ± ${tolerance}`)
}
function plugin(id: string) {
  const tool = plugins.find(p => p.id === id)
  assert.ok(tool, id)
  return tool
}
function run(id: string, files: string[], options: Options = {}) {
  return execute(plugin(id), { files, options, dir, engines })
}
async function produced(id: string, files: string[], options: Options = {}) {
  const result = await run(id, files, options)
  assert.ok(result.files?.length, `${id} 没有输出`)
  for (const file of result.files) {
    assert.equal(dirname(file), dir)
    assert.ok(!snapshot.has(file))
    assert.ok((await readFile(file)).length)
  }
  return result.files
}

before(async () => {
  await writeFile(corrupt, 'not media')
  await writeFile(subtitle, '1\n00:00:00,100 --> 00:00:01,800\n本地测试字幕 · Hello\n\n')
  if (!available) return
  f('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=2', '-c:a', 'pcm_s16le', tone)
  f('-f', 'lavfi', '-i', 'anoisesrc=d=2:r=16000:amplitude=0.01:color=white:seed=700', '-c:a', 'pcm_s16le', noise)
  f('-f', 'lavfi', '-i', 'color=red:s=160x120:d=2:r=24', '-i', tone, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', red)
  f('-f', 'lavfi', '-i', 'color=blue:s=144x144:d=1:r=30', '-c:v', 'libx264', blue)
  for (const file of [red, blue, tone, noise, subtitle, corrupt]) snapshot.set(file, await readFile(file))
})

after(async () => {
  try {
    for (const [file, original] of snapshot) assert.deepEqual(await readFile(file), original, '原文件保持不变')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('媒体引擎 · 组件缺失时给出明确错误', async () => {
  for (const tool of plugins.filter(p => p.engines?.includes('ffmpeg') || p.engines?.includes('ffprobe'))) {
    await assert.rejects(execute(tool, { files: [corrupt], dir, engines: {}, options: { subtitle } }), /ffmpeg|ffprobe/)
  }
  if (available) {
    await assert.rejects(execute(plugin('audio.transcribe'), { files: [tone], dir, engines: { ffmpeg, ffprobe } }), /whisper/)
    await assert.rejects(execute(plugin('video.transcribe'), { files: [red], dir, engines: { ffmpeg, ffprobe, whisper: ffmpeg } }), /whisper-model/)
  }
})

test('video.info / audio.info · 轨道、时长与音频参数', { skip: !available }, async () => {
  const video = await run('video.info', [red, blue])
  assert.equal(video.table?.rows.length, 3)
  assert.match(JSON.stringify(video.table), /160 × 120 · 24 fps/)
  assert.match(JSON.stringify(video.table), /h264/)
  const audio = await run('audio.info', [tone, noise])
  assert.equal(audio.table?.rows.length, 2)
  assert.match(JSON.stringify(audio.table), /44100 Hz · 1 声道/)
  assert.match(JSON.stringify(audio.table), /00:00:02\.000/)
  await assert.rejects(run('video.info', [corrupt]), /无法读取/)
})

test('媒体任务 · 中途取消、FFmpeg 退出与逐文件释放临时目录', { skip: !available }, async () => {
  const controller = new AbortController()
  const active = new Set<number>()
  const scratch = await mkdtemp(join(dir, '临时 %03d '))
  let launches = 0
  const observe = {
    signal: controller.signal,
    progress(fraction: number) { assert.ok(fraction >= 0 && fraction <= 1) },
    log() {},
    child(pid: number, alive: boolean) {
      if (alive) {
        active.add(pid)
        // First child probes the source. Cancel after the actual transcoder spawns.
        if (++launches === 2) queueMicrotask(() => controller.abort())
      } else active.delete(pid)
    },
  }
  await assert.rejects(executeStep(plugin('video.resize'), { files: [red], engines }, dir, scratch, observe),
    /abort|取消/i)
  assert.equal(launches, 2)
  assert.equal(active.size, 0)
  const frames = await executeStep(plugin('video.frame'), { files: [red, blue], engines }, dir, scratch,
    { ...observe, signal: new AbortController().signal })
  assert.equal(frames.files?.length, 2)
  assert.equal(active.size, 0)
  assert.deepEqual(await readdir(scratch), [])
})

test('video.convert / compress · MP4、WebM、MOV 和 MKV 容器与解码', { skip: !available }, async () => {
  for (const format of ['mp4', 'webm', 'mov', 'mkv']) {
    const [file] = await produced('video.convert', [red], { format })
    const info = probe(file)
    assert.equal(info.video?.codec_name, format === 'webm' ? 'vp9' : 'h264')
    assert.equal(info.audio?.codec_name, format === 'webm' ? 'opus' : 'aac')
    close(info.duration, 2)
    assert.ok(rgb(file, 0.5)[0] > 230)
  }
  const compressed = await run('video.compress', [red, blue], { crf: 30 })
  assert.equal(compressed.files?.length, 2)
  assert.match(compressed.summary ?? '', /较原文件/)
  assert.equal(probe(compressed.files![1]).audio, undefined)
})

test('video.trim / crop / resize · 时长、画面尺寸与越界拒绝', { skip: !available }, async () => {
  const [trimmed] = await produced('video.trim', [red], { start: 0.5, duration: 0.75 })
  close(probe(trimmed).duration, 0.75)
  const [cropped] = await produced('video.crop', [red], { origin: 'custom', x: 3, y: 7, width: 100, height: 70 })
  const crop = probe(cropped).video
  assert.deepEqual([crop?.width, crop?.height], [100, 70])
  const [resized] = await produced('video.resize', [red], { width: 80, height: 0 })
  const size = probe(resized).video
  assert.deepEqual([size?.width, size?.height], [80, 60])
  const [boxed] = await produced('video.resize', [blue], { width: 120, height: 72, fit: 'contain' })
  assert.equal(probe(boxed).video?.width, 120)
  await assert.rejects(run('video.trim', [red], { start: 5 }), /超出/)
  await assert.rejects(run('video.crop', [red], { width: 500 }), /超出/)
  await assert.rejects(run('video.resize', [red], { width: 125 }), /偶数/)
})

test('video.merge · 合并不同分辨率、顺序正确且无声音轨处补静音', { skip: !available }, async () => {
  const [joined] = await produced('video.merge', [red, blue])
  const info = probe(joined)
  assert.equal(info.audio?.channels, 2)
  assert.deepEqual([info.video?.width, info.video?.height], [160, 120])
  close(info.duration, 3)
  assert.ok(rgb(joined, 0.2)[0] > 210)
  assert.ok(rgb(joined, 2.5)[2] > 165)
  assert.ok(rms(joined, 0.3, 0.5) > 500)
  assert.ok(rms(joined, 2.3, 0.5) < 5)
  const [muted] = await produced('video.merge', [red, blue], { mute: true })
  assert.equal(probe(muted).audio, undefined)
})

test('video.frame / gif · 抽帧颜色、连续帧数、动图帧率与时长', { skip: !available }, async () => {
  const [single] = await produced('video.frame', [red], { start: 0.4 })
  const rgb = await sharp(single).removeAlpha().extract({ width: 1, height: 1, left: 4, top: 4 }).raw().toBuffer()
  assert.ok(rgb[0] > 240 && rgb[2] < 12)
  const frames = await produced('video.frame', [red], { mode: 'interval', interval: 0.5, limit: 4, format: 'jpg' })
  assert.equal(frames.length, 4)
  assert.equal((await sharp(frames[3]).metadata()).format, 'jpeg')
  const [gif] = await produced('video.gif', [red], { start: 0.25, duration: 1, width: 80, fps: 10 })
  const meta = await sharp(gif, { animated: true }).metadata()
  assert.equal(meta.format, 'gif')
  assert.equal(meta.width, 80)
  assert.equal(meta.pages, 10)
  close((meta.delay ?? []).reduce((a, b) => a + b, 0) / 1000, 1)
})

test('video.speed · 加速与静音慢放', { skip: !available }, async () => {
  const [fast] = await produced('video.speed', [red], { rate: 2 })
  close(probe(fast).duration, 1, 0.17)
  assert.ok(rms(fast, 0.1, 0.5) > 500)
  const [slow] = await produced('video.speed', [blue], { rate: 0.5 })
  close(probe(slow).duration, 2)
  assert.equal(probe(slow).audio, undefined)
})

test('video.subtitle-add / subtitle-extract · 软字幕封装和提取后的文字、时间轴', { skip: !available }, async () => {
  const [muxed] = await produced('video.subtitle-add', [red], { subtitle })
  const info = probe(muxed)
  assert.equal(info.subtitle?.codec_name, 'subrip')
  assert.equal(info.audio?.codec_name, 'aac')
  assert.equal(info.video?.codec_name, 'h264')
  for (const format of ['srt', 'vtt', 'ass']) {
    const [file] = await produced('video.subtitle-extract', [muxed], { format })
    const text = await readFile(file, 'utf8')
    assert.match(text, /本地测试字幕 · Hello/)
    if (format === 'srt') assert.match(text, /00:00:00,1\d\d --> 00:00:01,8\d\d/)
    if (format === 'vtt') assert.match(text, /^WEBVTT/)
  }
  await assert.rejects(run('video.subtitle-extract', [red]), /字幕轨/)
  await assert.rejects(run('video.subtitle-add', [red], { subtitle: corrupt }))
})

test('video.audio / audio.convert · 提取音轨、六种格式解码及静音片段拒绝', { skip: !available }, async () => {
  const [wav] = await produced('video.audio', [red], { format: 'wav', sampleRate: '16000', mono: true })
  const audio = probe(wav)
  assert.equal(audio.video, undefined)
  assert.equal(audio.audio?.sample_rate, '16000')
  assert.equal(audio.audio?.channels, 1)
  assert.ok(rms(wav) > 1000)
  for (const [format, codec] of Object.entries({
    mp3: 'mp3', wav: 'pcm_s16le', m4a: 'aac', flac: 'flac', ogg: 'vorbis', opus: 'opus',
  })) {
    const [file] = await produced('audio.convert', [tone], { format })
    const info = probe(file)
    close(info.duration, 2)
    assert.equal(info.audio?.codec_name, codec)
    assert.ok(rms(file) > 500)
  }
  await assert.rejects(run('video.audio', [blue]), /音轨/)
})

test('audio.trim / merge · 精确片段与拼接后采样率、声音顺序', { skip: !available }, async () => {
  const [clip] = await produced('audio.trim', [tone], { start: 0.4, duration: 0.6, format: 'wav' })
  close(probe(clip).duration, 0.6, 0.01)
  const [joined] = await produced('audio.merge', [clip, noise], { format: 'flac' })
  const info = probe(joined)
  assert.equal(info.audio?.sample_rate, '48000')
  assert.equal(info.audio?.channels, 2)
  close(info.duration, 2.6, 0.01)
  assert.ok(rms(joined, 0, 0.5) > rms(joined, 1, 0.5) * 5)
  await assert.rejects(run('audio.trim', [tone], { start: 2.2 }), /超出/)
})

test('audio.volume / denoise · 振幅增益和白噪声衰减', { skip: !available }, async () => {
  const changed = await produced('audio.volume', [tone, noise], { gain: -6, format: 'wav' })
  assert.equal(changed.length, 2)
  close(rms(changed[0]) / rms(tone), 10 ** (-6 / 20), 0.02)
  const [quiet] = await produced('audio.denoise', [noise], { floor: -40, reduction: 18, format: 'wav' })
  close(probe(quiet).duration, 2)
  assert.ok(rms(quiet, 0.5, 1) < rms(noise, 0.5, 1) * 0.9)
})

test('audio.transcribe / video.transcribe · 本地合成语音、真实模型推理、字幕时间轴', {
  skip: !(available && whisper && model && process.platform === 'win32'),
}, async () => {
  const wav = join(dir, '语音 合成.wav')
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'try {',
    "$en = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'en-*' } | Select-Object -First 1",
    'if ($en) { $s.SelectVoice($en.VoiceInfo.Name) }',
    '$s.SetOutputToWaveFile($env:SUPER_SLIME_TEST_WAVE)',
    "$s.Speak('Hello everyone. Today is a beautiful day. This is a test of the local speech recognition system.')",
    '} finally { $s.Dispose() }',
  ].join('\n')
  execFileSync(resolve(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], { ...flags, env: { ...process.env, SUPER_SLIME_TEST_WAVE: wav } })
  const [txt] = await produced('audio.transcribe', [wav], { language: 'en', format: 'txt' })
  const transcript = await readFile(txt, 'utf8')
  assert.match(transcript, /beautiful day|speech recognition|hello everyone/i)
  const source = join(dir, '视频 语音.mp4')
  f('-f', 'lavfi', '-i', 'color=black:s=128x96:r=12', '-i', wav, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', source)
  const [srt] = await produced('video.transcribe', [source], { language: 'en', format: 'srt' })
  const captions = await readFile(srt, 'utf8')
  assert.match(captions, /\d\d:\d\d:\d\d,\d\d\d --> \d\d:\d\d:\d\d,\d\d\d/)
  assert.match(captions, /beautiful day|speech recognition|hello everyone/i)
})

test('audio.transcribe · 中文路径下的多语言模型、本机中文语音和 WebVTT', {
  skip: !(available && whisper && model && process.platform === 'win32') || /\.en(?:-|\.bin$)/i.test(model),
}, async t => {
  const wav = join(dir, '中文 测试语音.wav')
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    'try {',
    "$zh = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN' } | Select-Object -First 1",
    'if ($zh) {',
    '$s.SelectVoice($zh.VoiceInfo.Name)',
    '$s.SetOutputToWaveFile($env:SUPER_SLIME_TEST_WAVE)',
    "$s.Speak('大家好，今天天气很好。欢迎使用本地语音识别工具。我们现在开始测试，今天是星期一。')",
    '}',
    '} finally { $s.Dispose() }',
  ].join('\n')
  execFileSync(resolve(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], { ...flags, env: { ...process.env, SUPER_SLIME_TEST_WAVE: wav } })
  if (!existsSync(wav)) return t.skip('未安装简体中文离线语音')
  const local = join(dir, '中文 模型.bin')
  await copyFile(model, local)
  const result = await execute(plugin('audio.transcribe'), {
    dir, files: [wav], engines: { ...engines, 'whisper-model': local }, options: { language: 'zh', format: 'vtt' },
  })
  const text = await readFile(result.files![0], 'utf8')
  assert.match(text, /^WEBVTT/)
  assert.match(text, /\d\d:\d\d:\d\d\.\d\d\d --> \d\d:\d\d:\d\d\.\d\d\d/)
  assert.match(text, /大家好|今天天[气氣]|星期一/)
})
