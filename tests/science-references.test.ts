import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Options } from '../src/shared/plugin.js'
import science from '../src/plugins/science/index.js'
import { execute } from './harness.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 中文 文献 '))
after(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) })
function run(name: string, text: string, options: Options = {}, files: string[] = []) {
  const tool = science.find(t => t.id === 'science.' + name)
  assert.ok(tool)
  return execute(tool, { dir, text, options, files })
}
const first = '@article{wang2024, title={观测 {ABC} 数据}, author={王, 青 and Doe, Jane}, year=2024, doi={10.1000/demoABC}, custom={中文字段}, url={https://example.invalid/only-text}}'
const second = '@book{chen2026, title={离线测量}, author={陈, 林}, year={2026}, publisher={测试出版社}}'
const repeated = '@article{wangCopy, title={观测副本}, author={王, 青}, year=2024, doi={https://doi.org/10.1000/demoabc}}'
const publicDoi = '10.1038/nphys1170'

test('science.bibtex · 显式离线解析、中文字段、排序、筛选、去重和往返', async t => {
  const requests = t.mock.method(globalThis, 'fetch', async () => { throw new Error('不应联网') })
  const text = [first, second, repeated].join('\n')
  const bib = await run('bibtex', text, { sort: 'year', dedup: 'doi' })
  assert.equal(bib.table?.rows.length, 2)
  assert.equal(bib.table?.rows[0][0], 'chen2026')
  assert.match(bib.text!, /观测 \{ABC\} 数据/)
  assert.match(bib.text!, /custom = \{中文字段\}/)
  assert.doesNotMatch(bib.text!, /wangCopy/)
  const roundTrip = await run('bibtex', bib.text!, { format: 'json' })
  const csl = JSON.parse(roundTrip.text!)
  assert.equal(csl.length, 2)
  assert.equal(csl[0].title, '离线测量')
  assert.equal(csl[1].DOI, '10.1000/demoABC')
  const keys = await run('bibtex', text, { format: 'txt', query: '王' })
  assert.equal(keys.text, 'wang2024\nwangCopy')
  await assert.rejects(run('bibtex', text, { query: '没有此标题' }))
  for (const invalid of [
    'https://example.invalid/reference', '10.1038/nphys1170', '{"url":"https://example.invalid"}', '@article{bad,title=}',
    '@string{x="a"}\n@article{a,title=x}', '@book{a,title={' + '{'.repeat(50) + 'a' + '}'.repeat(52), 'a'.repeat(2 * 1024 * 1024 + 1),
  ]) await assert.rejects(run('bibtex', invalid))
  assert.equal(requests.mock.calls.length, 0)
})

test('science.bibliography · 中文空格路径多库合并、重复引用键和回读', async () => {
  const a = join(dir, '实验室 文献.bib'), b = join(dir, '个人 库.bibtex')
  await writeFile(a, first)
  await writeFile(b, first + '\n' + second)
  const merged = await run('bibliography', '', { dedup: 'key', sort: 'key' }, [a, b])
  assert.equal(merged.files?.length, 1)
  const library = await readFile(merged.files![0], 'utf8')
  const index = await run('bibtex', library, { format: 'txt' })
  assert.equal(index.text, 'chen2026\nwang2024')
  const json = await run('bibliography', '', { format: 'json', query: '王' }, [a, b])
  assert.equal(JSON.parse(await readFile(json.files![0], 'utf8')).length, 2)
  assert.match(json.summary!, /重复引用键/)
  assert.equal(await readFile(a, 'utf8'), first)
  assert.equal(await readFile(b, 'utf8'), first + '\n' + second)
})

test('science.doi · 未确认不联网，输入仅接受一个有效 DOI，确认只调用一次指定 HTTPS 地址', async t => {
  const requests = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.crossref.org/works/10.1038%2Fnphys1170')
    assert.equal(init.method, 'GET')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.body, undefined)
    assert.ok(init.signal)
    return Response.json({ status: 'ok', message: { DOI: publicDoi, title: ['Sample title'], author: [{ given: 'Jane', family: 'Doe' }] } })
  })
  const local = await run('doi', publicDoi)
  assert.match(local.summary!, /未联网/)
  assert.equal(local.text, publicDoi)
  for (const invalid of [
    'https://doi.org/' + publicDoi, 'doi:' + publicDoi, publicDoi + '?a=b', '10.1234/../private', '10.1038/a b',
    publicDoi + '\n' + publicDoi, '10.123/abc', '10.1000/' + 'a'.repeat(300), '10.1234//x', '10.1234/a#b',
  ]) await assert.rejects(run('doi', invalid, { confirm: true }), /纯 DOI/)
  await assert.rejects(run('doi', publicDoi, { confirm: 'yes' }))
  assert.equal(requests.mock.calls.length, 0)
  const result = await run('doi', publicDoi, { confirm: true })
  assert.match(result.text!, /Jane Doe/)
  assert.equal(requests.mock.calls.length, 1)
  await run('doi', publicDoi)
  assert.equal(requests.mock.calls.length, 1)
})

test('science.doi · 无记录、限流、错误响应、不同 DOI 和超限响应均终止，不自动重试', async t => {
  const responses = [
    new Response(null, { status: 404 }), new Response(null, { status: 429 }), new Response('not JSON'),
    Response.json({ status: 'ok', message: { DOI: '10.1234/wrong' } }),
    new Response('x', { headers: { 'content-length': '3000000' } }), new Response('x'.repeat(2 * 1024 * 1024 + 1)),
  ]
  const requests = t.mock.method(globalThis, 'fetch', async () => responses.shift()!)
  for (const error of [/未收录/, /限制/, /可识别/, /不符/, /超过/, /超过/]) {
    await assert.rejects(run('doi', publicDoi, { confirm: true }), error)
  }
  assert.equal(requests.mock.calls.length, 6)
})

test('science.doi · 自愿联网验证 Crossref 公开示例文献', {
  skip: process.env.SUPER_SLIME_TEST_CROSSREF !== '1' && '仅 SUPER_SLIME_TEST_CROSSREF=1 时访问 Crossref',
}, async () => {
  const item = await run('doi', publicDoi, { confirm: true })
  assert.match(item.text!, /Measured measurement/i)
  assert.match(item.text!, /2009/)
  assert.equal(item.table?.rows.find(row => row[0] === 'DOI')?.[1], publicDoi)
})
