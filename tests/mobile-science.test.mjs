/** Minified ESM modules loaded from an in-memory route. Offline Edge, no server or external fixtures. */
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import Workbook from 'exceljs/lib/doc/workbook.js' // independent Node-only round trip
import { zipSync, unzipSync } from 'fflate'

let browser, page, context, initialBytes
const errors = [], requests = [], loaded = new Set()
const origin = 'https://super-slime.test/'
const useUmd = process.env.SUPER_SLIME_TEST_SCIENCE_UMD === '1'
const prebuilt = {
  math: 'node_modules/mathjs/lib/browser/math.js',
  katex: 'node_modules/katex/dist/katex.min.js',
}
const proxy = {
  name: 'test-browser-exports',
  setup(builder) {
    builder.onResolve({ filter: /^(?:mathjs(?:\/number)?|katex)$/ }, args => ({
      namespace: 'prebuilt', path: args.path === 'katex' ? 'katex' : 'math',
    }))
    builder.onLoad({ filter: /.*/, namespace: 'prebuilt' }, ({ path }) => ({
      contents: path === 'katex' ? 'export default window.katex' :
        'export const { parse, isConstantNode, isSymbolNode, isOperatorNode, isFunctionNode, isParenthesisNode, factorial, mean, median, min, max, std, sum, quantileSeq, unit } = window.math',
    }))
  },
}
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(path => path && existsSync(path))

before(async () => {
  assert.ok(edge, '请安装 Edge，或指定 SUPER_SLIME_TEST_EDGE')
  const outdir = resolve('.cache/mobile-science/in-memory')
  const bundled = await build({
    entryPoints: ['mobile/plugins/science.ts'], bundle: true, minify: true, write: false,
    platform: 'browser', format: 'esm', target: 'chrome120', charset: 'utf8', splitting: true, outdir,
    chunkNames: 'chunks/[name]-[hash]', metafile: true, plugins: useUmd ? [proxy] : [],
  })
  for (const input of Object.keys(bundled.metafile.inputs)) {
    assert.doesNotMatch(input, /exceljs|@citation-js|yauzl|science\/(?:doi|xlsx|bibliography|dataset|shared)\.ts/)
  }
  const files = new Map(bundled.outputFiles.map(item => [origin + relative(outdir, item.path).replaceAll('\\', '/'), item.contents]))
  if (useUmd) {
    for (const [name, path] of Object.entries(prebuilt)) files.set(origin + name + '-browser.js', await readFile(path))
  }
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, async route => {
    const url = route.request().url()
    if (url === origin) return route.fulfill({
      contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1"><title>离线科研插件回归</title>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'" },
    })
    if (files.has(url)) {
      loaded.add(url)
      return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(files.get(url)) })
    }
    requests.push(url)
    return route.abort()
  })
  page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin)
  await page.evaluate(async () => {
    const tools = (await import('./science.js')).default
    window.tools = new Map(tools.map(tool => [tool.id, tool]))
    window.executed = new Set()
  })
  initialBytes = [...loaded].reduce((sum, url) => sum + files.get(url).length, 0)
  console.log('mobile-science', browser.version(), 'chunks', files.size, 'initial', initialBytes,
    'bytes', [...files.values()].reduce((n, b) => n + b.length, 0),
    'gzip', [...files.values()].reduce((n, b) => n + gzipSync(b).length, 0))
})

after(async () => {
  try {
    if (page) {
      assert.deepEqual(await page.evaluate(() => [...window.tools.keys()].filter(id => !window.executed.has(id))), [])
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
    }
  } finally {
    await context?.close()
    await browser?.close()
  }
})

async function run(id, args = {}) {
  if (useUmd) {
    const name = id === 'latex' ? 'katex' : ['unit', 'calculator', 'plot', 'stats'].includes(id) ? 'math' : ''
    const url = origin + name + '-browser.js'
    if (name && !loaded.has(url)) await page.addScriptTag({ url })
  }
  return page.evaluate(async ({ id, args: { files = [], text = '', options = {}, preAbort = false, abortAt } }) => {
    const tool = window.tools.get('science.' + id)
    const controller = new AbortController()
    if (preAbort) controller.abort()
    const progress = []
    const inputs = files.map(({ name, body, base64, size }) => new File([
      base64 ? Uint8Array.from(atob(base64), c => c.charCodeAt(0)) : body ?? new Uint8Array(size),
    ], name))
    const digest = async file => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).join(',')
    const before = await Promise.all(inputs.map(digest))
    const result = await tool.run({
      files: inputs, text, options, signal: controller.signal,
      progress(fraction) {
        if (!Number.isFinite(fraction) || fraction < (progress.at(-1) ?? 0) || fraction > 1) throw new Error('进度有误')
        progress.push(fraction)
        if (abortAt != null && fraction >= abortAt) controller.abort()
      },
    })
    if (progress[0] !== 0 || progress.at(-1) !== 1) throw new Error('进度不完整')
    const after = await Promise.all(inputs.map(digest))
    if (before.join('|') !== after.join('|')) throw new Error('源文件被修改')
    const outputs = await Promise.all((result.outputs ?? []).map(async ({ name, blob }) => {
      const row = { name, type: blob.type, size: blob.size }
      if (name.endsWith('.xlsx')) {
        row.base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error)
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.readAsDataURL(blob)
        })
      } else {
        row.body = await blob.text()
        row.bom = [...new Uint8Array(await blob.slice(0, 3).arrayBuffer())]
      }
      return row
    }))
    window.executed.add(tool.id)
    return { ...result, outputs }
  }, { id, args })
}

const file = (name, body) => ({ name, body })
const binary = (name, data) => ({ name, base64: Buffer.from(data).toString('base64') })
const csv = file('对照 实验.csv', '\ufeff组别,观测值,基准值,备注\r\n甲,1,10,"两行,\n文本"\r\n乙,2,20,\r\n丙,3,30,好\r\n丁,4,40,\r\n戊,,50,缺失\r\n己,未测,60,无\r\n')
const tsv = file('中文 空格.tsv', '组别\t观测值\t编号\n甲\t8\t001\n乙\t10\t002\n')
const json = file('大整数 数组.json', '[{"组别":"甲","值":1,"编号":9007199254740993},{"组别":"乙","值":2}]')

test('科研分块 · 入口轻量，数学、排版和 CSV 核心按需加载', async () => {
  assert.ok(initialBytes < 50_000)
  assert.ok([...loaded].every(url => !/katex-|expression-|math-|sync-|workbook-/.test(url)))
  assert.equal(await page.evaluate(() => window.tools.size), 9)
  const preview = await run('preview', { files: [json] })
  assert.deepEqual(preview.table.rows, [['甲', 1, '9007199254740993'], ['乙', 2, null]])
  assert.ok([...loaded].every(url => !/katex-|expression-|math-|sync-/.test(url)))
})

test('science.calculator · 逐行结果、实数限制、角度和超长表达式', async () => {
  const result = await run('calculator', { text: 'sqrt(3^2 + 4^2)\n5!\nsin(π/6)\n2^-3\n1%1e20' })
  assert.equal(result.text, '5\n120\n0.5\n0.125\n1')
  assert.deepEqual(result.table.rows.at(-1), ['1%1e20', '1'])
  assert.equal((await run('calculator', { text: 'sin(30)\natan2(1,1)', options: { angle: 'deg' } })).text, '0.5\n45')
  for (const text of ['x=1', '[1,2]', 'sqrt(-1)', '171!', 'ones(10000)', '1'.repeat(321), '1\n'.repeat(65)]) {
    await assert.rejects(run('calculator', { text }))
  }
  assert.ok([...loaded].some(url => /expression-/.test(url)))
  assert.ok([...loaded].every(url => !/katex-/.test(url)))
})

test('science.unit · 温度、存储、速度、隐藏字段和批量', async () => {
  assert.equal((await run('unit', { text: '0 100，-40', options: { group: 'temperature' } })).text, '32\n212\n-40')
  assert.equal((await run('unit', { text: '1', options: { group: 'storage', storageTo: 'MiB' } })).text, '1024')
  assert.equal((await run('unit', { text: '36', options: { group: 'speed', lengthFrom: '无效' } })).text, '10')
  assert.equal((await run('unit', { text: '1 2.5' })).text, '100\n250')
  await assert.rejects(run('unit', { text: '1 '.repeat(1001) }), /1000/)
  await assert.rejects(run('unit', { text: '1', options: { lengthTo: 'kg' } }), /目标单位/)
})

test('science.plot · 双曲线坐标、端点及定义域', async () => {
  const options = { xMin: -1.5, xMax: 1.5, points: 7 }
  const { chart } = await run('plot', { text: 'y=x^2\nf(x)=2x+1', options })
  assert.equal(chart.type, 'line')
  assert.deepEqual(chart.labels, ['-1.5', '-1', '-0.5', '0', '0.5', '1', '1.5'])
  assert.deepEqual(chart.series[0].values, [2.25, 1, .25, 0, .25, 1, 2.25])
  assert.deepEqual(chart.series[1].values, [-2, -1, 0, 1, 2, 3, 4])
  await assert.rejects(run('plot', { text: '1/x', options }), /x = 0/)
  await assert.rejects(run('plot', { text: 'x', options: { points: 2.5 } }), /采样点数/)
})

test('science.latex · KaTeX 本地排版、拒绝不完整语法和外部命令', async () => {
  const formula = '\\int_0^1 \\frac{1}{\\sqrt{2}}\\,dx'
  const result = await run('latex', { text: '$$' + formula + '$$' })
  assert.equal(result.latex, formula)
  assert.equal(result.text, formula)
  assert.ok([...loaded].some(url => /katex-/.test(url)))
  await assert.rejects(run('latex', { text: '\\sqrt{' }), /排版/)
  await assert.rejects(run('latex', { text: '\\href{x}{y}' }), /链接/)
  await assert.rejects(run('latex', { text: '\\newcommand{\\a}{a}' }), /自定义宏/)
})

test('science.preview · 中文空格文件名、换行引号、分页、GB18030 及 UTF-16', async () => {
  const first = await run('preview', { files: [csv], options: { limit: 1 } })
  assert.deepEqual(first.table.columns, ['组别', '观测值', '基准值', '备注'])
  assert.deepEqual(first.table.rows, [['甲', '1', '10', '两行,\n文本']])
  const next = await run('preview', { files: [csv], options: { start: 2, limit: 1 } })
  assert.deepEqual(next.table.rows, [['乙', '2', '20', '']])
  const utf16 = binary('多语言 编码.tsv', Buffer.from('\ufeff组别\t观测值\n甲\t3', 'utf16le'))
  assert.deepEqual((await run('preview', { files: [utf16] })).table.rows, [['甲', '3']])
  const gb = binary('中文 编码.csv', Buffer.from('d0d5c3fb2cb3c9bca80abcd72c33', 'hex'))
  assert.deepEqual((await run('preview', { files: [gb], options: { encoding: 'gb18030' } })).table.columns, ['姓名', '成绩'])
  await assert.rejects(run('preview', { files: [gb] }), /编码/)
  const noHeader = await run('preview', { files: [file('无 表头.csv', '甲;1\n乙;2')], options: { delimiter: ';', header: false } })
  assert.deepEqual(noHeader.table, { columns: ['列1', '列2'], rows: [['甲', '1'], ['乙', '2']] })
  await assert.rejects(run('preview', { files: [csv], options: { start: 99 } }), /超出/)
})

test('science.convert · 同名批量、JSON 回读、CSV 与 TSV 的公式防护', async () => {
  const converted = await run('convert', { files: [tsv, tsv], options: { format: 'json', numeric: true } })
  assert.deepEqual(converted.outputs.map(output => output.name), ['中文 空格_转换.json', '中文 空格_转换 (2).json'])
  for (const output of converted.outputs) {
    assert.equal(output.type.split(';')[0], 'application/json')
    assert.deepEqual(JSON.parse(output.body), [{ 组别: '甲', 观测值: 8, 编号: '001' }, { 组别: '乙', 观测值: 10, 编号: '002' }])
    assert.deepEqual((await run('preview', { files: [output] })).table.rows[0], ['甲', 8, '001'])
  }
  const terms = ['=1+1', '+A', '-A', '@A', ' \t=1', '＝1', '＋1', '－1', '＠1', '\t123']
  const rows = [...terms, '-2.56', '001', '中文,\n空格'].map(值 => ({ 值 }))
  for (const format of ['csv', 'tsv']) {
    const [output] = (await run('convert', { files: [file('公式 文字.json', JSON.stringify(rows))], options: { format } })).outputs
    assert.deepEqual(output.bom, [239, 187, 191])
    assert.equal(output.name, '公式 文字_转换.' + format)
    assert.equal(output.type.split(';')[0], format === 'csv' ? 'text/csv' : 'text/tab-separated-values')
    const preview = await run('preview', { files: [output] })
    assert.deepEqual(preview.table.rows.flat(), [...terms.map(value => "'" + value), '-2.56', '001', '中文,\n空格'])
  }
})

test('science.clean · 空行、首尾空格、键列去重、补空和编号保留', async () => {
  const original = file('空白 行.csv', '编号,名称,分数\n 001 , 甲 , 3 \n,,\n001,乙,4\n002,丙,\n')
  const result = await run('clean', { files: [original], options: { keys: '编号', fill: '未测', format: 'json', numeric: true } })
  assert.equal(result.summary, '保留 2 行 · 移除空行 1 · 去重 1 · 填空 1')
  assert.deepEqual(JSON.parse(result.outputs[0].body), [{ 编号: '001', 名称: '甲', 分数: 3 }, { 编号: '002', 名称: '丙', 分数: '未测' }])
  await assert.rejects(run('clean', { files: [original], options: { keys: '失效' } }), /找不到列/)
})

test('science.stats · 跨文件样本、总体统计、有效数、缺失与非数值', async () => {
  const sample = await run('stats', { files: [csv, tsv], options: { columns: '观测值' } })
  assert.equal(sample.table.columns[7], '样本标准差')
  assert.deepEqual(sample.table.rows[0].slice(0, 7), ['对照 实验.csv', '观测值', 4, 1, 1, 2.5, 2.5])
  assert.ok(Math.abs(sample.table.rows[0][7] - Math.sqrt(5 / 3)) < 1e-12)
  assert.deepEqual(sample.table.rows[0].slice(8), [1, 1.75, 3.25, 4, 10])
  assert.equal(sample.table.rows[1][5], 9)
  const population = await run('stats', { files: [tsv], options: { mode: 'population', columns: '2' } })
  assert.equal(population.table.columns[7], '总体标准差')
  assert.equal(population.table.rows[0][7], 1)
  await assert.rejects(run('stats', { files: [csv], options: { columns: '组别' } }), /没有可用数字/)
})

test('science.chart · 三种图表、行号横轴、缺失值和多系列', async () => {
  for (const type of ['bar', 'line', 'scatter']) {
    const { chart, summary } = await run('chart', { files: [csv], options: { type, y: '观测值，基准值' } })
    assert.equal(chart.type, type)
    assert.deepEqual(chart.labels, ['甲', '乙', '丙', '丁'])
    assert.deepEqual(chart.series, [{ name: '观测值', values: [1, 2, 3, 4] }, { name: '基准值', values: [10, 20, 30, 40] }])
    assert.match(summary, /跳过 2 行/)
  }
  const rows = await run('chart', { files: [csv], options: { start: 2, limit: 2, x: '0', y: '3' } })
  assert.deepEqual(rows.chart.labels, ['2', '3'])
  assert.deepEqual(rows.chart.series, [{ name: '基准值', values: [20, 30] }])
  await assert.rejects(run('chart', { files: [csv], options: { invalid: 'error', y: '2' } }), /第 5 行/)
})

test('表格限制 · 空文件、格式、批量、解码、宽表、超限行列及主动取消', async () => {
  for (const [input, regex] of [
    [file('空.csv', ''), /为空/],
    [file('表格.xls', '测试'), /仅支持/],
    [file('表格.xlsx', '测试'), /ZIP/],
    [file('损坏.csv', 'a,b\n1,"x'), /无法解析/],
    [file('嵌套.json', '[{"值":[123]}]'), /嵌套/],
    [file('过宽.csv', Array(81).fill('x').join(',')), /表格过大/],
    [file('过长.csv', 'a\n' + 'x\n'.repeat(5001)), /表格过大/],
    [file('单元格.csv', (Array(20).fill('x').join(',') + '\n').repeat(4001)), /表格过大/],
    [file('分隔符.csv', ','.repeat(160001)), /分隔符数量/],
    [{ name: '超大.csv', size: 2 * 1024 * 1024 + 1 }, /2 MB/],
  ]) await assert.rejects(run('preview', { files: [input] }), regex)
  await assert.rejects(run('convert', { files: Array(7).fill(csv) }), /6 个数据文件/)
  await assert.rejects(run('convert', { files: Array(5).fill({ name: '超大.csv', size: 2 * 1024 * 1024 }) }), /8 MB/)
  await assert.rejects(run('stats', { files: [csv, tsv], abortAt: .5 }), /AbortError|aborted/)
  await assert.rejects(run('clean', { files: [csv], preAbort: true }), /AbortError|aborted/)
  await assert.rejects(run('calculator', { text: '2\n3', abortAt: .5 }), /AbortError|aborted/)
})


async function excelFile(use1904 = false) {
  const book = new Workbook()
  book.properties.date1904 = use1904
  const hidden = book.addWorksheet('隐藏工作表', { state: 'hidden' })
  hidden.addRows([['标题'], ['备用']])
  const sheet = book.addWorksheet('实验 数据')
  sheet.addRows([
    ['组别', '测量值', '日期', '有效', '公式', '说明', '标签', '编号'],
    ['甲', 3, new Date('2025-07-01T00:00:00Z'), true, { formula: 'B2*2', result: 6 },
      { richText: [{ text: '含' }, { text: '格式' }] }, { text: '只读名称', hyperlink: 'https://example.invalid/not-visited' }, '001'],
    ['乙', 5, new Date('2025-07-02T14:32:15Z'), false, { formula: 'B3*2' }, { error: '#DIV/0!' }, null, '0002'],
  ])
  sheet.getCell('C3').numFmt = 'yyyy-mm-dd hh:mm:ss'
  return binary('中文 工作簿.xlsx', await book.xlsx.writeBuffer())
}

const bytesOf = output => Buffer.from(output.base64, 'base64')
function alter(book, operation) {
  const items = unzipSync(bytesOf(book))
  operation(items)
  return binary('受限 工作簿.xlsx', zipSync(items, { level: 1 }))
}

test('XLSX 预览 · 独立 ExcelJS 写入的多表、日期系统、缓存公式、富文本及链接标签', async () => {
  for (const mode of [false, true]) {
    const source = await excelFile(mode)
    const result = await run('preview', { files: [source] })
    assert.deepEqual(result.table.columns, ['组别', '测量值', '日期', '有效', '公式', '说明', '标签', '编号'])
    assert.deepEqual(result.table.rows, [
      ['甲', 3, '2025-07-01', true, 6, '含格式', '只读名称', '001'],
      ['乙', 5, '2025-07-02T14:32:15', false, '=B3*2', '#DIV/0!', null, '0002'],
    ])
    assert.match(result.summary, /实验 数据/)
    assert.match(result.summary, /公式无缓存/)
    const named = await run('preview', { files: [source], options: { sheet: '隐藏工作表' } })
    assert.deepEqual(named.table, { columns: ['标题'], rows: [['备用']] })
    await assert.rejects(run('preview', { files: [source], options: { sheet: '不存在' } }), /隐藏工作表/)
  }
})

test('XLSX 日期和空缺单元格 · 1900 历史兼容、时间、长整数和省略行', async () => {
  const book = new Workbook()
  const sheet = book.addWorksheet('时间')
  sheet.addRow(['日期', '时刻', '编号', '缺省', '百分比'])
  sheet.addRow([59, .25, '000123', null, .5])
  sheet.addRow([60, .5, '编号', null, .2])
  sheet.getRow(5).values = [61, .75, 'A', null, .3]
  for (const row of [2, 3, 5]) {
    sheet.getCell('A' + row).numFmt = 'yyyy-mm-dd'
    sheet.getCell('B' + row).numFmt = 'hh:mm:ss'
    sheet.getCell('E' + row).numFmt = '0.0%'
  }
  const source = binary('时刻.xlsx', await book.xlsx.writeBuffer())
  const displayed = await run('preview', { files: [source] })
  assert.deepEqual(displayed.table.rows, [
    ['1900-02-28', '06:00:00', '000123', null, .5],
    ['1900-02-29', '12:00:00', '编号', null, .2],
    [null, null, null, null, null],
    ['1900-03-01', '18:00:00', 'A', null, .3],
  ])
  const json = file('编号.json', '[{"ID":1234567890123456},{"ID":9007199254740993}]')
  const converted = await run('convert', { files: [json], options: { format: 'xlsx' } })
  const output = new Workbook()
  await output.xlsx.load(bytesOf(converted.outputs[0]))
  assert.equal(output.getWorksheet(1).getCell('A2').value, '1234567890123456')
  assert.equal(output.getWorksheet(1).getCell('A3').value, '9007199254740993')
})

test('XLSX 读取 · 转换、统计与绘图复用指定工作表，文本公式写入 CSV 时转义', async () => {
  const source = await excelFile()
  const converted = await run('convert', { files: [source], options: { format: 'csv' } })
  assert.deepEqual(converted.outputs[0].bom, [239, 187, 191])
  assert.match(converted.outputs[0].body, /'=B3\*2/)
  const stats = await run('stats', { files: [source], options: { columns: '测量值' } })
  assert.deepEqual(stats.table.rows[0].slice(1, 7), ['测量值', 2, 0, 0, 4, 4])
  const chart = await run('chart', { files: [source], options: { x: '组别', y: '测量值' } })
  assert.deepEqual(chart.chart.labels, ['甲', '乙'])
  assert.deepEqual(chart.chart.series, [{ name: '测量值', values: [3, 5] }])
  const json = await run('convert', { files: [source], options: { format: 'json', sheet: '隐藏工作表' } })
  assert.deepEqual(JSON.parse(json.outputs[0].body), [{ 标题: '备用' }])
})

test('XLSX 写出 · 同名批量、混合类型、文本公式、标题样式与独立 ExcelJS 回读', async () => {
  const values = [
    { 编号: '001', 测量值: 1.5, 复选: false, 文字: ' =A1+1' },
    { 编号: '9007199254740993', 测量值: -3, 复选: true, 文字: '=A1' },
    { 编号: '003', 测量值: null, 复选: true, 文字: ' 甲 & <乙>\n😀 ' },
  ]
  const source = file('导出 表格.json', JSON.stringify(values))
  const generated = await run('convert', { files: [source, source], options: { format: 'xlsx' } })
  assert.deepEqual(generated.outputs.map(o => o.name), ['导出 表格_转换.xlsx', '导出 表格_转换 (2).xlsx'])
  for (const output of generated.outputs) {
    assert.equal(output.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    const bytes = bytesOf(output)
    const book = new Workbook()
    await book.xlsx.load(bytes)
    assert.equal(book.worksheets.length, 1)
    const sheet = book.getWorksheet('数据')
    assert.equal(sheet.getCell('A1').font.bold, true)
    assert.equal(sheet.views[0].state, 'frozen')
    assert.equal(sheet.getCell('A2').value, '001')
    assert.equal(sheet.getCell('A3').value, '9007199254740993')
    assert.equal(sheet.getCell('B2').value, 1.5)
    assert.equal(sheet.getCell('C2').value, false)
    assert.equal(sheet.getCell('D3').formula, undefined)
    assert.equal(sheet.getCell('D3').value, '=A1')
    assert.equal(sheet.getCell('D4').value, values[2].文字)
    const again = await run('convert', { files: [output], options: { format: 'json' } })
    assert.deepEqual(JSON.parse(again.outputs[0].body), values)
  }
})

test('XLSX 清洗和往返 · 稀疏数据、补空、原始转义序列及超过 Z 列', async () => {
  const source = file('清洗 数据.csv', '编号,描述,数值\n 001 ,_x0041_,5\n001,重复,6\n002,,8\n')
  const cleaned = await run('clean', { files: [source], options: { format: 'xlsx', keys: '编号', fill: '空', numeric: true } })
  const result = await run('preview', { files: cleaned.outputs })
  assert.deepEqual(result.table.rows, [['001', '_x0041_', 5], ['002', '空', 8]])
  const columns = Array.from({ length: 80 }, (_, i) => '第' + (i + 1) + '列')
  const wide = file('宽表.tsv', columns.join('\t') + '\n' + columns.join('\t'))
  const output = await run('convert', { files: [wide], options: { format: 'xlsx' } })
  assert.deepEqual((await run('preview', { files: output.outputs })).table.rows[0], columns)
})

test('XLSX 边界 · XML、宏、路径、地址、展开量、输出限制和取消', async () => {
  const source = await excelFile()
  const sheet = 'xl/worksheets/sheet2.xml'
  const patch = (items, key, what, replacement) => {
    const value = Buffer.from(items[key]).toString('utf8')
    const next = value.replace(what, replacement)
    assert.notEqual(value, next)
    items[key] = Buffer.from(next)
  }
  for (const [edit, error] of [
    [items => { items['xl/vbaProject.bin'] = Buffer.from('test') }, /宏/],
    [items => { items['../text.txt'] = Buffer.from('test') }, /路径/],
    [items => { items['xl/padding.bin'] = Buffer.alloc(8 * 1024 ** 2) }, /展开/],
    [items => { delete items['xl/workbook.xml'] }, /缺少/],
    [items => patch(items, sheet, '<worksheet', '<!DOCTYPE worksheet><worksheet'), /文档类型/],
    [items => patch(items, 'xl/workbook.xml', '</workbook>', ''), /损坏/],
    [items => patch(items, sheet, 'r="A2"', 'r="XFD2"'), /表格过大/],
    [items => patch(items, sheet, 'r="B2"', 'r="A2"'), /冲突/],
    [items => patch(items, 'xl/_rels/workbook.xml.rels', 'Target="worksheets/sheet2.xml"', 'Target="https://example.invalid/never" TargetMode="External"'), /外部/],
  ]) await assert.rejects(run('preview', { files: [alter(source, edit)] }), error)
  await assert.rejects(run('preview', { files: [source], abortAt: .15 }), /AbortError|aborted/)
  const tooMany = file('大表.csv', 'a,b,c,d,e,f\n' + '1,2,3,4,5,6\n'.repeat(4000))
  await assert.rejects(run('convert', { files: [tooMany], options: { format: 'xlsx' } }), /24000/)
  const recovered = await run('preview', { files: [source], options: { start: 2, limit: 1 } })
  assert.equal(recovered.table.rows.length, 1)
})

test('XLSX 实际 24000 格边界 · 大表写出、分页回读和重复文本限额', async () => {
  const source = file('完整大表.csv', '组别,测量值,日期,备注,其他,编号\n' + '甲,123,2026-01-01,记录,是,0001\n'.repeat(3999))
  const result = await run('convert', { files: [source], options: { format: 'xlsx', numeric: true } })
  const final = await run('preview', { files: result.outputs, options: { start: 3999 } })
  assert.deepEqual(final.table.rows, [['甲', 123, '2026-01-01', '记录', '是', '0001']])
  const book = new Workbook()
  const sheet = book.addWorksheet('重复内容')
  sheet.addRow(['标题'])
  for (let i = 0; i < 100; i++) sheet.addRow(['x'.repeat(30000)])
  const repeated = binary('重复 文本.xlsx', await book.xlsx.writeBuffer())
  await assert.rejects(run('preview', { files: [repeated] }), /文本过多/)
})
