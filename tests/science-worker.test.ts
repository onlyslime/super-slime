/** Regression coverage for production-only CommonJS default exports and workflow IPC. */
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import type { Options, Result } from '../src/shared/plugin.js'
import type { WorkerMessage } from '../src/shared/types.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime 科研 模块回归 '))
const worker = process.env.SUPER_SLIME_TEST_WORKER ? resolve(process.env.SUPER_SLIME_TEST_WORKER) : join(dir, 'worker.mjs')
const sample = join(dir, '实验 数据.csv')
const source = '组别,读数\n华东,12\n华北,18\n华东,12\n华南,24\n'
const bib = '@article{sample2025, title={温度变化}, author={王, 艺}, year=2025, tag={自定义}}'
let count = 0

before(async () => {
  if (!process.env.SUPER_SLIME_TEST_WORKER) {
    const built = await build({
      entryPoints: { worker: 'src/main/worker.ts', 'plugins/science': 'src/plugins/science/index.ts' },
      outdir: dir, bundle: true, minify: true, splitting: true, format: 'esm', target: 'node24', platform: 'node',
      outExtension: { '.js': '.mjs' }, chunkNames: 'chunks/[name]-[hash]', charset: 'utf8', metafile: true,
      banner: { js: [
        "import { createRequire as __req } from 'node:module'",
        "import { fileURLToPath as __file } from 'node:url'",
        "import { dirname as __dir } from 'node:path'",
        'var require=__req(import.meta.url),__filename=__file(import.meta.url),__dirname=__dir(__filename)',
      ].join(';') + ';' },
    })
    assert.equal(Object.keys(built.metafile.inputs).some(path => /node_modules[\\/](?:buffers|unzipper)[\\/]/.test(path)), false)
  }
  await writeFile(sample, source)
})
after(async () => {
  try { assert.equal(await readFile(sample, 'utf8'), source) }
  finally { await rm(dir, { recursive: true, force: true, maxRetries: 5 }) }
})

type Step = [name: string, options?: Options]
function job(steps: Step[], text = '', files: string[] = [], cancel = false): Promise<Result> {
  const task = join(dir, '任务 ' + ++count)
  return new Promise((accept, reject) => {
    const child = fork(worker, [], {
      execPath: process.env.SUPER_SLIME_TEST_NODE ?? process.execPath,
      execArgv: ['--max-old-space-size=768'], silent: true, serialization: 'advanced', cwd: dir,
      env: { ...process.env, NODE_PATH: '' },
    })
    const active = new Set<number>()
    let result: Result | undefined, error = '', stderr = '', progress = 0
    const timer = setTimeout(() => { error = '科研工具执行超时'; child.kill() }, 60000)
    child.stdout?.resume()
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-1024) })
    child.once('error', e => { clearTimeout(timer); reject(e) })
    child.on('message', (message: WorkerMessage) => {
      if (message.kind === 'child') message.alive ? active.add(message.pid) : active.delete(message.pid)
      if (message.kind === 'progress') {
        if (!progress && cancel && child.connected) child.send({ type: 'cancel' })
        progress++
      }
      if (message.kind === 'complete') result = message.result
      if (message.kind === 'error') error = message.message
      if ((result || error) && child.connected) child.disconnect()
    })
    child.once('exit', code => {
      clearTimeout(timer)
      if (active.size || code !== 0) return reject(new Error(`后台进程异常退出 ${code} ${stderr}`))
      if (error) return reject(new Error(error))
      if (!result || !progress) return reject(new Error('未收到科研任务结果或进度 ' + stderr))
      accept(result)
    })
    child.send({
      type: 'run', job: {
        files, text, steps: steps.map(([name, options = {}]) => ({ id: 'science.' + name, options })),
        temp: join(task, '临时'), out: join(task, '输出'), engines: {}, groups: steps.map(() => 'science'),
      },
    })
  })
}

test('科研打包进程 · 计算器串联单位换算、函数绘图与离线排版', async () => {
  const answer = await job([['calculator'], ['unit']], 'sqrt(9+16)\n2^5')
  assert.equal(answer.text, '500\n3200')
  const graph = await job([['plot', { xMin: -1, xMax: 1, points: 3 }]], 'x^2')
  assert.deepEqual(graph.chart?.series[0].values, [1, 0, 1])
  const formula = await job([['latex']], '\\sqrt{5}')
  assert.equal(formula.latex, '\\sqrt{5}')
})

test('科研打包进程 · CSV 清洗 → XLSX → 统计、图表与数据转换', async () => {
  const book = await job([['clean', { format: 'xlsx', numeric: true }]], '', [sample])
  assert.equal(book.files?.length, 1)
  const table = await job([['preview']], '', book.files)
  assert.deepEqual(table.table?.rows, [['华东', 12], ['华北', 18], ['华南', 24]])
  const stats = await job([['convert', { format: 'tsv' }], ['stats']], '', book.files)
  assert.equal(stats.table?.rows[0][5], 18)
  const graph = await job([['chart']], '', book.files)
  assert.deepEqual(graph.chart?.series[0].values, [12, 18, 24])
})

test('科研打包进程 · BibTeX 分块加载、文献库合并和 DOI 默认离线', async () => {
  const entry = await job([['bibtex']], bib)
  assert.match(entry.text!, /自定义/)
  const file = join(dir, '中文 文献.bib')
  await writeFile(file, entry.text!)
  const items = await job([['bibliography', { format: 'json', dedup: 'key' }]], '', [file, file])
  const records = JSON.parse(await readFile(items.files![0], 'utf8'))
  assert.equal(records.length, 1)
  assert.equal(records[0].title, '温度变化')
  const offline = await job([['doi']], '10.1038/nphys1170')
  assert.match(offline.summary!, /未联网/)
})

test('科研打包进程 · 可取消文件转换，受限函数拒绝执行', async () => {
  await assert.rejects(job([['convert']], '', [sample], true), /abort|取消/i)
  await assert.rejects(job([['calculator']], 'ones(1000)'), /不支持/)
})
