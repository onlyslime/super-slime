/** Isolated browser regressions, plus one local file exchange with the Windows implementation. No network. */
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { tsImport } from 'tsx/esm/api'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { zipSync } from 'fflate'
import { fromBufferPromise } from 'yauzl'
import { ZipFile } from 'yazl'

const MiB = 1024 ** 2
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
let browser, page, context
const requests = [], errors = []

before(async () => {
  assert.ok(edge, '请安装 Edge，或指定 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/in-memory')
  const bundled = await build({
    entryPoints: ['mobile/plugins/files.ts'], bundle: true, minify: true, write: false, metafile: true,
    platform: 'browser', format: 'esm', target: 'chrome120', charset: 'utf8', splitting: true, outdir,
  })
  const origin = 'https://super-slime.test/'
  const files = new Map(bundled.outputFiles.map(item => [origin + relative(outdir, item.path).replaceAll('\\', '/'), item.contents]))
  const loaded = new Set()
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: [],
    isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><title>离线文件工具</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'" },
    })
    if (!files.has(url)) { requests.push(url); return route.abort() }
    loaded.add(url)
    return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(files.get(url)) })
  })
  page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('不应自动下载'))
  await page.goto(origin)
  await page.evaluate(async () => {
    window.tools = new Map((await import('./files.js')).default.map(tool => [tool.id, tool]))
    window.ran = new Set()
    window.saved = []
    window.slimeSaved = () => { throw new Error('不能自动保存') }
    window.SuperSlimeAndroid = { saveBase64: window.slimeSaved }
    window.showSaveFilePicker = window.slimeSaved
  })
  console.log('mobile-files', browser.version(), 'initial', [...loaded].reduce((sum, url) => sum + files.get(url).length, 0),
    'chunks', files.size, 'bytes', [...files.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...files.values()].reduce((n, b) => n + gzipSync(b).length, 0))
})

after(async () => {
  try {
    if (page) {
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.ran.has(id))), [])
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
    }
  } finally {
    await context?.close()
    await browser?.close()
  }
})

const text = (name, content) => ({ name, content })
const binary = (name, bytes) => ({ name, base64: Buffer.from(bytes).toString('base64') })
const file = text('中文 空格.txt', '明天见\nsuper-slime')
const other = text('第二 份.md', 'Hello\nworld\n')
const data = output => Buffer.from(output.base64, 'base64')
const hash = raw => createHash('sha256').update(raw).digest('hex')
const zip = (files, options) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files)
  .map(([name, bytes]) => [name, typeof bytes === 'string' ? Buffer.from(bytes) : bytes])), options))

async function run(id, inputs = [], options = {}, controls = {}) {
  return page.evaluate(async ({ id, inputs, options, controls }) => {
    const tool = window.tools.get(id.includes('.') ? id : 'file.' + id)
    const files = inputs.map(item => {
      if (item.saved != null) {
        const saved = window.saved[item.saved]
        return new File([saved.blob], saved.name)
      }
      let body = item.base64 != null ? Uint8Array.from(atob(item.base64), c => c.charCodeAt(0))
        : item.size != null ? new Uint8Array(item.size) : item.content
      const file = new File([body], item.name)
      if (item.virtual) {
        Object.defineProperty(file, 'size', { value: item.virtual })
        for (const method of ['text', 'arrayBuffer', 'stream', 'slice']) {
          file[method] = () => { throw new Error('不应读取内容') }
        }
      }
      return file
    })
    const digest = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))]
      .map(byte => byte.toString(16).padStart(2, '0')).join('')
    const before = await Promise.all(files.map((f, i) => inputs[i].virtual ? '' : digest(f)))
    const fractions = [], controller = new AbortController()
    if (controls.before) controller.abort()
    const descriptor = Object.getOwnPropertyDescriptor(window, 'DecompressionStream')
    if (controls.noDeflate) Object.defineProperty(window, 'DecompressionStream', { value: undefined, configurable: true })
    try {
      const result = await tool.run({
        files, text: controls.text ?? '', options, signal: controller.signal,
        progress(v) {
          if (v < (fractions.at(-1) ?? 0) || v > 1 || !Number.isFinite(v)) throw new Error('任务进度有误')
          fractions.push(v)
          if (v >= controls.abort) controller.abort()
        },
      })
      if (fractions[0] !== 0 || fractions.at(-1) !== 1) throw new Error('进度不完整')
      const outputs = []
      window.saved = result.outputs ?? []
      for (const { name, blob } of window.saved) {
        if (!(blob instanceof Blob) || blob.size > 32 * 1024 ** 2) throw new Error('不符合输出约定')
        const row = { name, size: blob.size, type: blob.type, hash: await digest(blob) }
        if (blob.size < 256000 || controls.capture && blob.size < 4*1024**2) row.base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
        outputs.push(row)
      }
      window.ran.add(tool.id)
      return { ...result, outputs }
    } finally {
      if (controls.noDeflate) Object.defineProperty(window, 'DecompressionStream', descriptor)
      const after = await Promise.all(files.map((f, i) => inputs[i].virtual ? '' : digest(f)))
      if (before.join() !== after.join()) throw new Error('源文件发生变化')
    }
  }, { id, inputs, options, controls })
}

async function unpack(buffer) {
  const reader = await fromBufferPromise(buffer, { autoClose: false, validateEntrySizes: true })
  const rows = []
  try {
    for await (const entry of reader.eachEntry()) {
      const stream = await reader.openReadStreamPromise(entry)
      const parts = []
      for await (const chunk of stream) parts.push(chunk)
      rows.push([entry.fileName, entry.compressionMethod, Buffer.concat(parts)])
    }
    return rows
  } finally { reader.close() }
}
async function external() {
  const archive = new ZipFile()
  archive.addEmptyDirectory('中文 目录/')
  archive.addReadStream(Readable.from([Buffer.from('第一段 '), Buffer.from('第二段')]), '中文 目录/例子.txt')
  archive.addBuffer(Buffer.from('条目 2'), '另一个/例子.txt', { compress: false })
  archive.end({ comment: 'test ZIP' })
  const parts = []
  for await (const chunk of archive.outputStream) parts.push(chunk)
  return Buffer.concat(parts)
}

test('file.hash 与 file.duplicates · SHA-256 核对、重复组、空文件及不同内容', async () => {
  assert.equal(await page.evaluate(() => window.tools.size), 10)
  const expected = hash(file.content)
  const result = await run('hash', [file, other], { hash: expected.toUpperCase() })
  assert.deepEqual(result.table.rows[0], [file.name, Buffer.byteLength(file.content), expected, '相同'])
  assert.equal(result.table.rows[1].at(-1), '不同')
  const group = await run('duplicates', [file, text('文件 复制.txt', file.content), other, text('空A', ''), text('空B', '')])
  assert.deepEqual(group.table.rows.map(r => [r[0], r[1]]), [[1, file.name], [1, '文件 复制.txt'], [2, '空A'], [2, '空B']])
  assert.equal((await run('duplicates', [file, other])).table.rows.length, 0)
  await assert.rejects(run('hash', [file], { hash: 'xx' }), /摘要/)
  await assert.rejects(run('duplicates', [file]), /2 至/)
})

test('file.zip · 3 种模式、中文空格、重名、空文件及独立解包器回读', async () => {
  for (const level of ['0', '1', '6']) {
    const packed = await run('zip', [file, file, text('空白.bin', '')], { level, name: '打包 测试.zip' })
    const archive = packed.outputs[0]
    assert.equal(archive.name, '打包 测试.zip')
    assert.equal(archive.type, 'application/zip')
    const raw = data(archive)
    const directory = raw.readUInt32LE(raw.length - 6)
    assert.equal(raw.readUInt16LE(6), raw.readUInt16LE(directory + 8))
    assert.equal(raw.readUInt16LE(directory + 8) & 8, 8)
    const rows = await unpack(data(archive))
    assert.deepEqual(rows.map(([name, method, raw]) => [name, method, raw.toString()]), [
      [file.name, level === '0' ? 0 : 8, file.content],
      ['中文 空格 (2).txt', level === '0' ? 0 : 8, file.content],
      ['空白.bin', level === '0' ? 0 : 8, ''],
    ])
    const restored = await run('unzip', [{ saved: 0 }])
    assert.deepEqual(restored.outputs.map(o => [o.name, data(o).toString()]), rows.map(([name, , bytes]) => [name, bytes.toString()]))
    // Older fflate archives signal the descriptor only in the local header.
    raw[directory + 8] &= ~8
    const legacy = await run('unzip', [binary('旧式.zip', raw)])
    assert.equal(legacy.outputs[0].hash, hash(file.content))
    raw[directory - 8] ^= 1
    await assert.rejects(run('unzip', [binary('描述不一致.zip', raw)]), /不一致/)
  }
})

test('file.unzip · 外部 ZIP、存储及 Deflate、目录扁平化、多包和旧式中文文件名', async () => {
  const archive = binary('外部 格式.zip', await external())
  const result = await run('unzip', [archive])
  assert.deepEqual(result.outputs.map(o => [o.name, data(o).toString()]),
    [['中文 目录__例子.txt', '第一段 第二段'], ['另一个__例子.txt', '条目 2']])
  const leaf = await run('unzip', [archive], { names: 'leaf' })
  assert.deepEqual(leaf.outputs.map(o => o.name), ['例子.txt', '例子 (2).txt'])
  const raw = zip({ 'test.txt': '123' })
  const encoded = Buffer.from('d6d0cec4', 'hex')
  for (const at of [raw.indexOf('test.txt'), raw.lastIndexOf('test.txt')]) encoded.copy(raw, at)
  const batch = await run('unzip', [archive, binary('中文 压缩.zip', raw)])
  assert.equal(batch.outputs[2].name, '中文 压缩__中文.txt')
  assert.equal(data(batch.outputs[2]).toString(), '123')
})

test('file.unzip · 不安全路径、链接、重复项、目录冲突与不支持的归档', async () => {
  const read = buffer => run('unzip', [binary('边界 测试.zip', buffer)])
  for (const name of ['../外部', '/绝对路径', 'a/../b', 'a//b', 'a/./b', 'a\\b', 'C:/temp', 'NUL.txt', 'a/CON', 'a. ', 'a:txt', 'a\u0000b', 'a\u202eb', 'a/'.repeat(13) + 'end']) {
    await assert.rejects(read(zip({ [name]: 'x' })), /路径|文件名/)
  }
  await assert.rejects(read(zip({ 'A.txt': '1', 'a.txt': '2' })), /重复/)
  await assert.rejects(read(zip({ '项目': '1', '项目/内容': '2' })), /冲突/)
  await assert.rejects(read(zip({ '链接': [Buffer.from('link'), { attrs: 0xa1ff0000, os: 3 }] })), /链接/)
  await assert.rejects(read(Buffer.from('not a zip')), /目录/)
  await assert.rejects(read(zip({})), /没有可提取/)
  const encrypted = zip({ 'test.txt': 'x' })
  const central = encrypted.lastIndexOf(Buffer.from([80, 75, 1, 2]))
  encrypted[central + 8] |= 1
  await assert.rejects(read(encrypted), /加密/)
  const unsupported = zip({ 'test.txt': 'x' })
  unsupported[central + 10] = 14
  await assert.rejects(read(unsupported), /Deflate/)
})

test('file.unzip · 展开总量、实际输出、压缩格式兼容及 CRC 检查', async () => {
  const archive = zip({ 'a.bin': Buffer.alloc(MiB + 1, 65) })
  const input = [binary('边界 测试.zip', archive)]
  await assert.rejects(run('unzip', input, { maxMiB: 1 }), /展开体积/)
  const unpacked = await run('unzip', input)
  assert.equal(unpacked.outputs[0].hash, hash(Buffer.alloc(MiB + 1, 65)))
  await assert.rejects(run('unzip', input, {}, { noDeflate: true }), /不支持/)
  const altered = Buffer.from(archive), central = altered.lastIndexOf(Buffer.from([80, 75, 1, 2]))
  altered.writeUInt32LE(1, 22)
  altered.writeUInt32LE(1, central + 24)
  await assert.rejects(run('unzip', [binary('长度.zip', altered)]), /实际展开/)
  const stored = zip({ 'payload.txt': '校验内容' }, { level: 0 })
  stored[stored.indexOf('校验内容')] ^= 1
  await assert.rejects(run('unzip', [binary('损坏.zip', stored)]), /CRC/)
  const many = Object.fromEntries(Array.from({ length: 129 }, (_, i) => [i + '.txt', 'x']))
  await assert.rejects(run('unzip', [binary('很多.zip', zip(many))]), /128 项/)
})

test('file.split 与 file.merge · 分片序号、倒序还原及字节校验', async () => {
  const raw = Buffer.alloc(2 * MiB + 37)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 11 + (i >>> 16)) & 255
  const split = await run('split', [binary('中文 数据.bin', raw)], { size: 1 })
  assert.deepEqual(split.outputs.map(o => [o.name, o.size]), [
    ['中文 数据.bin.part0001of0003', MiB], ['中文 数据.bin.part0002of0003', MiB], ['中文 数据.bin.part0003of0003', 37],
  ])
  await assert.rejects(run('merge', [{ saved: 0 },{ saved: 1 }]), /缺失/)
  await assert.rejects(run('merge', [{ saved: 1 },{ saved: 0 },{ saved: 0 }]), /重复/)
  await assert.rejects(run('merge', [{ saved: 1 },{ saved: 0 },other]), /混入/)
  await assert.rejects(run('merge', [{ saved: 1 },{ saved: 0 },text('中文 数据.bin.part0003of0003','')]), /大小异常/)
  const result = await run('merge', [{ saved: 2 }, { saved: 1 }, { saved: 0 }])
  assert.equal(result.outputs[0].hash, hash(raw))
  assert.equal(result.outputs[0].name, '合并_中文 数据.bin')
  const order = await run('merge', [other, file], { name: '整合 文字.txt' })
  assert.equal(data(order.outputs[0]).toString(), other.content + file.content)
  await assert.rejects(run('merge', [text('x.001', 'a'), text('x.003', 'b')]), /缺失/)
  const legacy=await run('merge',[text('旧版.002','b'),text('旧版.001','a')])
  assert.equal(data(legacy.outputs[0]).toString(),'ab')
  assert.match(legacy.summary,/未记录总数/)
  const rawJoin=await run('merge',[text('旧版.002','b'),text('另一个.txt','a')],{sort:false})
  assert.equal(data(rawJoin.outputs[0]).toString(),'ba')
  await assert.rejects(run('merge',[file]),/至少选择两个/)
  await run('split',[file])
  const single=await run('merge',[{saved:0}])
  assert.equal(data(single.outputs[0]).toString(),file.content)
  await assert.rejects(run('split', [text('空', '')]), /非空/)
  await assert.rejects(run('split', [{ name: '多 份.bin', virtual: 65 * MiB }], { size: 1 }), /64/)
})

test('file.rename · 文件名保护、编号、扩展名和原件无损', async () => {
  const first = text('文件_001.txt', 'A')
  const result = await run('rename', [first, file, other])
  assert.deepEqual(result.outputs.map(o => o.name), ['文件_001 (2).txt', '文件_002.txt', '文件_003.md'])
  assert.deepEqual(result.outputs.map(o => o.hash), [hash('A'), hash(file.content), hash(other.content)])
  const keep = await run('rename', [file], { prefix: '研究/记录_', keep: true, start: 9 })
  assert.equal(keep.outputs[0].name, '研究_记录_009_中文 空格.txt')
})

test('file.grep · 不同编码、混合换行、按字面搜索、区分大小写、摘要和结果上限', async () => {
  const files = [file, text('文本 2.md', '第一行\r\n看明天见\r第三行'), binary('旧式 文本.txt', Buffer.from('c3f7ccecbcfb', 'hex')),
    binary('双字节.txt', Buffer.from('\ufeff1\n明天见', 'utf16le'))]
  const result = await run('grep', files, { query: '明天见' })
  assert.deepEqual(result.table.rows.map(row => row.slice(0, 2)), [[file.name, 1], ['文本 2.md', 2], ['旧式 文本.txt', 1], ['双字节.txt', 2]])
  const query = 'x[2].*+?^${}()|\\'
  const literal = await run('grep', [text('日 志.log', 'z'.repeat(200) + query + '\ny')], { query })
  assert.equal(literal.table.rows.length, 1)
  assert.ok(literal.table.rows[0][2].startsWith('…'))
  assert.equal((await run('grep', [file], { query: 'SUPER' })).table.rows.length, 1)
  assert.equal((await run('grep', [file], { query: 'SUPER', matchCase: true })).table.rows.length, 0)
  assert.match((await run('grep', files, { query: '明天见', limit: 1 })).summary, /前 1 条/)
  await assert.rejects(run('grep', [text('二进制.txt', 'x\0y')], { query: 'y' }), /空字符/)
  await assert.rejects(run('grep', [file], { query: '\nA' }), /单行/)
})

test('file.large · 只访问元数据，跨扩展名汇总和筛选', async () => {
  const files = [{ name: '一个 大文件.MP4', virtual: 1024 ** 3 }, { name: '压缩包.zip', virtual: MiB }, { name: '视频.mp4', virtual: 2 * MiB }]
  const ranked = await run('large', files, { minMiB: 1.5 })
  assert.deepEqual(ranked.table.rows.map(row => row[0]), ['一个 大文件.MP4', '视频.mp4'])
  const result = await run('large', files, { mode: 'ext' })
  assert.deepEqual(result.table.rows[0].slice(0, 4), ['mp4', 2, '1.00 GB', 1026 * MiB])
  assert.equal(result.table.rows[1][0], 'zip')
})

test('system.clipboard · 文本、PDF 断行、空白、大小写和引用', async () => {
  for (const [mode, input, expected] of [
    ['plain', 'Hello\n', 'Hello\n'], ['join', '你好，\n世界。\n\nThis is\na paragraph.', '你好，世界。\n\nThis is a paragraph.'],
    ['clean', '  A\t\tB　C  ', 'A B C'], ['upper', 'Ab', 'AB'], ['lower', 'Ab', 'ab'], ['quote', 'a\nb', '> a\n> b'],
  ]) assert.equal((await run('system.clipboard', [], { mode }, { text: input })).text, expected)
})

test('文件与剪贴板 · 超限在读取前停止，取消后可重试', async () => {
  for (const [id, size, name, options] of [
    ['hash', 33, '大文件.bin', {}], ['split', 257, '文件.bin', {}], ['rename', 33, '文件.bin', {}],
    ['grep', 3, '文件.txt', { query: 'a' }], ['zip', 29, '文件.bin', {}], ['unzip', 33, '压缩.zip', {}],
  ]) await assert.rejects(run(id, [{ name, virtual: size * MiB }], options), /MB/)
  await assert.rejects(run('hash', [file], {}, { before: true }), /AbortError|aborted/)
  await assert.rejects(run('zip', [{ name: '预览 测试.bin', size: 2 * MiB }], {}, { abort: .2 }), /AbortError|aborted/)
  const packed = zip({ '预览 测试.bin': Buffer.alloc(2 * MiB, 33) })
  await assert.rejects(run('unzip', [binary('压缩包.zip', packed)], {}, { abort: .25 }), /AbortError|aborted/)
  const again = await run('unzip', [binary('压缩包.zip', packed)])
  assert.equal(again.outputs[0].size, 2 * MiB)
  await assert.rejects(run('system.clipboard', [], {}, { before: true, text: '已取消' }), /AbortError|aborted/)
})

test('大文件实测 · 28 MB 分块压缩、32 MB 解压和摘要上限、跨包总量约束', async () => {
  const large = await run('zip', [{ name: '大 测试.bin', size: 28 * MiB }])
  assert.ok(large.outputs[0].size < 256000)
  const restored = await run('unzip', [{ saved: 0 }])
  assert.equal(restored.outputs[0].hash, hash(Buffer.alloc(28 * MiB)))
  const max = zip({ '上限.bin': Buffer.alloc(32 * MiB, 80) })
  const archive = binary('上限 文件.zip', max)
  const bytes = await run('unzip', [archive])
  assert.equal(bytes.outputs[0].size, 32 * MiB)
  const value = await run('hash', [{ saved: 0 }])
  assert.equal(value.table.rows[0][2], hash(Buffer.alloc(32 * MiB, 80)))
  await assert.rejects(run('unzip', [archive, binary('多一个字节.zip', zip({ '多.bin': 'a' }))]), /展开体积/)
})

test('文件分片 · 手机与 Windows 双向交换，乱序选入后逐字节还原',async()=>{
  const {default:plugins}=await tsImport('../src/plugins/files/transform.ts',import.meta.url)
  const {execute}=await tsImport('./harness.ts',import.meta.url)
  const temp=resolve(tmpdir())
  const scratch=await mkdtemp(join(temp,'super-slime 双端分片 '))
  const desktop=async(id,files,options={})=>execute(plugins.find(p=>p.id===id),{
    files,options,engines:{},dir:await mkdtemp(join(scratch,'本地 输出 '))
  })
  try{
    const source=Buffer.alloc(2*MiB+449)
    for(let n=0;n<source.length;n++)source[n]=(n*47+(n>>>13))&255
    const original=join(scratch,'原件 中文.bin')
    await writeFile(original,source)
    const split=await desktop('file.split',[original],{partMiB:1})
    const fromPC=await Promise.all(split.files.map(async path=>binary(basename(path),await readFile(path))))
    const phone=await run('merge',[fromPC[2],fromPC[0],fromPC[1]],{},{capture:true})
    assert.deepEqual(data(phone.outputs[0]),source)
    const fromPhone=await run('split',[binary('来自 手机.bin',source)],{size:1},{capture:true})
    const inputs=await Promise.all(fromPhone.outputs.map(async entry=>{
      const f=join(scratch,entry.name)
      await writeFile(f,data(entry),{flag:'wx'})
      return f
    }))
    const merged=await desktop('file.merge',inputs.reverse())
    assert.equal(basename(merged.files[0]),'来自 手机.bin')
    assert.deepEqual(await readFile(merged.files[0]),source)
    assert.deepEqual(await readFile(original),source)
  }finally{
    assert.equal(dirname(scratch),temp)
    assert.ok(basename(scratch).startsWith('super-slime 双端分片 '))
    await rm(scratch,{recursive:true,maxRetries:3})
  }
})
