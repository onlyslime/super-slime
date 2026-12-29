/** Exercise the minified browser module with a strict CSP and no network. */
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { tsImport } from 'tsx/esm/api'

const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
    .map(root => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
].find(candidate => candidate && existsSync(candidate))
const origin = 'https://slime-bibliography.test/'
const requests = [], pageErrors = []
let browser, context, page

before(async () => {
  assert.ok(edge, '需要 Microsoft Edge 或 SUPER_SLIME_TEST_EDGE')
  const bundle = await build({
    entryPoints: ['mobile/plugins/bibtex.ts'], bundle: true, platform: 'browser', target: 'chrome120',
    format: 'iife', globalName: 'mobileBibliography', minify: true, write: false, metafile: true,
    charset: 'utf8', legalComments: 'eof',
  })
  const inputs = Object.keys(bundle.metafile.inputs)
  assert.ok(inputs.includes('src/shared/bibliography.ts'))
  assert.ok(inputs.some(path => path.includes('@citation-js/plugin-bibtex/')))
  for (const name of inputs) {
    assert.doesNotMatch(name, /src\/plugins\/science|plugin-(?:doi|wikidata|csl)|exceljs|node_modules\/citation-js\//)
  }
  const script = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  const digest = createHash('sha256').update(script).digest('base64')
  browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--disable-background-networking'] })
  context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    offline: true, serviceWorkers: 'block',
  })
  await context.route(/^https?:/, route => {
    if (route.request().url() === origin) return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset=utf-8><script>' + script + '</script>',
      headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'sha256-" + digest + "'" },
    })
    requests.push(route.request().url())
    return route.abort()
  })
  await context.addInitScript(() => {
    globalThis.networkCalls = []
    const deny = () => { networkCalls.push('network'); throw Error('禁止联网') }
    globalThis.fetch = deny
    XMLHttpRequest.prototype.open = deny
    navigator.sendBeacon = deny
  })
  page = await context.newPage()
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.goto(origin)
  assert.deepEqual(await page.evaluate(() => mobileBibliography.default.map(t => t.id)), ['science.bibtex', 'science.bibliography'])
  console.log('Edge', browser.version(), 'mobile-bibtex', Buffer.byteLength(script), 'B',
    gzipSync(script, { level: 9 }).length, 'B gzip')
})

after(async () => {
  try {
    if (page) assert.deepEqual(await page.evaluate(() => networkCalls), [])
    assert.deepEqual(requests, [])
    assert.deepEqual(pageErrors, [])
  } finally {
    await context?.close()
    await browser?.close()
  }
})

async function invoke({ task = 'bibtex', text = '', options = {}, files = [], stop = -1 } = {}) {
  return page.evaluate(async ({ task, text, options, files, stop }) => {
    const tool = mobileBibliography.default.find(t => t.id === 'science.' + task)
    const inputs = files.map(({ name, data }) => new File([Array.isArray(data) ? new Uint8Array(data) : data], name))
    const updates = [], controller = new AbortController()
    if (stop === 0) controller.abort()
    try {
      const result = await tool.run({
        files: inputs, text, options, signal: controller.signal,
        progress(fraction, message) {
          updates.push(fraction)
          if (!message) throw Error('缺少进度说明')
          if (stop > 0 && fraction >= stop) controller.abort()
        },
      })
      const output = result.outputs?.[0]
      return {
        text: result.text, table: result.table, summary: result.summary, updates, original: await Promise.all(inputs.map(f => f.text())),
        filename: output?.name, body: await output?.blob.text(), type: output?.blob.type, count: result.outputs?.length,
      }
    } catch (err) { return { error: err.message, code: err.name, updates } }
  }, { task, text, options, files, stop })
}

const first = '@article{demo12, title={中文 {ABC} 测量}, author={李, 明 and Doe, Jane}, year=2024, doi={10.1234/TestA}, custom={自定义}, url={https://example.invalid/ref}}'
const later = '@book{demo2, title={工具手册}, editor={王, 芳}, year={2026}, publisher={试验出版社}}'
const copy = '@article{dupe, title={重复记录}, author={李, 明}, year=2023, doi={https://doi.org/10.1234/testa}}'
const source = [first, later, copy].join('\n')
const library = [{ name: '科研 笔记 甲.BIB', data: '\ufeff' + first }, { name: '乙 01.bibtex', data: [copy, later].join('\n') }]

test('桌面与触屏浏览器的字段、结果、预览和摘要一致', async () => {
  const { bibliography } = await tsImport('../src/plugins/science/bibliography.ts', import.meta.url)
  const describe = ({ id, input, output, fields, maxFiles, extensions }) => ({
    id, input, output, fields, maxFiles, extensions,
  })
  const mobile = await page.evaluate(() => mobileBibliography.default.map(
    ({ id, input, output, fields, maxFiles, extensions }) => ({ id, input, output, fields, maxFiles, extensions }),
  ))
  assert.deepEqual(mobile, bibliography.map(describe))
  const desktop = bibliography.find(t => t.id === 'science.bibtex')
  for (const format of ['bib', 'json', 'txt']) {
    const options = { query: '', dedup: 'doi', sort: 'key', format }
    const reference = await desktop.run({ text: source, options, files: [], signal: new AbortController().signal, progress() {} })
    const result = await invoke({ text: source, options })
    assert.equal(result.text, reference.text)
    assert.deepEqual(result.table, reference.table)
    assert.equal(result.summary, reference.summary)
  }
})

test('BibTeX 文本默认格式、扩展字段、嵌套中英文和选择性排序', async () => {
  const raw = await invoke({ text: source })
  assert.equal(raw.error, undefined)
  assert.equal(raw.filename, '整理后的文献.bib')
  assert.equal(raw.body, raw.text + '\n')
  assert.deepEqual(raw.table.rows.map(row => row[0]), ['demo12', 'demo2', 'dupe'])
  assert.match(raw.text, /中文 \{ABC\} 测量/)
  assert.match(raw.text, /custom = \{自定义\}/)
  const sorted = await invoke({ text: source, options: { sort: 'year', dedup: 'doi', format: 'txt' } })
  assert.equal(sorted.text, 'demo2\ndemo12')
  assert.equal(sorted.body, 'demo2\ndemo12\n')
  assert.match(sorted.summary, /保留 2\/3 条文献 · 去重 1 条/)
  assert.equal(sorted.updates.at(-1), 1)
  assert.deepEqual(sorted.updates, [...sorted.updates].sort((a, b) => a - b))
})

test('中文文件名、UTF-8 BOM、多库合并、原件不变和 BibTeX → CSL JSON 回读', async () => {
  const merged = await invoke({ task: 'bibliography', files: library, options: { sort: 'key', dedup: 'doi' } })
  assert.equal(merged.error, undefined)
  assert.equal(merged.count, 1)
  assert.equal(merged.text, undefined)
  assert.deepEqual(merged.original, [first, library[1].data])
  assert.equal(merged.filename, '整理后的文献.bib')
  assert.deepEqual(merged.table.rows.map(row => row[0]), ['demo2', 'demo12'])
  assert.match(merged.body, /custom = \{自定义\}/)
  assert.doesNotMatch(merged.body, /dupe/)
  const json = await invoke({ task: 'bibliography', files: [{ name: merged.filename, data: merged.body }], options: { format: 'json' } })
  assert.equal(json.filename, '整理后的文献.json')
  assert.match(json.type, /^application\/json/)
  const [book, article] = JSON.parse(json.body)
  assert.equal(book.title, '工具手册')
  assert.equal(article.DOI, '10.1234/TestA')
  assert.equal(article.URL, 'https://example.invalid/ref')
  assert.equal(article.author.length, 2)
})

test('关键词、引用键去重、重复提醒、缺 DOI 回退和排序', async () => {
  for (const [query, expected] of [['李', 'demo12\ndupe'], ['王', 'demo2'], ['2026', 'demo2'], ['dEmO12', 'demo12'], ['10.1234/testa', 'demo12\ndupe']]) {
    const r = await invoke({ text: source, options: { query, format: 'txt' } })
    assert.equal(r.text, expected)
  }
  const keep = await invoke({ text: later + '\n' + later })
  assert.match(keep.summary, /重复引用键/)
  for (const dedup of ['key', 'doi']) {
    const r = await invoke({ text: later + '\n' + later, options: { dedup, format: 'json' } })
    assert.equal(JSON.parse(r.text).length, 1)
  }
  const sorted = await invoke({ text: '@book{B,title={B}}\n@book{A,title={A}}', options: { sort: 'title', format: 'txt' } })
  assert.equal(sorted.text, 'A\nB')
})

test('文本和文件边界、非 UTF-8、格式错误、DOI 和 URL 均不触发联网', async () => {
  for (const text of ['', '10.1000/example', 'https://example.invalid/data', '{"url":"https://example.invalid"}',
    '@article{bad,title=}', '@article{bad,title={unfinished}', '@string{x="a"}\n' + first,
    '@preamble{"x"}\n' + first, '@book{deep,title={' + '{'.repeat(49) + 'a' + '}'.repeat(51),
    '@book{' + 'x'.repeat(201) + ', title={键太长}}',
    '@book{many,' + Array.from({ length: 129 }, (_, i) => 'item' + i + '={1}').join(',') + '}',
    '@book{nul,title={a\0b}}', '@book{a,title={' + '字'.repeat(700000) + '}}']) {
    const out = await invoke({ text })
    assert.ok(out.error, text.slice(0, 36))
  }
  for (const options of [{ query: '不存在的记录' }, { query: 'a'.repeat(257) }, { sort: 'bad' }, { dedup: 'bad' }, { format: 'html' }]) {
    assert.ok((await invoke({ text: source, options })).error)
  }
  for (const files of [[], [{ name: '空.bib', data: '' }], [{ name: '文本.txt', data: first }],
    Array(25).fill(library[0]), [{ name: '甲.bib', data: 'a'.repeat(1048576) }, { name: '乙.bib', data: 'b'.repeat(1048577) }]]) {
    assert.ok((await invoke({ task: 'bibliography', files })).error)
  }
  const bad = await invoke({ task: 'bibliography', files: [library[0], { name: '坏文件.bib', data: [255, 194, 0] }] })
  assert.match(bad.error, /第 2 个文献库.*UTF-8/)
  assert.equal(bad.body, undefined)
})

test('批量上限、表格预览与完整导出的数量相互独立', async () => {
  const entries = Array.from({ length: 1001 }, (_, i) => `@book{n${i}, title={文献 ${i}}}`)
  const r = await invoke({ text: entries.slice(0, 1000).join('\n'), options: { format: 'txt' } })
  assert.equal(r.error, undefined)
  assert.equal(r.table.rows.length, 200)
  assert.equal(r.text.split('\n').length, 1000)
  assert.match(r.summary, /预览前 200 条/)
  assert.match((await invoke({ text: entries.join('\n') })).error, /1000/)
  const files = [entries.slice(0, 501), entries.slice(501)].map((rows, i) => ({ name: i + '.bib', data: rows.join('\n') }))
  assert.match((await invoke({ task: 'bibliography', files })).error, /1000/)
  const full = await invoke({ task: 'bibliography', files: Array(24).fill(library[0]), options: { dedup: 'key', format: 'txt' } })
  assert.equal(full.body, 'demo12\n')
})

test('读取前、文件之间、准备导出阶段均可取消并重新执行', async () => {
  for (const stop of [0, 0.4, 0.82, 0.96]) {
    const aborted = await invoke({ task: 'bibliography', files: library, stop })
    assert.equal(aborted.code, 'AbortError')
    assert.equal(aborted.body, undefined)
  }
  assert.equal((await invoke({ text: first, options: { format: 'txt' } })).text, 'demo12')
})
