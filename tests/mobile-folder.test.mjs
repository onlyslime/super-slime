/** Offline Android directory bridge and ZIP index tests. No real user folders. */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))
const base = 'https://appassets.androidplatform.net/'
let browser, context, script
const errors = []
before(async () => {
  assert.ok(edge)
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import folder from './mobile/plugins/folder.ts'
      import { large } from './mobile/plugins/files/search.ts'
      import { search } from './mobile/plugins/files/organize.ts'
      export default [...folder, large, search]` },
    platform: 'browser', target: 'chrome120', format: 'iife',
    bundle: true, minify: true, write: false, charset: 'utf8', globalName: 'FolderTools',
  })
  script = result.outputFiles[0].text
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    permissions: [], isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === base) return route.fulfill({
      contentType: 'text/html;charset=utf-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'" },
      body: '<meta name="viewport" content="width=device-width"><title>本地目录分析</title>',
    })
    if (url === base + 'tools.js') return route.fulfill({ contentType: 'text/javascript;charset=utf-8', body: script })
    errors.push(url)
    return route.abort()
  })
  console.log('folder plugins', browser.version(), Buffer.byteLength(script), 'gzip', gzipSync(script).length)
})

after(async () => {
  try { assert.deepEqual(errors, []) }
  finally { await context?.close(); await browser?.close() }
})


const MB = 1024 ** 2
const encoder = value => Buffer.from(value)
const zip = (data, level = 1) => Buffer.from(zipSync(data, { level })).toString('base64')
const payload = {
  items: [
    [-1, '资料 甲', true, null], [-1, '资料 乙', true, null], [-1, '空目录', true, null],
    [-1, '索引.txt', false, 16], [0, '笔记.md', false, 512], [0, '附录', true, null],
    [5, '清单.csv', false, 256], [1, '无大小.jpg', false, null], [1, '空白.txt', false, 0],
  ],
  warnings: [],
}

async function client(t, native = true) {
  const page = await context.newPage()
  t.after(() => page.close())
  page.on('pageerror', ex => errors.push(ex.message))
  page.on('download', () => errors.push('不应自动下载'))
  await page.goto(base)
  await page.evaluate(({ native, result }) => {
    window.log = []
    window.result = result
    window.mode = 'ok'
    window.emit = (id, state, data = '') => window.dispatchEvent(new CustomEvent('super-slime-folder', { detail: { id, state, data } }))
    const forbidden = () => { throw new Error('不应请求额外权限或保存') }
    window.showDirectoryPicker = window.showOpenFilePicker = window.showSaveFilePicker = forbidden
    if (native) window.SuperSlimeAndroid = {
      saveBase64: forbidden, copyText: forbidden,
      startFolderScan(id, depth, limit) {
        window.log.push(['start', id, depth, limit])
        if (window.mode === 'busy') return false
        if (window.mode === 'throw') throw Error('private-provider-id')
        setTimeout(() => {
          window.emit('stale', 'error', 'private-provider-id')
          window.emit(id, 'progress', '0')
          if (window.mode === 'cancel') return window.emit(id, 'cancelled')
          if (window.mode === 'deny') return window.emit(id, 'error', 'denied')
          if (window.mode === 'timeout') return window.emit(id, 'error', 'timeout')
          if (window.mode === 'exit') return window.emit(id, 'error', 'paused')
          if (window.mode === 'provider') return window.emit(id, 'error', 'private-provider-id')
          if (window.mode === 'waiting') return
          window.emit(id, 'progress', String(Math.min(limit, 500)))
          window.emit(id, 'done', JSON.stringify(window.result))
          window.emit(id, 'done', 'stale')
        }, 2)
        return true
      },
      cancelFolderScan(id) { window.log.push(['cancel', id]); return true },
    }
  }, { native, result: payload })
  await page.addScriptTag({ url: base + 'tools.js' })
  const registry = await page.evaluate(() => FolderTools.default.map(t => [t.id, t.input, t.minFiles, t.maxFiles, t.extensions]))
  assert.deepEqual(registry.sort(), [
    ...['file.large', 'file.search'].map(id => [id, 'files', native ? 0 : 1, 256, undefined]),
    ...['file.space', 'file.tree'].map(id => [id, 'files', native ? 0 : 1, 1, ['zip']]),
  ])
  assert.deepEqual(await page.evaluate(() => window.log), [])
  return page
}

async function run(page, id, options = {}, settings = {}) {
  return page.evaluate(async ({ id, options, settings }) => {
    const tool = FolderTools.default.find(t => t.id === 'file.' + id)
    const controller = new AbortController(), progress = []
    const files = (settings.files ?? []).map(([name, size]) => {
      const sample = new File([], name)
      const forbidden = () => { throw Error('不允许读取文件内容或父目录') }
      sample.slice = sample.text = sample.arrayBuffer = sample.stream = sample.bytes = forbidden
      Object.defineProperties(sample, { size: { value: size }, webkitRelativePath: { get: forbidden } })
      return sample
    })
    let bytes = 0
    if (settings.zip !== undefined) {
      const raw = Uint8Array.from(atob(settings.zip), c => c.charCodeAt(0))
      const sample = new File([raw], settings.name || '中文 目录.zip')
      const slice = sample.slice.bind(sample)
      sample.slice = (start, end) => {
        bytes += end - start
        return slice(start, end)
      }
      sample.text = sample.arrayBuffer = sample.stream = () => { throw Error('禁止整包加载') }
      if (settings.size) Object.defineProperty(sample, 'size', { value: settings.size })
      files.push(sample)
      if (settings.multiple) files.push(sample)
    }
    if (settings.before) controller.abort()
    if (settings.mode) window.mode = settings.mode
    if (settings.result) window.result = settings.result
    let timer
    if (settings.timer) timer = setTimeout(() => controller.abort(), settings.timer)
    try {
      const result = await tool.run({
        text: '', files, options, signal: controller.signal,
        progress(fraction) {
          if (!Number.isFinite(fraction) || fraction < (progress.at(-1) ?? 0) || fraction > 1) throw Error('进度错误')
          progress.push(fraction)
          if (fraction >= settings.abort) controller.abort()
        },
      })
      if (progress[0] !== 0 || progress.at(-1) !== 1) throw Error('进度不完整')
      if (result.outputs || result.html) throw Error('结果应由现有表格与文本操作区保存')
      return { ...result, progress, bytes }
    } finally { clearTimeout(timer) }
  }, { id, options, settings })
}

test('Android 本机目录只在用户触发后选择，统计一级目录、根层文件、空目录和未知大小', async t => {
  const page = await client(t)
  const result = await run(page, 'space')
  const log = await page.evaluate(() => window.log)
  assert.equal(log.length, 1)
  assert.equal(log[0][0], 'start')
  assert.match(log[0][1], /^[a-f\d-]{36}$/i)
  assert.deepEqual(log[0].slice(2), [4, 1000])
  assert.equal(result.table.rows.length, 4)
  assert.ok(result.table.rows.find(row => row[0] === '资料 甲/').includes(768))
  assert.ok(result.table.rows.find(row => row[0] === '资料 乙/').includes(2))
  assert.ok(result.table.rows.some(row => row[0] === '空目录/'))
  assert.ok(result.table.rows.some(row => row[0] === '本层散放文件' && row.includes(16)))
  assert.match(result.summary, /784 B/)
  assert.match(result.summary, /未知/)
  assert.doesNotMatch(JSON.stringify(result), /content:|primary:|private-provider/)
})

test('Android 目录树保留中文层次、零字节和未知值，可只显示目录，部分结果必须明确提示', async t => {
  const page = await client(t)
  const result = await run(page, 'tree', { sizes: true })
  assert.match(result.text, /资料 甲\/[\s\S]*附录\/[\s\S]*清单\.csv.*256 B/)
  assert.match(result.text, /无大小\.jpg.*未知/)
  assert.match(result.text, /空白\.txt.*0 B/)
  assert.ok(result.text.includes('├─ ') && result.text.includes('└─ '))
  const directories = await run(page, 'tree', { folders: true })
  assert.match(directories.text, /附录\//)
  assert.doesNotMatch(directories.text, /\.csv|\.txt|\.md|\.jpg/)
  const partial = { ...payload, warnings: ['depth', 'limit', 'duplicate', 'unreadable', 'pending'] }
  const truncated = await run(page, 'tree', {}, { result: partial })
  assert.match(truncated.summary, /部分|不完整/)
  assert.match(truncated.text, /深度/)
  assert.match(truncated.text, /重复/)
  assert.match(truncated.text, /读取|失败/)
  const subtotal = await run(page, 'space', {}, { result: partial })
  assert.match(subtotal.summary, /部分|不完整/)
})

for (const native of [true, false]) test((native ? 'Android' : 'HTML') + ' 选择 ZIP 时不启用原生选择器，空间与目录树按标称大小计算', async t => {
  const page = await client(t, native)
  const files = {
    '资料 甲/笔记.md': encoder('中文 测试'),
    '资料 甲/二级/报告.txt': encoder('0123456'),
    '空目录/': new Uint8Array(),
    '根.txt': encoder('A'),
  }
  const input = { zip: zip(files), name: '目录 结构.ZIP' }
  const result = await run(page, 'tree', { sizes: true }, input)
  assert.match(result.text, /^ZIP 根目录\/\r\n/)
  assert.match(result.text, /资料 甲\/[\s\S]*二级\/[\s\S]*报告\.txt.*7 B/)
  assert.match(result.text, /空目录\//)
  assert.match(result.text, /笔记\.md.*13 B/)
  assert.doesNotMatch(result.text, /0123456|中文 测试/)
  assert.equal(result.text.split('\r\n').length, 7)
  const groups = await run(page, 'space', {}, input)
  assert.match(groups.summary, /ZIP 标称大小.*3 个文件.*21 B/)
  assert.deepEqual(groups.table.rows[0], ['资料 甲/', 2, '20 B', 0, 20, '95.24%'])
  assert.deepEqual(groups.table.rows[1], ['本层散放文件', 1, '1 B', 0, 1, '4.76%'])
  assert.deepEqual(groups.table.rows[2], ['空目录/', 0, '0 B', 0, 0, '0.00%'])
  const shallow = await run(page, 'tree', { depth: 2 }, input)
  assert.match(shallow.text, /部分结果.*深度/)
  assert.doesNotMatch(shallow.text, /报告/)
  const partial = await run(page, 'space', { limit: 2 }, input)
  assert.deepEqual(partial.table.rows, [['资料 甲/', 1, '13 B', 0, 13, '100.00%', '部分结果']])
  assert.match(partial.summary, /条目上限/)
  assert.deepEqual((await run(page, 'space', {}, { zip: zip({}) })).table.rows, [])
  assert.equal((await run(page, 'tree', {}, { zip: zip({}) })).text, 'ZIP 根目录/')
  assert.deepEqual(await page.evaluate(() => window.log), [])
  if (!native) await assert.rejects(run(page, 'tree'), /请选择 1 个文件/)
})

test('ZIP 仅检查目录及文件头，不整包读取、解压或校验正文，支持可取消的分段处理', async t => {
  const page = await client(t, false)
  const raw = Buffer.from(zip({ '资源/大文件.bin': Buffer.alloc(512 * 1024) }, 0), 'base64')
  raw[1780] ^= 0xff
  const input = { zip: raw.toString('base64') }
  const result = await run(page, 'tree', { sizes: true }, input)
  assert.match(result.text, /大文件\.bin.*512\.00 KiB/)
  assert.ok(result.bytes > 65557 && result.bytes < 70000)
  for (const abort of [0, .05, .55, .9]) {
    await assert.rejects(run(page, 'space', {}, { ...input, abort }), /AbortError|aborted/i)
  }
  const many = zip(Object.fromEntries(Array.from({ length: 64 }, (_, i) => ['图集 ' + i + '/说明.txt', encoder('1')])))
  assert.equal((await run(page, 'space', {}, { zip: many })).table.rows.length, 64)
  await assert.rejects(run(page, 'tree', {}, { zip: many, abort: .64 }), /AbortError|aborted/i)
})

test('ZIP 来源拒绝损坏、超限、多选、加密、冲突及非法路径，不回退到本机选择器', async t => {
  const page = await client(t)
  const file = encoder('A')
  const ordinary = zip({ 'foo.txt': file })
  const encrypted = Buffer.from(ordinary, 'base64')
  encrypted.writeUInt16LE(1, encrypted.indexOf(Buffer.from('504b0102', 'hex')) + 8)
  const entries = (count, suffix) => Object.fromEntries(Array.from({ length: count }, (_, i) => [String(i) + suffix, new Uint8Array()]))
  for (const [settings, expected] of [
    [{ name: 'foo.txt', zip: ordinary }, /不支持的文件格式/],
    [{ zip: ordinary, multiple: true }, /请选择/],
    [{ zip: ordinary, size: 32 * MB + 1 }, /32 MB/],
    [{ zip: 'AA==' }, /有效的 ZIP/],
    [{ zip: encrypted.toString('base64') }, /加密/],
    [{ zip: zip({ '../foo': file }) }, /不安全.*已停止分析/],
    [{ zip: zip({ 'A/file': file, 'a': file }) }, /冲突/],
    [{ zip: zip({ ['层/'.repeat(12) + '文件']: file }) }, /层级/],
    [{ zip: zip(entries(65, '.txt')) }, /目录最多包含 64/],
    [{ zip: zip(entries(129, '/')) }, /128/],
  ]) await assert.rejects(run(page, 'space', {}, settings), expected)
  assert.deepEqual(await page.evaluate(() => window.log), [])
})

test('Android 限额与参数在启动前检查，错误代码及取消不会显示原生 URI 或异常详情', async t => {
  const page = await client(t)
  for (const values of [{ limit: 0 }, { limit: 1001 }, { depth: 1.5 }, { depth: 9 }, { folders: 'yes' }, { sizes: 1 }]) {
    await assert.rejects(run(page, 'tree', values), /请检查/)
  }
  await assert.rejects(run(page, 'space', {}, { before: true }), /AbortError|aborted/i)
  await assert.rejects(run(page, 'space', {}, { abort: .02 }), /AbortError|aborted/i)
  assert.deepEqual(await page.evaluate(() => window.log), [])
  for (const [mode, expected] of [
    ['busy', /另一个文件操作/], ['throw', /选择器不可用/], ['cancel', /已取消/],
    ['deny', /本机存储/], ['timeout', /超时/], ['exit', /离开前台/], ['provider', /无法读取/],
  ]) {
    await assert.rejects(run(page, 'tree', {}, { mode }), ex => {
      assert.match(ex.message, expected)
      assert.doesNotMatch(ex.message, /private-provider-id|content:/)
      return true
    })
  }
  assert.match((await run(page, 'tree', {}, { mode: 'ok' })).text, /笔记/)
})

test('Android 取消排队中的旧任务，仅中止对应 UUID，迟到事件不影响下一次选择', async t => {
  const page = await client(t)
  for (const settings of [{ mode: 'waiting', timer: 40 }, { mode: 'ok', abort: .1 }]) {
    await assert.rejects(run(page, 'space', {}, settings), /AbortError|aborted/i)
    const [start, stop] = await page.evaluate(() => window.log.slice(-2))
    assert.equal(start[0], 'start')
    assert.deepEqual(stop, ['cancel', start[1]])
    await page.evaluate(id => window.emit(id, 'done', 'invalid'), start[1])
  }
  const result = await run(page, 'tree', { depth: 8, limit: 16 }, { mode: 'ok' })
  assert.match(result.text, /无大小/)
  assert.deepEqual(await page.evaluate(() => window.log.at(-1).slice(2)), [8, 16])
})

test('Android 格式错误、超量数据、循环引用和异常名称均阻止输出', async t => {
  const page = await client(t)
  const sample = [-1, '文件', false, 0]
  const row = items => ({ warnings: [], items })
  const errors = [
    [{ warnings: ['__proto__'], items: [] }], [{ warnings: [], items: {} }], [row('A'.repeat(98304))],
    [row([[0, '目录', true, null]])], [row([sample, [0, '子项', false, null]])],
    [row([[-1, '名', true, 1]])], [row([[-1, '名', false, -1]])],
    [row([[-1, '名', false, Number.MAX_SAFE_INTEGER + 1]])],
    [row([sample, sample]), { limit: 1 }],
    [payload, { depth: 2 }],
    ...['.', '..', '/', '目录\\文件', '原始\n伪造', 'a\u202Eexe', '\uD800', '太'.repeat(256)].map(name => [
      row([[-1, name, false, 1]]),
    ]),
  ]
  for (const [result, options] of errors) {
    await assert.rejects(run(page, 'space', options, { result }), /目录返回的数据无效/)
  }
  const log = await page.evaluate(() => window.log)
  assert.equal(log.length, 2 * errors.length)
  for (let i = 0; i < log.length; i += 2) assert.deepEqual(log[i + 1], ['cancel', log[i][1]])
})

test('Android 空目录、全部未知、超安全整数累计和 1,000 个条目的显示', async t => {
  const page = await client(t)
  const sample = items => ({ result: { warnings: [], items } })
  const empty = await run(page, 'space', {}, sample([]))
  assert.equal(empty.table.rows.length, 0)
  assert.match(empty.summary, /0 个文件/)
  const missing = await run(page, 'space', {}, sample([[-1, '未知.bin', false, null]]))
  assert.deepEqual(missing.table.rows, [['本层散放文件', 1, '未知', 1, null, '—']])
  assert.match(missing.summary, /全部未知/)
  const huge = await run(page, 'space', {}, sample([
    [-1, '文件甲', false, Number.MAX_SAFE_INTEGER], [-1, '文件乙', false, Number.MAX_SAFE_INTEGER],
  ]))
  assert.equal(huge.table.rows[0][4], '18014398509481982')
  const many = Array.from({ length: 1000 }, (_, i) => [-1, '图 ' + (1000 - i) + '.png', false, i])
  const tree = await run(page, 'tree', {}, sample(many))
  assert.equal(tree.text.split('\r\n').length, 1001)
  assert.match(tree.text, /├─ 图 1\.png\r\n├─ 图 2\.png/)
  assert.match(tree.text, /└─ 图 1000\.png$/)
  const space = await run(page, 'space', {}, sample(many))
  assert.equal(space.table.rows[0][4], 499500)
})

test('搜索和大文件分析保留手选文件模式，含 ZIP 时不展开也不启动目录选择', async t => {
  const files = [['样本 甲.zip', MB], ['样本 甲.zip', 0], ['说明.txt', 512]]
  for (const native of [true, false]) {
    const page = await client(t, native)
    const found = await run(page, 'search', { ext: 'zip', sort: 'size' }, { files })
    assert.equal(found.table.rows.length, 2)
    assert.ok(found.table.columns.includes('修改月份'))
    assert.deepEqual(found.table.rows[0].slice(0, 4), [1, '样本 甲.zip', '1.00 MB', MB])
    const large = await run(page, 'large', { mode: 'ext' }, { files })
    assert.deepEqual(large.table.rows[0].slice(0, 4), ['zip', 2, '1.00 MB', MB])
    for (const id of ['search', 'large']) {
      await assert.rejects(run(page, id, {}, { files: Array(257).fill(['文件', 32]) }), /256/)
      await assert.rejects(run(page, id, {}, { files: [['坏文件', -1]] }), /读取文件大小/)
      await assert.rejects(run(page, id, {}, { before: true }), /AbortError|aborted/i)
      if (!native) await assert.rejects(run(page, id), /选择 1/)
    }
    const selection = native ? {} : { files }
    await assert.rejects(run(page, 'search', { minKiB: 8, maxKiB: 1 }, selection), /最大体积/)
    await assert.rejects(run(page, 'search', { ext: '../' }, selection), /扩展名/)
    await assert.rejects(run(page, 'large', { limit: 257 }, selection), /最多显示/)
    assert.deepEqual(await page.evaluate(() => window.log), [])
  }
})

const directoryRows = {
  items: [
    [-1, '合同 甲', true, null], [-1, '合同 乙', true, null], [-1, '根目录文件.txt', false, 0],
    [0, '资料', true, null], [1, '汇总 ２.PDF', false, null], [3, '汇总 ２.PDF', false, MB],
    [1, '备忘.pdf', false, MB / 2], [1, '预算.xlsx', false, MB * 2.5], [1, '.env', false, 0],
  ], warnings: ['depth', 'unreadable'],
}
test('本机目录搜索按文件名匹配，路径区分同名，未知大小排在零之后且按条件跳过', async t => {
  const page = await client(t)
  const first = await run(page, 'search', { query: '汇总 2', ext: 'pdf', sort: 'size' }, { result: directoryRows })
  assert.deepEqual(first.table.columns, ['序号', '相对路径', '大小', '字节数', '扩展名', '范围'])
  assert.deepEqual(first.table.rows, [
    [3, '合同 甲/资料/汇总 ２.PDF', '1.00 MB', MB, 'pdf', '部分结果'],
    [2, '合同 乙/汇总 ２.PDF', '未知', null, 'pdf', '部分结果'],
  ])
  assert.match(first.summary, /含 1 个大小未知的文件.*部分结果.*深度上限.*读取失败/)
  const all = await run(page, 'search', { sort: 'size' })
  assert.deepEqual(all.table.rows.map(r => r[3]), [MB * 2.5, MB, MB / 2, 0, 0, null])
  assert.deepEqual((await run(page, 'search', { query: '合同' })).table.rows, [])
  assert.equal((await run(page, 'search', { ext: '无扩展名' })).table.rows[0][1], '合同 乙/.env')
  const filtered = await run(page, 'search', { ext: '.pdf', minKiB: 512, maxKiB: 1024 })
  assert.match(filtered.summary, /2 份符合条件.*跳过 1 个大小未知的文件/)
  assert.deepEqual(filtered.table.rows.map(row => row[3]), [MB, MB / 2])
  assert.doesNotMatch(JSON.stringify(filtered), /content:|primary:|private-provider/)
})

test('大文件分析按已知合计计算百分比，分组、阈值与最终显示上限独立', async t => {
  const page = await client(t)
  const input = { result: directoryRows }
  const biggest = await run(page, 'large', { minMiB: 1, limit: 1 }, input)
  assert.deepEqual((await page.evaluate(() => window.log))[0].slice(2), [8, 1000])
  assert.equal(biggest.table.rows.length, 1)
  assert.deepEqual(biggest.table.rows[0].slice(0, 4), ['合同 乙/预算.xlsx', '2.50 MB', MB * 2.5, '62.50%'])
  assert.match(biggest.summary, /已知合计 4\.00 MB.*跳过 1 个大小未知的文件.*2 份符合条件.*仅列前 1 项.*部分结果/)
  const ext = await run(page, 'large', { mode: 'ext' })
  assert.deepEqual(ext.table.rows[1].slice(0, 5), ['pdf', 2, '1.50 MB', 1.5 * MB, '37.50%'])
  assert.match(ext.table.rows[1].at(-1), /部分结果.*仅统计已知大小/)
  assert.equal(ext.table.rows.find(row => row[0] === '无扩展名')[3], 0)
  const unknown = await run(page, 'large', {}, { result: { items: [[-1, '未知', false, null]], warnings: [] } })
  assert.match(unknown.summary, /大小全部未知/)
  assert.doesNotMatch(unknown.summary, /0 B/)
  assert.deepEqual(unknown.table.rows, [])
  const huge = await run(page, 'large', { mode: 'ext' }, { result: {
    items: Array(3).fill([-1, '图像.png', false, Number.MAX_SAFE_INTEGER]), warnings: [],
  } })
  assert.equal(huge.table.rows[0][3], (3n * BigInt(Number.MAX_SAFE_INTEGER)).toString())
  assert.equal(huge.table.rows[0][4], '100.00%')
})

test('目录最多检查 1,000 条，两工具排序后再截取结果并提示，零字节与空目录不混淆', async t => {
  const page = await client(t)
  const many = { items: Array.from({ length: 1000 }, (_, i) => [-1, '样本 ' + i + '.bin', false, i]), warnings: ['limit'] }
  for (const id of ['large', 'search']) {
    const options = id === 'large' ? { limit: 256 } : { sort: 'size' }
    const result = await run(page, id, options, { result: many })
    assert.equal(result.table.rows.length, 256)
    assert.ok(result.table.rows[0].includes('样本 999.bin'))
    assert.ok(result.table.rows.at(-1).includes('样本 744.bin'))
    assert.match(result.summary, /1000 份符合条件.*仅列前 256 项.*条目上限/)
    assert.match(result.table.rows[0].at(-1), /部分结果.*前 256 项/)
    const empty = await run(page, id, {}, { result: { items: [[-1, '空目录', true, null]], warnings: [] } })
    assert.deepEqual(empty.table.rows, [])
    const zero = await run(page, id, {}, { result: { items: [[-1, '零.txt', false, 0]], warnings: [] } })
    assert.equal(zero.table.rows.length, 1)
    assert.ok(zero.table.rows[0].includes('0 B'))
    await assert.rejects(run(page, id, {}, { result: { items: [...many.items, many.items[0]], warnings: [] } }), /返回的数据无效/)
    await assert.rejects(run(page, id, {}, { result: { items: [[-1, '../外部', false, 1]], warnings: [] } }), /返回的数据无效/)
    await assert.rejects(run(page, id, {}, { result: many, abort: .91 }), /aborted|AbortError/i)
  }
})

test('目录搜索和分析可在系统选择器、原生扫描和本机整理阶段取消，未授权时提示手选文件', async t => {
  const page = await client(t)
  for (const id of ['search', 'large']) {
    await assert.rejects(run(page, id, {}, { mode: 'cancel' }), /已取消/)
    await assert.rejects(run(page, id, {}, { mode: 'waiting', timer: 25 }), /aborted|AbortError/i)
    const [start, cancel] = await page.evaluate(() => window.log.slice(-2))
    assert.equal(start[0], 'start')
    assert.deepEqual(cancel, ['cancel', start[1]])
    await assert.rejects(run(page, id, {}, { mode: 'deny' }), /本机存储/)
    await assert.rejects(run(page, id, {}, { mode: 'throw' }), /手动选择文件/)
    await assert.rejects(run(page, id, {}, { mode: 'exit' }), /离开前台/)
    await assert.rejects(run(page, id, {}, { mode: 'ok', abort: .87 }), /aborted|AbortError/i)
    const retry = await run(page, id, {}, { mode: 'ok' })
    assert.ok(retry.table.rows.length > 0)
  }
})

// Exercise the real source UI in memory. No package build, APK, personal
// documents or persistent browser profile is needed for these assertions.
let ui
async function workstation(t, id, native, width, height) {
  if (!ui) ui = await build({
    entryPoints: ['mobile/app.tsx'], bundle: true, minify: true, charset: 'utf8',
    target: 'chrome120', platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, write: false, outdir: '.cache/mobile-folder-ui',
    loader: { '.svg': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' },
    plugins: [{ name: 'local-registry', setup(b) {
      b.onResolve({ filter: /^super-slime:mobile-/ }, arg => ({ path: arg.path, namespace: 'registry' }))
      b.onLoad({ namespace: 'registry', filter: /.*/ }, arg => ({
        resolveDir: process.cwd(), contents: arg.path.endsWith('index')
          ? 'export const assets={},builtinReader=null,version="test"'
          : `import folder from './mobile/plugins/folder.ts'
             import { large } from './mobile/plugins/files/search.ts'
             import { search } from './mobile/plugins/files/organize.ts'
             import { FileChartColumn, FolderSearch, FolderTree, ChartPie } from 'lucide-react'
             const tools = [...folder, large, search]
             export const tokens = Object.fromEntries(tools.map(t=>[t.id,[]]))
             export const icons = { FileChartColumn, FolderSearch, FolderTree, ChartPie }
             export default tools`,
      }))
    }}],
  })
  const page = await context.newPage()
  t.after(() => page.close())
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('download', () => errors.push('未经请求的下载'))
  await page.setViewportSize({ width, height })
  await page.route(base + 'workspace/*', async route => {
    const name = route.request().url().split('/').at(-1)
    if (name === 'index.html') return route.fulfill({
      contentType: 'text/html;charset=utf-8',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:" },
      body: '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>',
    })
    const entry = ui.outputFiles.find(item => item.path.endsWith(name))
    if (!entry) { errors.push('意外请求 ' + name); return route.abort() }
    return route.fulfill({
      contentType: name.endsWith('.js') ? 'text/javascript;charset=utf-8' : 'text/css;charset=utf-8', body: Buffer.from(entry.contents),
    })
  })
  await page.addInitScript(({ native, rows }) => {
    window.calls = []
    window.exported = []
    window.cancelled = []
    if (!native) return
    window.SuperSlimeAndroid = {
      startFolderScan(id, depth, limit) {
        window.calls.push([id, depth, limit])
        setTimeout(() => {
          const emit = (state, data) => dispatchEvent(new CustomEvent('super-slime-folder', { detail: { id, state, data } }))
          emit('progress', '5')
          if (!window.hold) emit('done', JSON.stringify(rows))
        }, 10)
        return true
      },
      cancelFolderScan(id) { window.cancelled.push(id); return true },
      saveBase64(name, type, encoded) {
        window.exported.push([name, type, encoded])
        setTimeout(() => dispatchEvent(new CustomEvent('super-slime-save', { detail: { ok: true } })), 5)
        return true
      },
    }
  }, { native, rows: directoryRows })
  await page.goto(base + 'workspace/index.html', { waitUntil: 'domcontentloaded', timeout: 20000 })
  await page.getByLabel('搜索工具').fill('file.' + id)
  await page.locator('[data-tool="file.' + id + '"] .entry-body').tap()
  await page.locator('.workspace .picker').waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls), [])
  return page
}

async function checkView(page, name) {
  if (name.endsWith('result')) await page.waitForFunction(() => {
    const row = document.querySelector('.output tbody tr')?.getBoundingClientRect()
    return row && row.bottom <= document.querySelector('.action-footer').getBoundingClientRect().top
  })
  const result = await page.evaluate(() => {
    const command = document.querySelector('.action-footer .primary').getBoundingClientRect()
    return {
      scroll: document.documentElement.scrollWidth, screen: innerWidth,
      commandVisible: command.top > 0 && command.bottom <= innerHeight + 1 && command.height >= 40,
    }
  })
  assert.equal(result.scroll, result.screen)
  assert.equal(result.commandVisible, true)
  if (process.env.SUPER_SLIME_FOLDER_CAPTURES === '1') {
    await page.screenshot({ path: '.cache/mobile-folder-ui/' + name + '.png', animations: 'disabled' })
  }
}

test('320×640 触屏 · 目录搜索需点击、CSV 另存回读，切换到单个文件后不触发系统选择', async t => {
  const page = await workstation(t, 'search', true, 320, 640)
  const command = page.locator('.action-footer .primary')
  assert.equal(await command.innerText(), '选择本机目录')
  assert.match(await page.locator('.picker').innerText(), /本机目录/)
  await checkView(page, 'search-home')
  await page.getByLabel('文件名包含').fill('汇总')
  await command.tap()
  await page.locator('.output table tbody tr').first().waitFor()
  assert.equal(await page.locator('.output table tbody tr').count(), 2)
  assert.match(await page.locator('.output').innerText(), /部分结果/)
  assert.equal(await command.innerText(), '重选本机目录')
  assert.deepEqual(await page.evaluate(() => window.exported), [])
  await checkView(page, 'search-result')
  await page.getByLabel('保存文本').tap()
  await page.waitForFunction(() => window.exported.length === 1)
  const [[name, type, encoded]] = await page.evaluate(() => window.exported)
  assert.equal(name, '快速文件搜索.csv')
  assert.equal(type, 'text/csv')
  const source = Buffer.from(encoded, 'base64').toString('utf8')
  assert.match(source, /相对路径.*范围/)
  assert.match(source, /合同 甲\/资料\/汇总 ２\.PDF.*1048576.*部分结果/)
  assert.match(source, /合同 乙\/汇总 ２\.PDF.*未知.*部分结果/)
  assert.doesNotMatch(source, /content:|primary:/)
  await page.locator('.workspace input[type=file]').first().setInputFiles({
    name: '手选 汇总.zip', mimeType: 'application/zip', buffer: Buffer.from('文本'),
  })
  await page.locator('.picked').waitFor()
  assert.equal(await command.innerText(), '开始处理')
  await command.tap()
  await page.locator('.output table tbody tr').first().waitFor()
  assert.match(await page.locator('.output table').innerText(), /手选 汇总\.zip/)
  assert.equal(await page.evaluate(() => window.calls.length), 1)
  await page.getByRole('button', { name: '清空', exact: true }).tap()
  assert.equal(await command.innerText(), '选择本机目录')
  assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /汇总|合同|\.zip|primary:/)
})

test('360×740 触屏 · 目录大文件排序和取消重试，浏览器无桥保留选择文件', async t => {
  const page = await workstation(t, 'large', true, 360, 740)
  const command = page.locator('.action-footer .primary')
  await page.getByLabel('最多显示项目').fill('1')
  await checkView(page, 'large-home')
  await page.evaluate(() => { window.hold = true })
  await command.tap()
  await page.waitForFunction(() => window.calls.length === 1)
  await page.locator('.job-progress button').tap()
  await page.waitForFunction(() => window.cancelled[0] === window.calls[0][0])
  await page.evaluate(() => { window.hold = false })
  await command.tap()
  await page.locator('.output table tbody tr').first().waitFor()
  assert.equal(await page.locator('.output table tbody tr').count(), 1)
  assert.match(await page.locator('.output table').innerText(), /预算\.xlsx.*62\.50%/s)
  assert.match(await page.locator('.output').innerText(), /跳过 1 个大小未知的文件.*仅列前 1 项/s)
  await checkView(page, 'large-result')
  const browserOnly = await workstation(t, 'large', false, 360, 740)
  assert.doesNotMatch(await browserOnly.locator('.workspace').innerText(), /本机目录/)
  await browserOnly.locator('.action-footer .primary').tap()
  assert.match(await browserOnly.getByRole('alert').innerText(), /至少选择 1 个文件/)
  assert.deepEqual(await browserOnly.evaluate(() => window.calls), [])
})
