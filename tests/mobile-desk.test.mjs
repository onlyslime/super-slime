import {mobileWorker} from '../scripts/mobile-worker.mjs'
/** Standalone, offline system test of the minified mobile bundle against Microsoft Edge. */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { before, after, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { parse as parseCsv } from 'csv-parse/sync'
import { XMLParser } from 'fast-xml-parser'
import { parse as parseYaml } from 'yaml'
import { marked } from 'marked'
import iconv from 'iconv-lite'

const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(p => p && existsSync(p))

const ids = [
  ...'json convert regex timestamp base64 url unicode color sql uuid radix table lines'.split(' ').map(k=>'dev.'+k),
  ...'markdown diff encoding replace count'.split(' ').map(k=>'document.'+k),
]
const seen = new Set(), external = [], problems = []
let page, browser, catalog, workerCount = 0

before(async () => {
  assert.ok(edge, 'Please install Microsoft Edge or specify SUPER_SLIME_TEST_EDGE')
  const bundle = await build({
    entryPoints:['mobile/plugins/desk.ts'], define:(await mobileWorker()).define, platform:'browser', target:'chrome120', format:'esm',
    outdir:'.cache/mobile-desk', bundle:true, splitting:true, write:false, metafile:true, minify:true, charset:'utf8',
  })
  const inputs = Object.keys(bundle.metafile.inputs)
  assert.ok(!inputs.some(path => /node_modules\/(?:iconv-lite|sharp|pdfjs-dist|@napi-rs)\//.test(path)))
  assert.ok(inputs.includes('node_modules/csv-parse/dist/esm/sync.js'))
  assert.ok(inputs.includes('node_modules/csv-stringify/dist/esm/sync.js'))
  assert.ok(!bundle.outputFiles.some(item => /\beval\(|new Function\(/.test(item.text)))
  const scripts = Object.fromEntries(bundle.outputFiles.map(item => [basename(item.path),item.text]))
  assert.ok(Buffer.byteLength(scripts['desk.js']) < 65_536)
  assert.ok(!scripts['desk.js'].includes('Buffer.'))
  const total = bundle.outputFiles.reduce((n,item)=>n+item.contents.length,0)
  const gzip = bundle.outputFiles.reduce((n,item)=>n+gzipSync(item.contents).length,0)
  console.log('Mobile text tools bytes', total, 'gzip', gzip, 'entry', Buffer.byteLength(scripts['desk.js']))
  browser = await chromium.launch({
    executablePath:edge, headless:true, args:['--disable-background-networking','--disable-component-update','--no-first-run'],
  })
  const context = await browser.newContext({
    offline:true, locale:'zh-CN', viewport:{ width:390, height:844 }, deviceScaleFactor:2,
    isMobile:true, hasTouch:true, serviceWorkers:'block',
  })
  page = await context.newPage()
  page.on('request', req => { if (/^https?:/i.test(req.url())) external.push(req.url()) })
  page.on('pageerror', error => problems.push(String(error)))
  page.on('worker', () => workerCount++)
  await page.setContent(`<meta name="viewport" content="width=device-width">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src blob:; worker-src blob:">`)
  catalog = await page.evaluate(async scripts => {
    // Convert only relative ESM chunk references to Blob URLs. No test server, network or files.
    const urls = new Map()
    function moduleUrl(path) {
      if (!urls.has(path)) {
        const text = scripts[path].replace(/(["'])\.\/([A-Za-z0-9_-]+\.js)\1/g, (_,q,id)=>q+moduleUrl(id)+q)
        urls.set(path, URL.createObjectURL(new Blob([text], { type:'text/javascript' })))
      }
      return urls.get(path)
    }
    const tools = (await import(moduleUrl('desk.js'))).default
    window.executeMobileDesk = async ({ id, text, options, files, abort, unsupported }) => {
      const controller = new AbortController()
      const steps = []
      const OriginalWorker = window.Worker
      let timeout
      try {
        if (unsupported) window.Worker = undefined
        if (abort === 'before') controller.abort()
        if (abort === 'timer') timeout = setTimeout(() => controller.abort(), 50)
        const tool = tools.find(tool => tool.id === id)
        const data = files.map(f => Uint8Array.from(atob(f.base64), c => c.charCodeAt(0)))
        const input = files.map((f,i) => new File([data[i]],f.name,{type:'text/plain',lastModified:1}))
        const result = await tool.run({
          files:input, text, options, signal:controller.signal,
          progress:fraction => {
            steps.push(fraction)
            if (abort === 'during' && fraction > 0 && fraction < 1) controller.abort()
          },
        })
        for (let i=0; i<input.length; i++) {
          const after = new Uint8Array(await input[i].arrayBuffer())
          if (after.length !== data[i].length || !after.every((b,p)=>b===data[i][p])) throw new Error('输入数据被修改')
        }
        const outputs = []
        for (const {name,blob} of result.outputs ?? []) {
          const base64 = await new Promise((resolve,reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.onerror = reject
            reader.readAsDataURL(blob)
          })
          outputs.push({ name, type:blob.type, size:blob.size, base64 })
        }
        return { ...result, outputs, steps }
      } catch (e) { return { error:e.message, type:e.name, steps } }
      finally { clearTimeout(timeout); if (unsupported) window.Worker = OriginalWorker }
    }
    return { ids:tools.map(t=>t.id), offline:!navigator.onLine, width:innerWidth, ua:navigator.userAgent }
  }, scripts)
})

after(async () => {
  try {
    // Chromium reports termination asynchronously. Wait for the actual worker close event.
    await Promise.all((page?.workers() ?? []).map(worker => worker.waitForEvent('close', { timeout:5_000 })))
    assert.equal(page?.workers().length ?? 0, 0, 'An isolated regular expression worker was left running')
    assert.deepEqual(external, [])
    assert.deepEqual(problems, [])
    assert.deepEqual([...seen].sort(), [...ids].sort())
  } finally { await browser?.close() }
})

const file = (name, bytes) => ({ name, base64:Buffer.from(bytes).toString('base64') })
async function run(id, text = '', options = {}, extra = {}) {
  if (!id.includes('.')) id = 'dev.' + id
  const out = await page.evaluate(args => window.executeMobileDesk(args), { id, text, options, files:[], ...extra })
  if (out.error) throw new Error(out.type + ': ' + out.error)
  assert.equal(out.steps[0],0)
  assert.equal(out.steps.at(-1),1)
  assert.ok(out.steps.every((f,i)=>f>=0 && f<=1 && (i===0 || f>=out.steps[i-1])))
  for (const item of out.outputs) {
    assert.equal(item.type, 'application/octet-stream')
    item.bytes = Buffer.from(item.base64, 'base64')
    assert.equal(item.bytes.length, item.size)
  }
  seen.add(id)
  return out
}
const value = async (...args) => (await run(...args)).text
const change = (text,from,to,separator=',') => value('convert',text,{from,to,separator})
const files = async (id, files, options = {}, extra = {}) => run('document.'+id, '', options, { files, ...extra })

test('mobile catalog is complete, minified, offline and sized for the phone viewport', () => {
  assert.deepEqual(catalog.ids, ids)
  assert.ok(catalog.offline)
  assert.equal(catalog.width,390)
  assert.match(catalog.ua,/Chrome\/\d+/)
  console.log('Browser',browser.version())
})

test('JSON pretty printer preserves exact tokens, recursive key order and validates input', async () => {
  const input = '\ufeff{"z":1.234567890123456789,"a":[{"b":-0,"a":9007199254740993},1e999,1.00]}'
  assert.equal(await value('json',input,{sort:true,indent:'0'}),
    '{"a":[{"a":9007199254740993,"b":-0},1e999,1.00],"z":1.234567890123456789}')
  assert.match(await value('json','{"中文":[1]}',{indent:'tab'}),/\n\t\t1/)
  await assert.rejects(value('json','[1,\n,,2]'),/JSON/)
  await assert.rejects(value('json','['.repeat(100)+'0'+']'.repeat(100)),/嵌套/)
  const wide = '['.repeat(90) + '1,'.repeat(25_000) + '1' + ']'.repeat(90)
  await assert.rejects(value('json',wide,{indent:'4'}),/展开后过长/)
  await assert.rejects(value('json','{}',{indent:'123456789'}),/缩进/)
})

test('all 25 JSON, YAML, XML, CSV and JSON Lines combinations preserve Chinese and leading zeros', async () => {
  const expected = { 编号:'0007', 标题:'项目 & 预算', 分类:'A,B' }
  const fixtures = {
    json:JSON.stringify(expected),
    yaml:'编号: "0007"\n标题: 项目 & 预算\n分类: A,B\n',
    xml:'<row><编号>0007</编号><标题>项目 &amp; 预算</标题><分类>A,B</分类></row>',
    csv:'编号,标题,分类\r\n0007,项目 & 预算,"A,B"\r\n',
    jsonl:JSON.stringify(expected)+'\n',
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
})

test('data conversion enforces XML entities, column dimensions, precision and aliases', async () => {
  assert.match(await change('id: 9007199254740993','yaml','json'),/9007199254740993/)
  assert.deepEqual(JSON.parse(await change('a: &x [5, 6]\nb: *x','yaml','json')), {a:[5,6],b:[5,6]})
  assert.deepEqual(JSON.parse(await change('<r id="01">&#x1f331;&amp;</r>','xml','json')), {r:{'@_id':'01','#text':'🌱&'}})
  const csv = await change('[{"说明":"=SUM(A1:B2)","值":-1.5,"标志":true}]','json','csv')
  assert.deepEqual(parseCsv(csv), [['说明','值','标志'],["'=SUM(A1:B2)",'-1.5','true']])
  assert.equal(await change('id;v\n001;"甲;乙"','csv','jsonl',';'),'{"id":"001","v":"甲;乙"}\n')
  assert.equal(await change('3,2,1\n甲,乙,丙', 'csv','csv'), '3,2,1\n甲,乙,丙\n')
  for (const [input,from,pattern] of [
    ['<!DOCTYPE demo><demo/>','xml',/XML/], ['<r>&#0;<\/r>','xml',/XML/],
    ['a: 1\na: 2','yaml',/YAML/], ['x: &x [*x]','yaml',/YAML|循环/],
    ['id,id\n1,2','csv',/CSV/], ['a,b\n3','csv',/CSV/],
    ['a,'.repeat(1000)+'b','csv',/1000/], ['{}\n{bad}','jsonl',/第 2 行/],
  ]) await assert.rejects(change(input,from,'json'),pattern)
  await assert.rejects(change('0.1234567890123456789','json','yaml'),/精度/)
})

test('Markdown tables escape HTML and Markdown and retain multi-line cells and literal pipes', async () => {
  const data = await value('table','名称\t说明\r\nA|B\t"<span> & **字**\r\nC:\\abc"',{separator:'\t'})
  assert.equal(data,'| 名称 | 说明 |\n| --- | --- |\n| A\\|B | &lt;span&gt; &amp; \\*\\*字\\*\\*<br>C:\\\\abc |')
  const html = marked.parse(data,{async:false,gfm:true})
  assert.ok(html.includes('<td>A|B</td>') && html.includes('&lt;span&gt;') && html.includes('<br>'))
  await assert.rejects(value('table','a,b\n1,2,3'),/CSV/)
})

test('isolated regex worker returns captures, UTF-16 offsets and the 2000-row limit', async () => {
  const text = '🌿 ab01 AB02'
  const first = await run('regex',text,{pattern:'(ab)(\\d+)',flags:'i'})
  assert.deepEqual(first.table.rows,[[1,3,'ab01','ab · 01']])
  const all = await run('regex',text,{pattern:'ab(?<number>\\d+)',flags:'gi'})
  assert.deepEqual(all.table.rows,[[1,3,'ab01','01'],[2,8,'AB02','02']])
  const empty = await run('regex','🌿a',{pattern:'(?=.)',flags:'gu'})
  assert.deepEqual(empty.table.rows.map(row=>row[1]),[0,2])
  const many = await run('regex','x'.repeat(2222),{pattern:'x',flags:'g'})
  assert.equal(many.table.rows.length,2000)
  assert.match(many.summary,/前 2,000/)
  await assert.rejects(run('regex','ABC',{pattern:'('}),/正则/)
  for (const flags of ['gg','uv','z']) await assert.rejects(run('regex',text,{flags}),/修饰符/)
  await assert.rejects(run('regex',text,{pattern:'x'.repeat(8193)}),/8192/)
  await assert.rejects(run('regex','x'.repeat(3000),{pattern:'(?=(.*))',flags:'g'}),/匹配结果/)
  assert.ok(workerCount >= 6)
})

test('regex isolation allows immediate cancellation, enforces a time limit and stays disabled without Worker',
  { timeout:15_000 }, async () => {
    const work = ['regex','x'.repeat(60)+'!',{pattern:'^(x+)+(?=z)$',flags:'i'}]
    await assert.rejects(run(...work,{abort:'timer'}), /AbortError/)
    const began = Date.now()
    await assert.rejects(run(...work), /超过 2 秒/)
    assert.ok(Date.now()-began<8000)
    await assert.rejects(run(...work,{unsupported:true}), /停用正则/)
    assert.equal((await run('regex','abc',{pattern:'b',flags:''})).table.rows[0][2], 'b')
  })

test('Unix timestamps handle ISO offsets, leap years, negative seconds and malformed input', async () => {
  for (const input of ['1704067200','1704067200000','2024-01-01 08:00:00+08:00']) {
    assert.match(await value('timestamp',input),/UTC  2024-01-01T00:00:00\.000Z/)
  }
  assert.match(await value('timestamp','-0.001'),/1969-12-31T23:59:59\.999Z/)
  assert.match(await value('timestamp','-1',{unit:'ms'}),/Unix 毫秒  -1/)
  assert.match(await value('timestamp','2024-02-29'),/本地时间/)
  for (const input of ['2023-02-29','2020-02-30T09:00Z','2024-01-01T24:30','242345678934567891']) {
    await assert.rejects(value('timestamp',input),/日期/)
  }
})

test('native browser Base64 round-trips Unicode, UTF-8 BOM and binary alphabet variants under a 2 MB limit', async () => {
  for (const text of ['\ufeff中文 🌿','   \t','a/b?x=1&y=2','你好，super-slime！','🌿中文'.repeat(6000)]) {
    for (const url of [true,false]) {
      const encoded = await value('base64',text,{url})
      assert.equal(encoded, Buffer.from(text).toString(url ? 'base64url' : 'base64'))
      assert.equal(await value('base64',encoded.slice(0,2)+'\r\n'+encoded.slice(2),{url,operation:'decode'}),text)
    }
  }
  assert.equal(await value('base64','YQ',{operation:'decode'}),'a')
  for (const raw of ['!','A','YQ=','YR==','AA-A','/w==','A===','A=A=']) {
    await assert.rejects(value('base64',raw,{operation:'decode'}),/Base64|UTF-8/)
  }
  await assert.rejects(value('base64','中'.repeat(500001)),/结果超过 2 MB/)
  await assert.rejects(value('base64','🌱'.repeat(500001)),/输入文本不能超过 2 MB/)
})

test('URL and Unicode encoders distinguish URI modes, code units and code points', async () => {
  const source = 'https://example.org/笔记 1?title=中文&value=a+b#甲'
  for (const full of [true,false]) {
    const encoded = await value('url',source,{full})
    assert.equal(encoded, full ? encodeURI(source) : encodeURIComponent(source))
    assert.equal(await value('url',encoded,{full,operation:'decode'}),source)
  }
  assert.equal(await value('url','%2F%3F',{full:true,operation:'decode'}),'%2F%3F')
  assert.equal(await value('url','%2F%3F',{operation:'decode'}),'/?')
  await assert.rejects(value('url','%C3',{operation:'decode'}),/URL/)
  const sample = '中🌱\n'
  assert.equal(await value('unicode',sample),'\\u4e2d\\ud83c\\udf31\\u000a')
  assert.equal(await value('unicode',sample,{style:'point'}),'\\u{4e2d}\\u{1f331}\\u{a}')
  for (const input of ['\\u4E2D\\ud83c\\udf31\\u000a','\\u{4e2d}\\u{1F331}\\u{a}']) {
    assert.equal(await value('unicode',input,{operation:'decode'}),sample)
  }
  for (const input of ['missing','\\u12','\\u{110000}','\\ud800']) {
    await assert.rejects(value('unicode',input,{operation:'decode'}),/Unicode/)
  }
})

test('color conversion handles named colors, HWB, OKLCH, opacity and errors', async () => {
  const named = (await value('color','rebeccapurple',{extended:true})).split('\n')
  assert.equal(named[0],'#663399')
  assert.match(named[3],/^hwb\(/)
  assert.match(named[4],/^oklch\(/)
  assert.equal(named[5],'rebeccapurple')
  for (const item of named.slice(1)) assert.match(await value('color',item),/^#663399/)
  assert.match(await value('color','#1234'),/^#11223344\nrgba/)
  await assert.rejects(value('color','##XYZ'),/HEX/)
})

test('all ten SQL dialects load offline, preserving text literals and limiting the input size', async () => {
  for (const language of ['sql','mysql','postgresql','sqlite','transactsql','plsql','mariadb','duckdb','bigquery','clickhouse']) {
    const data = await value('sql',"select city, x from reports where city='北京' and x='select and text';",{language})
    assert.match(data,/SELECT\s+city,/)
    assert.ok(data.includes('FROM') && data.includes("'北京'") && data.includes("'select and text'"))
    assert.match(await value('sql','SELECT 1',{language,keyword:'lower'}),/^select/)
  }
  await assert.rejects(value('sql','select '.repeat(30000)),/20 万/)
  await assert.rejects(value('sql','select (1 from x'),/SQL/)
})

test('v4 UUID batches and signed integer conversions from base 2 to 36', async () => {
  const ids = (await value('uuid','',{count:5000})).split('\n')
  assert.equal(ids.length,5000)
  assert.equal(new Set(ids).size,5000)
  assert.ok(ids.every(id=>/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(id)))
  assert.match(await value('uuid','',{count:1,upper:true,compact:true}),/^[0-9A-F]{12}4[0-9A-F]{3}[89AB][0-9A-F]{15}$/)
  for (const count of [0,1.5,5001]) await assert.rejects(value('uuid','',{count}),/数量/)
  const n = -123456789123456789123456789123456789n
  for (let i=2;i<=36;i++) assert.equal(await value('radix',n.toString(i),{from:i,to:38-i}),n.toString(38-i).toUpperCase())
  assert.equal(await value('radix','-0xFF',{from:16,to:10}),'-255')
  await assert.rejects(value('radix','19',{from:8}),/8 进制/)
  await assert.rejects(value('radix','1'.repeat(4097)),/4096/)
  await assert.rejects(value('radix','2',{to:37}),/进制/)
})

test('line cleanup handles natural order, deduplication, whitespace, line endings and cancellation', async () => {
  const source = ' 备注10 \r\n备注2\r\n备注2\r\n  \r\nABC\r\nabc\r\n备注1\r\n'
  assert.equal(await value('lines',source,{blank:true,trim:true,ignoreCase:true,newline:'lf'}),'备注10\n备注2\nABC\n备注1\n')
  assert.equal(await value('lines','10\n5\r2\r\n1\n5',{order:'asc',newline:'crlf'}),'1\r\n2\r\n5\r\n10')
  assert.equal(await value('lines','10\n5\n2\n1\n5',{order:'desc',unique:false}),'10\n5\n5\n2\n1')
  await assert.rejects(value('lines','x\n'.repeat(200001)),/20 万/)
  await assert.rejects(value('lines',source,{}, {abort:'before'}),/AbortError/)
})

test('Markdown, diff and statistics keep Chinese, supplementary characters and CRLF', async () => {
  const source = '# 报告\n\n**粗体**\n\n|栏目|内容|\n|---|---|\n|中文|🌱|'
  const result = await run('document.markdown',source)
  assert.equal(result.markdown,source)
  assert.equal(result.text,source)
  const html=marked.parse(result.markdown,{gfm:true,async:false})
  assert.ok(html.includes('<table>') && html.includes('<strong>粗体</strong>'))
  await assert.rejects(run('document.markdown',' '),/Markdown/)
  const chars = await run('document.diff','图🌿纸',{other:'图🧩纸',mode:'char'})
  assert.deepEqual(chars.diff.map(d=>d.value),['图','🌿','🧩','纸'])
  const lines = await run('document.diff','旧文\n相同\n',{other:'新文\n相同\n'})
  assert.deepEqual(lines.diff.map(d=>d.kind),['remove','add','same'])
  const same = await run('document.diff',' 旧文  \r\n 相同 \r\n',{other:'旧文\n相同\n',whitespace:true,normalizeEol:true})
  assert.equal(same.summary,'两段文本一致')
  await assert.rejects(run('document.diff',''),/至少/)
  await assert.rejects(run('document.diff','中'.repeat(333334),{other:'文'.repeat(333334)}),/两段文本总量/)
  const input = "你好，𠮷！🌿\r\nwe're super-slime re\u0301sume\u0301\n"
  const counts = Object.fromEntries((await run('document.count',input)).table.rows)
  assert.equal(counts['汉字'],3)
  assert.equal(counts['拉丁字母单词'],3)
  assert.equal(counts['字符（含空白，按码点）'],Array.from(input).length)
  assert.equal(counts['行数'],3)
  assert.equal(counts['UTF-8 字节'],Buffer.byteLength(input))
  await assert.rejects(run('document.count',''),/统计/)
})

test('eight source encodings and four Unicode destinations round-trip with independently checked bytes', async () => {
  for (const [from,text] of [
    ['utf8','合并🌿'],['utf8bom','正文🌱'],['gb18030','中文文档'],['big5','繁體資料'],
    ['utf16le','文件🌱'],['utf16be','另一份📝'],['shift_jis','東京の駅'],['windows1252','Résumé €'],
  ]) {
    const data = iconv.encode(text,from==='utf8bom'?'utf8':from,{addBOM:from.startsWith('utf16')||from==='utf8bom'})
    const input = file('原稿 文件 '+from+'.txt',data)
    const out = await files('encoding',[input],{from})
    assert.deepEqual(out.outputs[0].bytes, Buffer.from(text))
    for (const to of ['utf8','utf8bom','utf16le','utf16be']) {
      const output = await files('encoding',[input],{from,to})
      const expected = iconv.encode(text,to==='utf8bom'?'utf8':to,{addBOM:to.startsWith('utf16')||to==='utf8bom'})
      assert.deepEqual(output.outputs[0].bytes,expected)
      assert.notEqual(output.outputs[0].name,input.name)
    }
  }
})

test('automatic encoding handles a mixed batch, BOM content, repeated basenames and safe names', async () => {
  const text = '报告，中文\r\n下一行 123\r\n'
  const originals = [
    file('报告 文本.txt',text),
    file('报告 文本.txt','\ufeff'+text),
    file('报告 文本_utf8.txt',iconv.encode(text,'utf16le',{addBOM:true})),
    file('UTF 16 BE.tsv',iconv.encode(text,'utf16be',{addBOM:true})),
    file('简体 GBK.log',iconv.encode(text,'gbk')),
    file('路径/中文 \u202e文档.txt',text),
  ]
  const out = await files('encoding',originals)
  assert.equal(out.outputs.length,originals.length)
  assert.equal(new Set(out.outputs.map(f=>f.name)).size,originals.length)
  assert.ok(out.outputs[0].name.startsWith('报告 文本_utf8'))
  for (const { bytes,name } of out.outputs) {
    assert.deepEqual(bytes, Buffer.from(text))
    assert.ok(!originals.some(f=>f.name===name))
    assert.doesNotMatch(name,/[/\\\u202e]/)
  }
  const bom = await files('encoding',[file('双 BOM.txt','\ufeff\ufeff内容')])
  assert.deepEqual(bom.outputs[0].bytes,Buffer.from('\ufeff内容'))
})

test('literal replacement handles BOM, line endings, case folding, deleting, repeated filenames and legacy inputs', async () => {
  const text = '[Foo]+ 配置\r\n[foo]+ 记录\r\n'
  const changes = {find:'[foo]+',replacement:'$& $1',ignoreCase:true}
  const cases = [['utf8',true],['utf16le',true],['utf16be',true]]
  const originals = cases.map(([key,bom]) => file('批量 替换.txt',iconv.encode(text,key,{addBOM:bom})))
  const out = await files('replace',originals,changes)
  assert.match(out.summary,/替换 6 处/)
  for (const [i,[encoding,bom]] of cases.entries()) {
    assert.deepEqual(out.outputs[i].bytes,iconv.encode('$& $1 配置\r\n$& $1 记录\r\n',encoding,{addBOM:bom}))
  }
  const cleared = await files('replace',[file('删词.md','前 000 后')],{find:' 000'})
  assert.equal(cleared.outputs[0].bytes.toString(),'前 后')
  const legacy = file('传统 编码.txt', iconv.encode('前 000 后','gb18030'))
  const unchanged = await files('replace',[legacy],{find:'X'})
  assert.equal(unchanged.outputs[0].base64,legacy.base64)
  await assert.rejects(files('replace',[legacy],{find:'000'}), /传统编码/)
  const utf8 = await files('replace',[legacy],{find:'000',replacement:'新词',to:'utf8'})
  assert.equal(utf8.outputs[0].bytes.toString(),'前 新词 后')
  const batch = Array.from({length:50},()=>file('同名 报告.md','报告'.repeat(100)))
  const large = await files('replace',batch,{find:'报告',replacement:'项目'})
  assert.equal(new Set(large.outputs.map(f=>f.name)).size,50)
  assert.match(large.summary,/替换 5000 处/)
  assert.ok(large.outputs.every(f=>f.bytes.toString() === '项目'.repeat(100)))
})

test('file limits, mismatched BOM, truncated sources, non-text data and mid-batch cancellation are enforced', async () => {
  const small = file('样本.txt','文本')
  await assert.rejects(files('encoding',[]),/请选择/)
  await assert.rejects(files('encoding',Array(51).fill(small)),/50/)
  await assert.rejects(files('encoding',[file('错误 文档.pdf','not a text file')]),/文本文件/)
  await assert.rejects(files('encoding',[file('截断.txt',[0xff,0xfe,0x41])]),/编码/)
  await assert.rejects(files('encoding',[file('二进制.txt','\0数据')]),/编码/)
  const be = file('大端 BOM.txt',iconv.encode('文本','utf16be',{addBOM:true}))
  await assert.rejects(files('encoding',[be],{from:'utf16le'}),/BOM/)
  await assert.rejects(files('encoding',[small],{to:'gb18030'}),/目标编码/)
  await assert.rejects(files('encoding',[file('大文件.txt',Buffer.alloc(2_000_001))]),/输入文件/)
  await assert.rejects(files('encoding',[file('两倍.txt','a'.repeat(1_000_000))],{to:'utf16le'}),/导出文件/)
  await assert.rejects(files('replace',[small],{find:''}),/查找/)
  await assert.rejects(files('replace',[file('放大.txt','a'.repeat(500))],{find:'a',replacement:'x'.repeat(4001)}),/过大/)
  await assert.rejects(files('encoding',[small,small],{}, {abort:'during'}),/AbortError/)
})

test('official SQL browser build used for optional caching exposes the same formatter without network access', async () => {
  const js = await readFile('node_modules/sql-formatter/dist/sql-formatter.min.js','utf8')
  const input = "select city from records where title='杭州 01';"
  const expected = await value('sql',input,{language:'postgresql'})
  const actual = await page.evaluate(async ({js,input}) => {
    const url = URL.createObjectURL(new Blob([js],{type:'text/javascript'}))
    const node = document.createElement('script')
    try {
      await new Promise((resolve,reject) => {
        node.src = url
        node.onload = resolve
        node.onerror = reject
        document.head.append(node)
      })
      return globalThis.sqlFormatter.format(input,{language:'postgresql',keywordCase:'upper'})
    } finally {
      node.remove()
      URL.revokeObjectURL(url)
      delete globalThis.sqlFormatter
    }
  },{js,input})
  assert.equal(actual,expected)
})

test('大段排序、统计和差异在独立线程执行，可取消且能回收后重试', async()=>{
  const input=Array.from({length:47001},(_,i)=>'报告 '+(47000-i)).join('\n')
  const before=workerCount
  await assert.rejects(run('lines',input,{order:'asc'},{abort:'during'}),/AbortError/)
  const many=Array.from({length:120000},(_,i)=>String((i*35213)%120000)).join('\n')
  await assert.rejects(run('lines',many,{order:'asc'},{abort:'timer'}),/AbortError/)
  await assert.rejects(run('lines',input,{order:'asc'},{unsupported:true}),/WebView/)
  const sorted=await value('lines',input,{order:'asc'})
  assert.ok(sorted.startsWith('报告 0\n报告 1\n')&&sorted.endsWith('报告 47000'))
  const counted=await run('document.count',input)
  assert.equal(counted.table.rows[0][1],94002)
  const compared=await run('document.diff',input,{other:input+'\n新的一行'})
  assert.ok(compared.diff.some(x=>x.kind==='add'&&x.value.includes('新的一行')))
  assert.ok(workerCount>=before+3)
  assert.ok(await page.evaluate(()=>navigator.onLine===false))
})
