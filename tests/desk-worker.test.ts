import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import iconv from 'iconv-lite'
import type { Options, Result } from '../src/shared/plugin.js'
import type { WorkerMessage } from '../src/shared/types.js'

const root = await mkdtemp(join(tmpdir(), 'super-slime 文本工具 进程 '))
const worker = process.env.SUPER_SLIME_TEST_WORKER ? resolve(process.env.SUPER_SLIME_TEST_WORKER) : join(root, 'worker.mjs')
before(async () => {
  if (process.env.SUPER_SLIME_TEST_WORKER) return
  await build({
    entryPoints: { worker: 'src/main/worker.ts', 'plugins/desk': 'src/plugins/desk/index.ts' },
    outdir: root, platform: 'node', target: 'node24', format: 'esm', bundle: true,
    splitting: true, minify: true, outExtension: { '.js': '.mjs' }, chunkNames: 'chunks/[name]-[hash]',
    banner: { js: [
      "import { createRequire as _req } from 'node:module'",
      "import { fileURLToPath as _file } from 'node:url'",
      "import { dirname as _dir } from 'node:path'",
      'var require=_req(import.meta.url),__filename=_file(import.meta.url),__dirname=_dir(__filename)',
    ].join(';') + ';' },
  })
})
after(() => rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 }))

let counter = 0
function run(steps: [string, Options?][], text = '', files: string[] = [], cancel = false): Promise<Result> {
  return new Promise((resolveResult, reject) => {
    const area = join(root, '用例 ' + ++counter)
    const child = fork(worker, [], {
      cwd: root, silent: true, env: { ...process.env, NODE_PATH: '' },
      serialization: 'advanced', execArgv: ['--max-old-space-size=384'],
    })
    let output: Result | undefined
    let error = '', detail = '', progress = -1
    const timer = setTimeout(() => { error = '任务进程超时'; child.kill() }, 45_000)
    child.stdout?.resume()
    child.stderr?.on('data', bytes => { detail = (detail + String(bytes)).slice(-800) })
    child.once('error', err => { clearTimeout(timer); reject(err) })
    child.on('message', (m: WorkerMessage) => {
      if (m.kind === 'progress') {
        if (m.fraction < progress || m.fraction < 0 || m.fraction > 1) error = '进度超出范围'
        progress = m.fraction
      }
      if (m.kind === 'child') error = '文本工具意外启动外部程序'
      if (m.kind === 'complete' || m.kind === 'error') {
        if (m.kind === 'complete') output = m.result
        else error = m.message
        if (child.connected) child.disconnect()
      }
    })
    child.once('exit', code => {
      clearTimeout(timer)
      if (error) reject(new Error(error))
      else if (!output || code !== 0 || progress < 0) reject(new Error('任务进程退出异常 ' + code + ' ' + detail))
      else resolveResult(output)
    })
    child.send({ type: 'run', job: {
      files, text, steps: steps.map(([id, options]) => ({ id, options: options ?? {} })),
      engines: {}, groups: steps.map(() => 'desk'), temp: join(area,'中间 结果'), out: join(area,'输出 文本'),
    } })
    if (cancel) child.send({ type: 'cancel' })
  })
}

test('bundled worker chains JSON Lines, YAML, CSV, Markdown and XML without external engines', async () => {
  const converted = await run([
    ['dev.convert', { from: 'jsonl', to: 'yaml' }],
    ['dev.convert', { from: 'yaml', to: 'csv' }],
    ['dev.table'],
    ['document.markdown'],
  ], '{"编号":9007199254740993,"备注":"中文"}\n{"编号":2,"备注":"🌱"}\n')
  assert.equal(converted.markdown,'| 编号 | 备注 |\n| --- | --- |\n| 9007199254740993 | 中文 |\n| 2 | 🌱 |')
  const xml = await run([
    ['dev.convert', { from: 'xml', to: 'json' }],
    ['dev.json', { sort: true, indent: '0' }],
  ], '<项目><编号>001</编号></项目>')
  assert.equal(xml.text,'{"项目":{"编号":"001"}}')
})

test('bundled worker performs copy-only GBK conversion and literal replacement in Chinese paths', async () => {
  const path = join(root,'原稿 报告.txt')
  const original = iconv.encode('命名 项目 01\r\n项目 02\r\n','gbk')
  await writeFile(path, original, { flag:'wx' })
  const output = await run([
    ['document.encoding', { from: 'gb18030', to: 'utf8bom' }],
    ['document.replace', { find:'项目', replacement:'工程' }],
  ], '', [path])
  assert.deepEqual(await readFile(output.files![0]),Buffer.from('\ufeff命名 工程 01\r\n工程 02\r\n'))
  assert.deepEqual(await readFile(path), original)
})

test('bundled worker resolves local SQL, color and diff modules and exits after cancellation and errors', async () => {
  const sql = await run([['dev.sql'], ['document.diff', { other:'SELECT\n  1' }]], 'select 1')
  assert.ok(sql.diff?.every(d => d.kind === 'same'))
  const color = await run([['dev.color']], 'rgb(0, 100, 127)')
  assert.match(color.text!, /^#00647f/)
  await assert.rejects(run([['dev.json']], '{bad}'), /JSON/)
  await assert.rejects(run([['dev.lines', {order:'asc'}]], 'a\n'.repeat(40_000), [], true), /取消|abort/i)
})

test('bundled worker rejects excessive nested data and handles a substantial natural-sort batch on a bounded heap', async () => {
  await assert.rejects(run([['dev.convert', { from:'json', to:'yaml' }]], '['.repeat(5000)+'0'+']'.repeat(5000)), /嵌套/)
  const reverse = Array.from({length: 100_000}, (_,i) => '编号'+(100_000-i)).join('\n')
  const output = await run([['dev.lines', {order:'asc'}], ['document.count']],reverse)
  assert.equal(output.table?.rows.find(r=>r[0]==='行数')?.[1],100_000)
  assert.equal(output.table?.rows.find(r=>r[0]==='汉字')?.[1],200_000)
})
