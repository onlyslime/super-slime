import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { parse as parseCsv } from 'csv-parse/sync'
import { marked } from 'marked'
import { parse as parseYaml } from 'yaml'
import plugins, { convert } from '../src/plugins/desk/index.js'
import type { Options } from '../src/shared/plugin.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 开发 格式 '))
after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
async function run(id: string, text: string, options: Options = {}) {
  const result = await execute(plugins.find(p => p.id === id)!, { text, options, dir })
  assert.equal(typeof result.text, 'string')
  return result.text!
}
const change = (text: string, from: string, to: string, separator = ',') => run('dev.convert', text, { from, to, separator })

test('JSON 错误位置跳过引号内的标点，识别缺少值、连续逗号和文末截断',async()=>{
  const quoted=JSON.stringify('私有文本 " , ] 和 \\')
  await assert.rejects(run('dev.json','\uFEFF['+quoted+',[],\r\n  ]'),/^Error: JSON 第 2 行第 3 列附近有误$/)
  await assert.rejects(run('dev.json','[1,\n2,,3]'),/第 2 行第 3 列/)
  await assert.rejects(run('dev.json','{"a":\r\n  '),/第 2 行第 3 列/)
  await assert.rejects(run('dev.json','{"a":}'),/第 1 行第 6 列/)
})

test('dev.json sorts recursively and preserves raw integer, exponent, fractional and signed-zero literals', async () => {
  const original = '\ufeff{"z":1.234567890123456789,"a":[{"b":-0,"a":9007199254740993},1e999,1.00]}'
  assert.equal(await run('dev.json', original, { sort: true, indent: '0' }),
    '{"a":[{"a":9007199254740993,"b":-0},1e999,1.00],"z":1.234567890123456789}')
  const tab = await run('dev.json','{"中文":"汉字","列表":[1,null,true,"🌿"]}',{indent:'tab'})
  assert.ok(tab.includes('\n\t\t1'))
  assert.deepEqual(JSON.parse(tab), { 中文: '汉字', 列表: [1,null,true,'🌿'] })
  assert.equal(await run('dev.json', 'false'), 'false')
  await assert.rejects(run('dev.json','{"a":1,}'), /JSON/)
  await assert.rejects(run('dev.json','[1,\n2,,3]'), /JSON/)
  await assert.rejects(run('dev.json','{"foo":1\n"bar":2}'), /第 2 行/)
  await assert.rejects(run('dev.json',''), /输入/)
})

test('dev.convert JSON Lines reads blank lines and CRLF, preserves numeric IDs and reports the failing line', async () => {
  const original = '\ufeff{"编号":9007199254740993,"说明":"甲\\n乙"}\r\n \r\n{"编号":2,"说明":"🌱"}\n'
  const json = await change(original, 'jsonl', 'json')
  assert.ok(json.includes('9007199254740993'))
  assert.equal(await change(json,'json','jsonl'), original.slice(1).replace('\r\n \r\n','\n'))
  assert.equal(await change('null','json','jsonl'), 'null\n')
  assert.deepEqual(JSON.parse(await change('false\n0\nnull\n"x"\n', 'jsonl','json')), [false,0,null,'x'])
  await assert.rejects(change('{}\r\n\n{x:1}', 'jsonl', 'json'), /JSON Lines 第 3 行/)
  await assert.rejects(change('[]','json','jsonl'), /JSON Lines/)
})

test('dev.convert YAML core data round-trips large integers, aliases, strings, nulls and booleans', async () => {
  const source = '参数: &defaults\n  价格: 12\n  启用: true\n备用: *defaults\n编号: 9007199254740993\n保留: "002"\n备注: null\n'
  const json = await change(source,'yaml','json')
  assert.ok(json.includes('9007199254740993'))
  assert.deepEqual(JSON.parse(json).备用, {价格:12, 启用:true})
  const yaml = await change(json,'json','yaml')
  const parsed = parseYaml(yaml, { intAsBigInt: true })
  assert.equal(parsed.编号,9007199254740993n)
  assert.equal(parsed.保留,'002')
  assert.equal(parsed.备注,null)
  assert.equal(parsed.备用.启用,true)
  for (const invalid of ['a: 1\na: 2','a: [1, 2','id: .nan','x: .inf','x: &foo [*foo]','x: !unknown 12','a: 1\n---\nb: 2']) {
    await assert.rejects(change(invalid,'yaml','json'), /YAML|NaN|循环/)
  }
})

test('dev.convert XML preserves attributes, leading zeros, text spaces, numeric Unicode entities and repeated nodes', async () => {
  const xml = '<?xml version="1.0"?><目录>\n<物品 编号="001">  甲 &amp; &#x1F331; </物品>\n<物品 编号="002">02</物品>\n<说明><![CDATA[<原文>]]></说明></目录>'
  const json = await change(xml,'xml','json')
  const obj = JSON.parse(json)
  assert.deepEqual(obj, { 目录: { 物品: [
    { '@_编号':'001', '#text':'  甲 & 🌱 ' }, { '@_编号':'002', '#text':'02' },
  ], 说明:'<原文>' } })
  assert.deepEqual(JSON.parse(await change(await change(json,'json','xml'),'xml','json')), obj)
  const multiple = await change('{"city":"杭州","test":true}', 'json','xml')
  assert.ok(multiple.includes('<root>') && multiple.includes('<city>杭州</city>') && multiple.includes('<test>true</test>'))
  const siblings = await change('{"item":[1,2]}', 'json', 'xml')
  assert.deepEqual(JSON.parse(await change(siblings,'xml','json')), { root: { item: ['1','2'] } })
  assert.deepEqual(JSON.parse(await change(await change('[1,2]', 'json', 'xml'), 'xml','json')), { root: { item:['1','2'] } })
  const literal = '<r><!-- &ignored; --><![CDATA[<!DOCTYPE test> &text;]]></r>'
  assert.deepEqual(JSON.parse(await change(literal,'xml','json')), {r:'<!DOCTYPE test> &text;'})
  for (const invalid of [
    '<a>','<a></b>','<a/><b/>','<a/><a/>','<!DOCTYPE demo><demo/>','<a>\0</a>',
    '<a>&undefined;</a>','<a>&#x110000;</a>','<a>&#xD800;</a>','<a>&#0;</a>',
  ]) {
    await assert.rejects(change(invalid,'xml','json'),/XML/)
  }
  for (const invalid of ['{"bad key":1}','{"a":{"@_x":{"n":2}}}', '{"a":"\\u0001"}','{"a":[[1],[2]]}']) {
    await assert.rejects(change(invalid,'json','xml'),/XML/)
  }
})

test('dev.convert CSV enforces headers and row width, handles embedded newlines and keeps strings unchanged', async () => {
  const text = '\ufeff编号;描述;备注\r\n001;"甲;乙";"前半\r\n后半"\r\n002;"他说""好""";true\r\n'
  assert.deepEqual(JSON.parse(await change(text, 'csv','json',';')), [
    { 编号:'001', 描述:'甲;乙', 备注:'前半\r\n后半' }, { 编号:'002', 描述:'他说"好"', 备注:'true' },
  ])
  assert.deepEqual(parseYaml(await change('id|valid\n001|false\n', 'csv','yaml','|')), [{id:'001',valid:'false'}])
  const jsonl = await change('id\tname\n01\t甲\n02\t乙', 'csv','jsonl','\t')
  assert.equal(jsonl,'{"id":"01","name":"甲"}\n{"id":"02","name":"乙"}\n')
  for (const invalid of ['a,a\n1,2','a,\n1,2','a,b\n1','a,b\n1,2,3','a,b\n"foo,2']) {
    await assert.rejects(change(invalid,'csv','json'),/CSV/)
  }
  await assert.rejects(change('[{"a":1},2]','json','csv'),/CSV/)
  await assert.rejects(change('[{}]','json','csv'),/CSV/)
})

test('dev.convert CSV exports boolean names, numeric negatives, nested JSON and protects formula-like string cells', async () => {
  const csv = await change('[{"值":false,"编号":9007199254740993,"公式":"=SUM(A1:A2)","科学":-1.5},{"值":true,"公式":"+1","附加":{"n":2}}]','json','csv')
  assert.deepEqual(parseCsv(csv), [
    ['值','编号','公式','科学','附加'], ['false','9007199254740993',"'=SUM(A1:A2)",'-1.5',''],
    ['true','',"'+1",'','{"n":2}'],
  ])
  const nested = await change('数据: [{编号: 2, 名称: 榴莲}]\n', 'yaml','csv',';')
  assert.deepEqual(parseCsv(nested,{delimiter:';'}), [['数据'],['[{"编号":2,"名称":"榴莲"}]']])
  assert.equal(await change('{"id":1}\n{"id":2}', 'jsonl','csv'), 'id\n1\n2\n')
})

test('dev.convert checks nesting, table dimensions, output estimate, format choices and structured input size', async () => {
  await assert.rejects(run('dev.json','['.repeat(100)+'0'+']'.repeat(100)),/嵌套/)
  await assert.rejects(run('dev.json','['.repeat(6000)+'0'+']'.repeat(6000)),/嵌套/)
  await assert.rejects(change('a,'.repeat(1000)+'a', 'csv','json'),/1000/)
  await assert.rejects(change('n\n'+'2\n'.repeat(100001), 'csv','json'),/10 万/)
  await assert.rejects(change('{"'+'a'.repeat(10_000)+'":['+'1,'.repeat(1000)+'1]}','json','xml'),/过大/)
  await assert.rejects(change('id,'+'a'.repeat(10000)+'\n'+'1,x\n'.repeat(1000),'csv','json'),/展开/)
  await assert.rejects(change('x'.repeat(4*1024*1024+1),'yaml','json'),/输入/)
  await assert.rejects(convert('1','bad','json'),/格式/)
  await assert.rejects(convert('1','json','bad'),/格式/)
})

test('dev.table generates GFM cells for literal pipes, Markdown, HTML and linebreaks', async () => {
  const table = await run('dev.table', '名称\t说明\r\nA|B\t"<span> & **字**\r\nC:\\abc"', { separator: '\t' })
  assert.equal(table, '| 名称 | 说明 |\n| --- | --- |\n| A\\|B | &lt;span&gt; &amp; \\*\\*字\\*\\*<br>C:\\\\abc |')
  const html = marked.parse(table, { async: false, gfm: true })
  assert.ok(html.includes('<td>A|B</td>') && html.includes('&lt;span&gt;') && html.includes('<br>'))
  assert.ok(!html.includes('<strong>'))
  await assert.rejects(run('dev.table','A,B\n1,2,3'), /CSV/)
})

test('dev.convert covers all 25 source/target combinations with independently read-back fields', async () => {
  const { XMLParser } = await import('fast-xml-parser')
  const expected = { 编号: '0007', 标题: '项目 & 预算', 分类: 'A,B' }
  const fixtures = {
    json: JSON.stringify(expected),
    yaml: '编号: "0007"\n标题: 项目 & 预算\n分类: A,B\n',
    xml: '<row><编号>0007</编号><标题>项目 &amp; 预算</标题><分类>A,B</分类></row>',
    csv: '编号,标题,分类\r\n0007,项目 & 预算,"A,B"\r\n',
    jsonl: JSON.stringify(expected) + '\n',
  }
  for (const [from,input] of Object.entries(fixtures)) {
    for (const to of Object.keys(fixtures)) {
      const out = await change(input,from,to)
      let data = to === 'json' || to === 'jsonl' ? JSON.parse(out) :
        to === 'yaml' ? parseYaml(out) :
        to === 'xml' ? new XMLParser({parseTagValue:false}).parse(out) :
        parseCsv(out,{columns:true})
      if (Array.isArray(data)) data = data[0]
      data = data.root ?? data
      data = data.item ?? data
      data = data.row ?? data
      if (typeof data === 'string') data = JSON.parse(data)
      assert.deepEqual(data,expected,from+' → '+to)
    }
  }
  assert.equal(await change('3,2,1', 'csv','csv'), '3,2,1\n')
  assert.equal(await change('3,2,1\n甲,乙,丙', 'csv','csv'), '3,2,1\n甲,乙,丙\n')
})

test('dev.convert declines cross-format decimals that would silently lose significant digits', async () => {
  assert.match(await change('{"n":0.00120,"m":1e-9}', 'json','yaml'), /0.0012/)
  assert.deepEqual(JSON.parse(await change('n: 1.2300e+2\nm: -0.0','yaml','json')), {n:123,m:0})
  assert.equal(await change('0.1234567890123456789012','json','jsonl'), '0.1234567890123456789012\n')
  await assert.rejects(change('{"n":0.1234567890123456789012}', 'json','csv'), /精度/)
  await assert.rejects(change('n: 0.1234567890123456789012', 'yaml','json'), /精度/)
  await assert.rejects(change('1e-999','json','yaml'), /精度/)
})
