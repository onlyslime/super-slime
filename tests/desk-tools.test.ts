import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Options } from '../src/shared/plugin.js'
import plugins from '../src/plugins/desk/index.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 开发工具 验证 '))
after(() => rm(dir, { force: true, recursive: true, maxRetries: 3 }))
const run = (id: string, text = '', options: Options = {}) =>
  execute(plugins.find(p => p.id === 'dev.' + id)!, { text, options, dir })

test('dev.regex honors flags, UTF-16 indexes, empty matches, captures and the 2000-item display limit', async () => {
  const text = '🌿 ab01 AB02'
  const once = await run('regex', text, { pattern: '(ab)(\\d+)', flags: 'i' })
  assert.deepEqual(once.table?.rows, [[1,3,'ab01','ab · 01']])
  const all = await run('regex', text, {pattern: 'ab(?<number>\\d+)', flags:'gi'})
  assert.deepEqual(all.table?.rows, [[1,3,'ab01','01'],[2,8,'AB02','02']])
  const zero = await run('regex', '🌿a', { pattern: '(?=.)', flags: 'gu' })
  assert.deepEqual(zero.table?.rows.map(row => row[1]), [0,2])
  const many = await run('regex', 'x'.repeat(2222), { pattern:'x', flags:'g' })
  assert.equal(many.table?.rows.length, 2000)
  assert.match(many.summary!, /前 2,000/)
  assert.equal((await run('regex','    ', { pattern: '\\s', flags:'g' })).table?.rows.length, 4)
  await assert.rejects(run('regex','1',{pattern:'('}),/正则/)
  for (const flags of ['gg', 'uv', 'f']) await assert.rejects(run('regex','1',{pattern:'1',flags}),/修饰符/)
  await assert.rejects(run('regex','1',{pattern:'x'.repeat(8193)}),/8192/)
})

test('dev.timestamp validates calendar dates and converts ISO offset, Unix seconds, milliseconds and fractions', async () => {
  for (const text of ['1704067200','1704067200000','2024-01-01T00:00:00Z','2024-01-01 08:00:00+08:00','2024-01-01T08:00+0800']) {
    const result = (await run('timestamp',text)).text!
    assert.match(result,/UTC  2024-01-01T00:00:00\.000Z/)
    assert.match(result,/Unix 秒  1704067200\nUnix 毫秒  1704067200000$/)
  }
  assert.match((await run('timestamp','-0.001')).text!, /1969-12-31T23:59:59\.999Z/)
  assert.match((await run('timestamp','1704067200.090')).text!, /Unix 毫秒  1704067200090/)
  assert.match((await run('timestamp','-1',{unit:'ms'})).text!, /Unix 毫秒  -1/)
  assert.match((await run('timestamp','2024-02-29')).text!, /本地时间/)
  assert.match((await run('timestamp')).text!, /UTC/)
  for (const text of ['2023-02-29','2020-02-30T09:00Z','2023-00-01','2024-01-01T24:30','2024-01-01T12:00+24:30','242345678934567891','123.1234','123foo']) {
    await assert.rejects(run('timestamp',text),/日期/)
  }
  await assert.rejects(run('timestamp','1.2',{unit:'ms'}),/毫秒/)
})

test('dev.base64 round-trips UTF-8 with BOM, whitespace and URL-safe alphabet; rejects malformed or binary data', async () => {
  for (const text of ['\ufeff中文 🌿','   \t','\n\n','a/b?x=1&y=2','你好，super-slime！']) {
    for (const url of [true,false]) {
      const encoded = (await run('base64', text, {url})).text!
      assert.equal(encoded, Buffer.from(text).toString(url ? 'base64url' : 'base64'))
      assert.equal((await run('base64', encoded.slice(0,2)+'\r\n'+encoded.slice(2), {url,operation:'decode'})).text,text)
    }
  }
  assert.equal((await run('base64','YQ',{operation:'decode'})).text,'a')
  for (const raw of ['!','A','YQ=','YR==','AA-A','/w==','A===','A=A=']) {
    await assert.rejects(run('base64',raw,{operation:'decode'}),/Base64|UTF-8/)
  }
  await assert.rejects(run('base64','中'.repeat(2*1024*1024+1)),/6 MiB/)
})

test('dev.url handles parameters and full URLs with distinct reserved-character semantics', async () => {
  const source = 'https://example.org/笔记 1?title=中文&value=a+b#甲'
  for (const full of [true,false]) {
    const encoded = (await run('url',source,{full})).text!
    assert.equal(encoded, full ? encodeURI(source) : encodeURIComponent(source))
    assert.equal((await run('url',encoded,{full,operation:'decode'})).text,source)
  }
  assert.equal((await run('url','%2F%3F',{full:true,operation:'decode'})).text, '%2F%3F')
  assert.equal((await run('url','%2F%3F',{operation:'decode'})).text, '/?')
  assert.equal((await run('url','  ')).text, '%20%20')
  await assert.rejects(run('url','%C3',{operation:'decode'}),/URL/)
})

test('dev.unicode accepts mixed escaped text and verifies surrogate pairs and code point boundaries', async () => {
  const sample = '中🌱\n'
  assert.equal((await run('unicode',sample)).text, '\\u4e2d\\ud83c\\udf31\\u000a')
  assert.equal((await run('unicode',sample,{style:'point'})).text, '\\u{4e2d}\\u{1f331}\\u{a}')
  for (const escaped of ['\\u4E2D\\ud83c\\udf31\\u000a','\\u{4e2d}\\u{1F331}\\u{a}','中\\u{1f331}\n']) {
    assert.equal((await run('unicode',escaped,{operation:'decode'})).text,sample)
  }
  for (const input of ['no escape', '\\u12', '\\u0000\\u{xyz}', '\\u{110000}', '\\ud800', '\\udc00']) {
    await assert.rejects(run('unicode',input,{operation:'decode'}),/Unicode/)
  }
  await assert.rejects(run('unicode','x'.repeat(1_500_000)),/过长/)
})

test('dev.color converts HEX, RGB, HSL and opacity and rejects other inputs', async () => {
  for (const input of ['#ff0000','rgb(255,0,0)','hsl(0, 100%, 50%)']) {
    assert.equal((await run('color',input)).text, '#ff0000\nrgb(255, 0, 0)\nhsl(0, 100%, 50%)')
  }
  assert.match((await run('color','#1234')).text!,/^#11223344\nrgba/)
  const named = (await run('color','rebeccapurple',{extended:true})).text!.split('\n')
  assert.equal(named[0],'#663399')
  assert.match(named[3],/^hwb\(/)
  assert.match(named[4],/^oklch\(/)
  assert.equal(named[5],'rebeccapurple')
  for (const roundtrip of named.slice(3)) assert.match((await run('color',roundtrip)).text!,/^#663399/)
  assert.match((await run('color','transparent')).text!,/^#00000000/)
  await assert.rejects(run('color','##XYZ'),/HEX/)
})

test('dev.sql formats all exposed dialects without rewriting text literals and limits query size', async () => {
  for (const language of ['sql','mysql','postgresql','sqlite','transactsql','plsql','mariadb','duckdb','bigquery','clickhouse']) {
    const source = "select city, name from reports where city='北京' and name='select and text';"
    const out=(await run('sql',source,{language})).text!
    assert.match(out,/SELECT\s+city,/)
    assert.ok(out.includes('FROM') && out.includes("'北京'") && out.includes("'select and text'"))
    assert.match((await run('sql','SELECT 1',{language,keyword:'lower'})).text!,/^select/)
  }
  await assert.rejects(run('sql','select '.repeat(30000)),/20 万/)
  await assert.rejects(run('sql','select (1 from x'), /SQL/)
  await assert.rejects(run('sql','select 1',{language:'invalid'}),/方言/)
})

test('dev.uuid generates a batch of version 4 UUIDs including compact upper-case output', async () => {
  const rows=(await run('uuid','',{count:5000})).text!.split('\n')
  assert.equal(rows.length,5000)
  assert.equal(new Set(rows).size,5000)
  assert.ok(rows.every(v=>/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(v)))
  const compact=(await run('uuid','',{count:1,upper:true,compact:true})).text!
  assert.match(compact,/^[0-9A-F]{12}4[0-9A-F]{3}[89AB][0-9A-F]{15}$/)
  for (const count of [0,1.5,5001]) await assert.rejects(run('uuid','',{count}),/数量/)
})

test('dev.radix round-trips large signed integers across all supported bases and validates every digit', async () => {
  const n = -123456789123456789123456789123456789n
  for(let i=2;i<=36;i++){
    const out=(await run('radix',n.toString(i),{from:i,to:38-i})).text!
    assert.equal(out,n.toString(38-i).toUpperCase())
  }
  assert.equal((await run('radix','-00000')).text,'0')
  assert.equal((await run('radix','-0xFF',{from:16,to:10})).text,'-255')
  assert.equal((await run('radix','0b10000',{from:2,to:10})).text,'16')
  assert.equal((await run('radix','+0o100',{from:8,to:10})).text,'64')
  assert.equal((await run('radix','0x',{from:36,to:10})).text,'33')
  await assert.rejects(run('radix','19',{from:8}),/8 进制/)
  await assert.rejects(run('radix','1'.repeat(4097)),/4096/)
  await assert.rejects(run('radix','23',{from:2.5}),/整数/)
})

test('dev.lines trims and deduplicates stably, naturally sorts numbers, chooses newline convention and caps line count', async () => {
  const source = ' 备注10 \r\n备注2\r\n备注2\r\n  \r\nABC\r\nabc\r\n备注1\r\n'
  assert.equal((await run('lines',source)).text, ' 备注10 \r\n备注2\r\n  \r\nABC\r\nabc\r\n备注1\r\n')
  assert.equal((await run('lines',source,{blank:true,trim:true,ignoreCase:true,newline:'lf'})).text,'备注10\n备注2\nABC\n备注1\n')
  assert.equal((await run('lines','10\n5\r2\r\n1\n5',{order:'asc',newline:'crlf'})).text, '1\r\n2\r\n5\r\n10')
  assert.equal((await run('lines','10\n5\n2\n1\n5',{order:'desc',unique:false})).text, '10\n5\n5\n2\n1')
  assert.equal((await run('lines','\n \n',{blank:true})).text,'')
  await assert.rejects(run('lines','x\n'.repeat(200001)),/20 万/)
})
