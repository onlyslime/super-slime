/** Validate lazy imports and native resolution in a real, isolated, minified worker process. */
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import type { Options, Result } from '../src/shared/plugin.js'
import type { WorkerMessage } from '../src/shared/types.js'

const dir = await mkdtemp(join(tmpdir(), 'super-slime PDF 进程 '))
const worker = process.env.SUPER_SLIME_TEST_WORKER ?? join(dir, 'worker.mjs')
const sample = join(dir, '两页 英文.pdf')
const tesseract = process.env.SUPER_SLIME_TEST_TESSERACT ?? resolve('.cache/engines/tesseract-5.5.3/tesseract.exe')
const requiresOcr = { skip: existsSync(tesseract) ? false : '未配置测试组件 tesseract' }
const local = createRequire(import.meta.url)
const runtime = {
  tesseract,
  pdfjs: local.resolve('pdfjs-dist/legacy/build/pdf.mjs'),
  canvas: local.resolve('@napi-rs/canvas'),
}
type Step = { id: string; options?: Options }

before(async () => {
  if (!process.env.SUPER_SLIME_TEST_WORKER) {
    // Build outside the project. There are no ancestor node_modules folders, so require must honor NODE_PATH.
    await build({
      entryPoints: { worker: 'src/main/worker.ts', 'plugins/pdf': 'src/plugins/pdf/index.ts' },
      outdir: dir, platform: 'node', target: 'node24', format: 'esm', bundle: true, minify: true,
      splitting: true, outExtension: { '.js': '.mjs' }, chunkNames: 'chunks/[name]-[hash]',
      external: ['sharp', '@napi-rs/canvas', 'pdfjs-dist'],
      banner: { js: [
        "import { createRequire as _req } from 'node:module'",
        "import { fileURLToPath as _file } from 'node:url'",
        "import { dirname as _dir } from 'node:path'",
        'var require=_req(import.meta.url),__filename=_file(import.meta.url),__dirname=_dir(__filename)',
      ].join(';') + ';' },
    })
  }
  assert.ok(existsSync(worker))
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.HelveticaBold)
  for (const line of ['ARCHIVE 24680', 'REPORT 13579']) {
    pdf.addPage([540, 180]).drawText(line, { x: 40, y: 70, size: 42, font })
  }
  await writeFile(sample, await pdf.save())
})
after(async () => rm(dir, { force: true, recursive: true, maxRetries: 4, retryDelay: 150 }))

let serial = 0
function start(steps: Step[], files = [sample], cancel = false, engines: Record<string, string> = runtime): Promise<Result> {
  return new Promise((ok, fail) => {
    const task = join(dir, '作业 ' + ++serial)
    const child = fork(worker, [], {
      silent: true, serialization: 'advanced', execArgv: ['--max-old-space-size=768'],
      env: { ...process.env, NODE_PATH: Object.keys(engines).length ? resolve('node_modules') : '' },
    })
    const pids = new Set<number>()
    let output: Result | undefined
    let error = '', stderr = '', progress = -1, started = 0
    const timer = setTimeout(() => {
      error = 'Worker timeout'
      child.kill()
    }, 60_000)
    child.stdout?.resume()
    child.stderr?.on('data', data => { stderr = (stderr + String(data)).slice(-1000) })
    child.once('error', e => { clearTimeout(timer); fail(e) })
    child.on('message', (event: WorkerMessage) => {
      if (event.kind === 'progress') progress = event.fraction
      if (event.kind === 'child') {
        if (event.alive) {
          pids.add(event.pid)
          // Let the first --list-langs probe finish and cancel the actual OCR process.
          if (cancel && ++started === 2) child.send({ type: 'cancel' })
        } else pids.delete(event.pid)
      }
      if (event.kind === 'complete' || event.kind === 'error') {
        if (event.kind === 'complete') output = event.result
        else error = event.message
        if (child.connected) child.disconnect()
      }
    })
    child.once('exit', code => {
      clearTimeout(timer)
      if (pids.size) return fail(new Error('执行组件未释放'))
      if (error) return fail(new Error(error))
      if (!output || code !== 0 || progress < 0) return fail(new Error('Worker exited ' + code + ' ' + stderr))
      ok(output)
    })
    child.send({ type: 'run', job: {
      files, text: '', steps, engines, temp: join(task, '临时'), out: join(task, '输出'),
      groups: steps.map(() => 'pdf'),
    } })
  })
}

test('minified worker lazily loads CJK markup, PDF.js, embedded resources and static fonts from a Chinese path', async () => {
  const input = join(dir, '离线 报告.md')
  await writeFile(input, '# 本地报告\n\n中文正文测试。')
  const result = await start([
    { id: 'document.convert', options: { target: 'docx' } },
    { id: 'document.convert', options: { target: 'pdf' } },
    { id: 'pdf.watermark', options: { watermark: '仅供参考' } },
    { id: 'pdf.text' },
  ], [input])
  const text = (await readFile(result.files![0], 'utf8')).replace(/\s/g, '')
  assert.ok(text.includes('本地报告') && text.includes('中文正文测试') && text.includes('仅供参考'))
})

test('minified worker chains PDF split → OCR → text, with real components and released child processes', requiresOcr, async () => {
  const result = await start([
    { id: 'pdf.split' },
    { id: 'pdf.ocr', options: { format: 'pdf', language: 'eng', psm: '6', dpi: 144 } },
    { id: 'pdf.text' },
  ])
  assert.equal(result.files?.length, 2)
  const texts = await Promise.all(result.files!.map(file => readFile(file, 'utf8')))
  assert.match(texts[0].replace(/\s/g,''), /ARCHIVE24680/)
  assert.match(texts[1].replace(/\s/g,''), /REPORT13579/)
})

test('worker cancellation stops OCR and lets the process exit', requiresOcr, async () => {
  await assert.rejects(start([{ id: 'pdf.ocr', options: { language: 'eng' } }], [sample], true), /取消|abort/i)
})

test('lightweight worker runs structural compression without PDF.js or Sharp and detects missing rendering engine', async () => {
  const result = await start([{ id: 'pdf.compress', options: { mode: 'structure' } }], [sample], false, {})
  const pdf = await PDFDocument.load(await readFile(result.files![0]))
  assert.equal(pdf.getPageCount(), 2)
  await assert.rejects(start([{ id: 'pdf.text' }], [sample], false, {}), /pdfjs/i)
})

test('worker extracts transparent pixels and compares pages using just PDF.js plus Canvas', async () => {
  const { default: sharp } = await import('sharp')
  const rgba = Buffer.from([20,148,222,128,255,70,0,64,12,3,4,200,31,29,27,127])
  const pixels = await sharp(rgba, { raw: { width: 2, height: 2, channels: 4 } }).png().toBuffer()
  const doc = await PDFDocument.create()
  const image = await doc.embedPng(pixels)
  doc.addPage([98, 160]).drawImage(image, { x: 8, y: 10, width: 80, height: 80 })
  const path = join(dir, '透明图像.pdf')
  await writeFile(path, await doc.save())
  const result = await start([{ id: 'pdf.images' }], [path])
  assert.deepEqual(await sharp(result.files![0]).ensureAlpha().raw().toBuffer(), rgba)
  const comparison = await start([{ id: 'pdf.visual' }], [path, sample])
  assert.match(comparison.summary!, /发现 2 页/)
})

test('document conversion can omit embedded pictures if the optional image engine is absent', async () => {
  const html = join(dir, '内嵌图片.html')
  const { default: sharp } = await import('sharp')
  const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#789abc' } }).png().toBuffer()
  await writeFile(html, `<p>测试</p><img src="data:image/png;base64,${image.toString('base64')}" alt="图例">`)
  const step = { id: 'document.convert', options: { target: 'html', images: false } }
  const result = await start([step], [html], false, {})
  assert.doesNotMatch(await readFile(result.files![0], 'utf8'), /<img/)
  if (!process.env.SUPER_SLIME_TEST_WORKER) {
    await assert.rejects(start([{ id: step.id, options: { target: 'html', images: true } }], [html], false, {}), /sharp.*保留嵌入的位图/)
  }
})
