import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import iconv from 'iconv-lite'
import { marked } from 'marked'
import plugins from '../src/plugins/desk/index.js'
import type { Options } from '../src/shared/plugin.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 文本转换 测试 '))
after(() => rm(dir, { force: true, recursive: true, maxRetries: 3 }))
const plugin = (id: string) => plugins.find(p => p.id === 'document.' + id)!
const run = (id: string, text: string, options: Options = {}) => execute(plugin(id), { text, options, dir })
const files = (id: string, files: string[], options: Options = {}) => execute(plugin(id), { files, options, dir })
const read = (path: string) => readFile(path, 'utf8')
async function sample(name: string, bytes: string | Buffer) {
  const target=join(dir,name)
  await writeFile(target,bytes,{flag:'wx'})
  return target
}

test('document.markdown returns unmodified editable source and GFM-compatible preview content', async () => {
  const source = '# 报告\n\n**粗体**\n\n|栏目|内容|\n|---|---|\n|中文|🌱|\n\n```ts\nconst n=1\n```'
  const { text, markdown } = await run('markdown',source)
  assert.equal(markdown,source)
  assert.equal(text,source)
  const html=marked.parse(markdown!,{gfm:true,async:false})
  assert.ok(html.includes('<table>') && html.includes('<strong>粗体</strong>') && html.includes('<pre><code'))
  await assert.rejects(run('markdown','   \n'), /Markdown/)
})

test('document.diff reports additions and deletions, keeps full code points and can normalize CRLF', async () => {
  const line = await run('diff','旧文\n相同\n',{other:'新文\n相同\n'})
  assert.ok(line.diff!.some(d=>d.kind==='remove' && d.value==='旧文\n'))
  assert.ok(line.diff!.some(d=>d.kind==='add' && d.value==='新文\n'))
  assert.ok(line.diff!.some(d=>d.kind==='same' && d.value==='相同\n'))
  const char = await run('diff','图🌿纸',{other:'图🧩纸', mode:'char'})
  assert.deepEqual(char.diff?.map(d=>d.value),['图','🌿','🧩','纸'])
  const same = await run('diff',' 旧文  \r\n 相同 \r\n',{other:'旧文\n相同\n',whitespace:true,normalizeEol:true})
  assert.equal(same.summary,'两段文本一致')
  assert.equal((await run('diff','',{other:'新增'})).diff?.[0].kind,'add')
  await assert.rejects(run('diff',''),/至少/)
  await assert.rejects(run('diff','a'.repeat(1_000_001),{other:'b'.repeat(1_000_000)}), /200 万/)
})

test('document.encoding reads mixed UTF BOM variants and GBK in one batch without changing inputs', async () => {
  const text = '报告，中文\r\n下一行 123\r\n'
  const cases: [string,Buffer][] = [
    ['UTF 8.txt',Buffer.from(text)],
    ['带 BOM.jsonl',iconv.encode(text,'utf8',{addBOM:true})],
    ['UTF 16 LE.md',iconv.encode(text,'utf16le',{addBOM:true})],
    ['UTF 16 BE.tsv',iconv.encode(text,'utf16be',{addBOM:true})],
    ['简体 GBK.log',iconv.encode(text,'gbk')],
  ]
  const inputs=await Promise.all(cases.map(([name,data])=>sample(name,data)))
  const result=await files('encoding',inputs)
  assert.equal(result.files?.length,5)
  for(const [i,output] of result.files!.entries()){
    assert.equal(await read(output),text)
    assert.deepEqual(await readFile(inputs[i]),cases[i][1])
    assert.notEqual(output,inputs[i])
  }
  const again=await files('encoding',inputs)
  assert.equal(new Set([...again.files!,...result.files!]).size,10)
})

test('document.encoding writes all eight target encodings and round-trips them with the selected source', async () => {
  for (const [target,text] of [
    ['utf8','合并🌿'],['utf8bom','正文🌱'],['gb18030','中文文档'],['big5','繁體資料'],
    ['utf16le','文件🌱'],['utf16be','另一份📝'],['shift_jis','東京の駅'],['windows1252','Résumé €'],
  ]) {
    const input = await sample('原稿 ' + target + '.txt', text)
    const output = (await files('encoding',[input],{from:'utf8',to:target})).files![0]
    const bytes = await readFile(output)
    const encoded = iconv.encode(text,target==='utf8bom'?'utf8':target,{addBOM:target.startsWith('utf16')||target==='utf8bom'})
    assert.deepEqual(bytes,encoded)
    const back = (await files('encoding',[output],{from:target,to:'utf8'})).files![0]
    assert.equal(await read(back),text)
    assert.equal(await read(input),text)
  }
})

test('document.encoding detects invalid source, byte order mismatch, unsupported characters, NUL and oversized input', async () => {
  const odd = await sample('截断 16.txt',Buffer.from([0xff,0xfe,0x41]))
  const be = await sample('大端 BOM.txt',iconv.encode('文本','utf16be',{addBOM:true}))
  const utf8 = await sample('简单 文本.txt','中文')
  const bad = await sample('错误 编码.txt',Buffer.from([0xff,0x7d,0x81]))
  const binary = await sample('误选 文件.txt','abc\0xyz')
  const big = await sample('大文本.txt','')
  await truncate(big,48*1024**2+1)
  await assert.rejects(files('encoding',[odd]),/无损读取/)
  await assert.rejects(files('encoding',[be],{from:'utf16le'}),/BOM/)
  await assert.rejects(files('encoding',[bad],{from:'utf8'}),/原始编码/)
  await assert.rejects(files('encoding',[utf8],{to:'windows1252'}),/无法表示/)
  await assert.rejects(files('encoding',[binary]),/原始编码/)
  await assert.rejects(files('encoding',[big]),/48 MiB/)
  const valid = await sample('允许 替代符.txt','中文\uFFFD符号')
  assert.equal(await read((await files('encoding',[valid])).files![0]),'中文\uFFFD符号')
})

test('document.replace preserves BOM, line endings, literal dollar and regex characters, and supports deleting matches', async () => {
  const original = '[Foo]+ 配置\r\n[foo]+ 记录\r\n'
  const cases = [['utf8',true],['utf16le',true],['utf16be',true],['utf16le',false],['gb18030',false]] as const
  for (const [i,[encoding,bom]] of cases.entries()) {
    const raw=iconv.encode(original,encoding,{addBOM:bom})
    const input=await sample('带空格 替换 '+i+'.txt',raw)
    const result=await files('replace',[input],{from:encoding,find:'[foo]+',replacement:'$& $1',ignoreCase:true})
    assert.match(result.summary!, /替换 2 处/)
    assert.deepEqual(await readFile(result.files![0]),iconv.encode('$& $1 配置\r\n$& $1 记录\r\n',encoding,{addBOM:bom}))
    assert.deepEqual(await readFile(input),raw)
  }
  const input=await sample('删词 文档.md','前 000 后')
  const cleared=await files('replace',[input],{find:' 000'})
  assert.equal(await read(cleared.files![0]), '前 后')
  const unmodified=await files('replace',[input],{find:'其他内容'})
  assert.deepEqual(await readFile(unmodified.files![0]),await readFile(input))
})

test('document.replace processes repeated basenames, large match batches and rejects unsafe expansion', async () => {
  const inputs: string[]=[]
  for (const folder of ['一号 文件夹','二号 文件夹']) {
    await mkdir(join(dir,folder))
    inputs.push(await sample(join(folder,'相同 文件名.md'),'报告'.repeat(6000)))
  }
  const processed=await files('replace',inputs,{find:'报告',replacement:'内容'})
  assert.equal(new Set(processed.files).size,2)
  assert.match(processed.summary!, /12000 处/)
  for (const output of processed.files!) assert.equal(await read(output),'内容'.repeat(6000))
  await assert.rejects(files('replace',inputs,{find:''}),/查找/)
  await assert.rejects(files('replace',inputs,{find:'报告',replacement:'大'.repeat(40000)}),/过大/)
  const win=await sample('旧格式.txt',iconv.encode('report','windows1252'))
  await assert.rejects(files('replace',[win],{from:'windows1252',find:'report',replacement:'报告'}),/目标编码/)
})

test('document.count reports Unicode code points, Han, Latin contractions, combining marks and Windows line endings', async () => {
  const input = "你好，𠮷！🌿\r\nwe're super-slime re\u0301sume\u0301\n"
  const out=await run('count',input)
  const pairs=Object.fromEntries(out.table!.rows.map(row=>[row[0],row[1]]))
  assert.equal(pairs['汉字'],3)
  assert.equal(pairs['拉丁字母单词'],3)
  assert.equal(pairs['字符（含空白，按码点）'],Array.from(input).length)
  assert.equal(pairs['字符（不含空白）'],Array.from(input.replace(/\s/g,'')).length)
  assert.equal(pairs['行数'],3)
  assert.equal(pairs['UTF-8 字节'],Buffer.byteLength(input))
  await assert.rejects(run('count',''),/统计/)
})
