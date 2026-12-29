import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import Workbook from 'exceljs/lib/doc/workbook.js'
import { parse } from 'csv-parse/sync'
import type { Options } from '../src/shared/plugin.js'
import science from '../src/plugins/science/index.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 数据 科研 '))
const file = (name: string) => join(dir, name)
const csv = file('分组 实验.csv'), tsv = file('校准 数据.tsv'), json = file('批量 记录.json')
const xlsx = file('中文 测量结果.xlsx'), unsafe = file('外来内容.csv')
const original = new Map<string, Buffer>()
const plugin = (name: string) => {
  const found = science.find(tool => tool.id === 'science.' + name)
  assert.ok(found, name)
  return found
}
const run = (id: string, files: string[], options: Options = {}) => execute(plugin(id), { files, options, dir })
async function produced(id: string, files: string[], options: Options = {}) {
  const result = await run(id, files, options)
  assert.equal(result.files?.length, files.length)
  for (const f of result.files!) {
    assert.equal(dirname(f), dir)
    assert.ok(!original.has(f))
    assert.ok((await readFile(f)).length > 0)
  }
  return result.files!
}

before(async () => {
  await writeFile(csv, '\ufeff试验组,观测值,对照值,备注\r\n甲,1,10,"第一行\n含逗号,文本"\r\n乙,2,20,\r\n丙,3,30,无\r\n丁,4,40,\r\n戊,,50,未测\r\n己,无,60,未测\r\n')
  await writeFile(tsv, '编号\t组别\t测量\n001\t A \t2\n002\t B \t\n001\tA\t2\n \t \t \n003\t C \t-5\n')
  await writeFile(json, '[{"编号":9007199254740993,"温度":-3,"有效":true},{"温度":4.5,"备注":"中文","有效":false}]')
  await writeFile(unsafe, '字段,备注\n=1+2,  =3+4\n+SUM(1),-5.23\n@x,＋测试\n-3+5,\\test\n"@cmd,1","a\nb"\n')
  const workbook = new Workbook()
  const hidden = workbook.addWorksheet('隐藏表')
  hidden.state = 'hidden'
  hidden.addRow(['隐藏'])
  const sheet = workbook.addWorksheet('观测 表')
  sheet.addRows([
    ['组别', '测量值', '日期', '参考网址', '计算值', '未缓存', '备注'],
    ['A', 3, new Date('2025-10-01T00:00:00Z'), { text: '只展示标签', hyperlink: 'https://example.invalid/' },
      { formula: 'B2*2', result: 6 }, { formula: 'B2*3' }, { richText: [{ text: '富' }, { text: '文本' }] }],
    ['B', 5, null, null, { formula: 'B3*2', result: 10 }],
  ])
  const other = workbook.addWorksheet('备用表')
  other.addRows([['x', 'y'], [8, 64], [10, 100]])
  await workbook.xlsx.writeFile(xlsx)
  for (const f of [csv, tsv, json, xlsx, unsafe]) original.set(f, await readFile(f))
})
after(async () => {
  try {
    for (const [path, contents] of original) assert.deepEqual(await readFile(path), contents, '原始内容未改动')
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) }
})

test('science.preview · CSV 引号、换行、分页、TSV 和中文编码', async () => {
  const first = await run('preview', [csv], { limit: 2 })
  assert.deepEqual(first.table?.columns, ['试验组', '观测值', '对照值', '备注'])
  assert.equal(first.table?.rows.length, 2)
  assert.equal(first.table?.rows[0][3], '第一行\n含逗号,文本')
  assert.match(first.summary!, /6 行/)
  const page = await run('preview', [csv], { start: 3, limit: 2 })
  assert.deepEqual(page.table?.rows.map(r => r[0]), ['丙', '丁'])
  const noHeader = await run('preview', [tsv], { header: false })
  assert.deepEqual(noHeader.table?.columns, ['列1', '列2', '列3'])
  assert.equal(noHeader.table?.rows[0][1], '组别')
  const gbk = file('国标 中文.csv')
  const iconv = (await import('iconv-lite')).default
  await writeFile(gbk, iconv.encode('名称;数值\n长度;10\n', 'gb18030'))
  assert.deepEqual((await run('preview', [gbk], { encoding: 'gb18030', delimiter: ';' })).table?.rows, [['长度', '10']])
  await assert.rejects(run('preview', [gbk]), /编码/)
  await assert.rejects(run('preview', [csv], { start: 800 }), /超出/)
})

test('science.preview · XLSX 可见表、日期和公式缓存，JSON 大整数及缺失字段', async () => {
  const first = await run('preview', [xlsx])
  assert.match(first.summary!, /观测 表/)
  assert.deepEqual(first.table?.rows[0], ['A', 3, '2025-10-01', '只展示标签', 6, '=B2*3', '富文本'])
  assert.deepEqual((await run('preview', [xlsx], { sheet: '备用表' })).table?.rows, [[8, 64], [10, 100]])
  await assert.rejects(run('preview', [xlsx], { sheet: '不存在' }), /备用表/)
  const records = await run('preview', [json])
  assert.deepEqual(records.table?.rows, [['9007199254740993', -3, true, null], [null, 4.5, false, '中文']])
})

test('science.convert · 四种格式双向回读、同名输出隔离、编号保留和批量', async () => {
  const books = await produced('convert', [csv, json], { format: 'xlsx', numeric: true })
  assert.deepEqual((await run('preview', [books[0]])).table?.rows[0], ['甲', 1, 10, '第一行\n含逗号,文本'])
  const second = new Workbook()
  await second.xlsx.readFile(books[1])
  assert.equal(second.worksheets[0].getCell('A2').value, '9007199254740993')
  assert.equal(second.worksheets[0].getCell('C3').value, false)
  const [obj] = await produced('convert', [xlsx], { format: 'json', sheet: '备用表' })
  assert.deepEqual(JSON.parse(await readFile(obj, 'utf8')), [{ x: 8, y: 64 }, { x: 10, y: 100 }])
  const [tab] = await produced('convert', [csv], { format: 'tsv' })
  assert.equal((await run('preview', [tab])).table?.rows[0][3], '第一行\n含逗号,文本')
  const both = await produced('convert', [csv, csv], { format: 'csv' })
  assert.equal(new Set(both).size, 2)
  for (const converted of both) {
    assert.deepEqual((await readFile(converted)).subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]))
    assert.deepEqual((await run('preview', [converted])).table?.rows, (await run('preview', [csv])).table?.rows)
  }
})

test('science.convert · 表格公式以文字保存，导出 CSV 防护且负数保留', async () => {
  const [sheet] = await produced('convert', [unsafe], { format: 'xlsx' })
  const book = new Workbook()
  await book.xlsx.readFile(sheet)
  assert.equal(book.worksheets[0].getCell('A2').value, '=1+2')
  assert.equal(book.worksheets[0].getCell('A2').formula, undefined)
  const [out] = await produced('convert', [sheet], { format: 'csv' })
  const rows = parse(await readFile(out), { bom: true }) as string[][]
  assert.deepEqual(rows[1], ["'=1+2", "'  =3+4"])
  assert.deepEqual(rows[2], ["'+SUM(1)", '-5.23'])
  assert.deepEqual(rows[3], ["'@x", "'＋测试"])
  assert.equal(rows[4][0], "'-3+5")
  assert.equal(rows[5][0], "'@cmd,1")
  const [cached] = await produced('convert', [xlsx], { format: 'csv' })
  assert.equal((await run('preview', [cached])).table?.rows[0][5], "'=B2*3")
})

test('science.clean · 去空、按键去重、填空、数字推断和原始顺序', async () => {
  const [out] = await produced('clean', [tsv], { format: 'json', numeric: true, fill: '缺失', keys: '编号' })
  const rows = JSON.parse(await readFile(out, 'utf8'))
  assert.deepEqual(rows, [{ 编号: '001', 组别: 'A', 测量: 2 }, { 编号: '002', 组别: 'B', 测量: '缺失' }, { 编号: '003', 组别: 'C', 测量: -5 }])
  const [all] = await produced('clean', [tsv], { format: 'csv', deduplicate: false, removeEmpty: false })
  assert.equal((await run('preview', [all])).table?.rows.length, 5)
  await assert.rejects(run('clean', [tsv], { keys: '不存在' }), /找不到列/)
})

test('science.stats · 样本和总体统计、分位数、空值计数、跨文件批量', async () => {
  const stats = await run('stats', [csv], { columns: '观测值' })
  const row = stats.table!.rows[0]
  assert.deepEqual(row.slice(1, 7), ['观测值', 4, 1, 1, 2.5, 2.5])
  assert.ok(Math.abs(Number(row[7]) - Math.sqrt(5 / 3)) < 1e-10)
  assert.deepEqual(row.slice(8), [1, 1.75, 3.25, 4, 10])
  const population = await run('stats', [csv], { columns: '2', mode: 'population' })
  assert.ok(Math.abs(Number(population.table?.rows[0][7]) - Math.sqrt(1.25)) < 1e-10)
  const group = await run('stats', [csv, xlsx], { columns: '2' })
  assert.equal(group.table?.rows.length, 2)
  assert.equal(group.table?.rows[1][5], 4)
  await assert.rejects(run('stats', [csv], { columns: '试验组' }), /没有可用数字/)
})

test('science.chart · 柱、线、散点的坐标和系列，缺值策略与范围', async () => {
  for (const type of ['line', 'scatter', 'bar']) {
    const result = await run('chart', [csv], { type, x: '试验组', y: '观测值,3' })
    assert.equal(result.chart?.type, type)
    assert.deepEqual(result.chart?.labels, ['甲', '乙', '丙', '丁'])
    assert.deepEqual(result.chart?.series, [{ name: '观测值', values: [1, 2, 3, 4] }, { name: '对照值', values: [10, 20, 30, 40] }])
    assert.match(result.summary!, /跳过 2 行/)
  }
  const sub = await run('chart', [xlsx], { sheet: '备用表', start: 2, limit: 1 })
  assert.deepEqual(sub.chart?.labels, ['10'])
  assert.deepEqual(sub.chart?.series[0].values, [100])
  await assert.rejects(run('chart', [csv], { y: '观测值', invalid: 'error' }), /第 5 行/)
  await assert.rejects(run('chart', [csv], { x: '1', y: '1' }))
})

test('科研数据 · 资源限制、损坏表格、过宽工作表和取消', async () => {
  for (const [name, data] of [
    ['错误.xlsx', 'invalid zip'], ['错误.csv', 'A,B\n"bad,1\n'], ['错误.json', '[{"a":{"b":1}}]'],
    ['行数.csv', 'v\n' + '1\n'.repeat(20001)], ['列数.csv', Array(257).fill('x').join(',')],
    ['长度.csv', 'v\n' + 'x'.repeat(32768)], ['大小.csv', 'x'.repeat(8 * 1024 * 1024 + 1)],
  ]) {
    const path = file(name)
    await writeFile(path, data)
    await assert.rejects(run('preview', [path]), Error, name)
  }
  const huge = new Workbook()
  huge.addWorksheet('过宽').getCell('XFD1').value = 'x'
  const path = file('超宽.xlsx')
  await huge.xlsx.writeFile(path)
  await assert.rejects(run('preview', [path]), /表格过大/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(execute(plugin('convert'), { files: [csv], dir }, controller.signal))
})
