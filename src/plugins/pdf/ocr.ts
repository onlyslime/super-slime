import { existsSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '../../shared/plugin.js'
import { batch, choice, ext, integer, pageStatus, save, stem } from './common.js'
import { blankPdf, openPdf, savePdf } from './pages.js'

export async function ocr(ctx: Context) {
  const exe = ctx.engine('tesseract')
  const lang = choice(ctx.options.language, ['chi_sim+eng', 'eng', 'chi_sim', 'chi_tra', 'jpn', 'kor', 'deu', 'fra'])
  const psm = choice(ctx.options.psm, ['3', '6', '11', '7'])
  const dpi = integer(ctx.options.dpi, 200, 72, 400)
  const pdfMode = choice(ctx.options.format, ['txt', 'pdf']) === 'pdf'
  const langDir = join(dirname(exe), 'tessdata')
  const config = existsSync(langDir) ? ['--tessdata-dir', langDir] : []
  const { stdout, stderr } = await ctx.exec('tesseract', ['--list-langs', ...config], { timeout: 30_000 })
  const installed = new Set((stdout + '\n' + stderr).split(/\r?\n/).map(s => s.trim()))
  const missing = lang.split('+').filter(l => !installed.has(l))
  if (missing.length) throw new Error(`Tesseract 缺少 ${missing.join('、')} 语言包。请将对应的 .traineddata 文件放入 tessdata 目录，或更换识别语言。`)

  let counter = 0
  return batch(ctx, async (file, report) => {
    const text: string[] = []
    const target = pdfMode ? await blankPdf() : undefined
    const recognize = async (data: Buffer) => {
      ctx.signal.throwIfAborted()
      // Relative ASCII names prevent CLI encoding failures on Windows. The task owns its scratch directory.
      const base = 'scan-' + ++counter
      const source = join(ctx.tempDir, base + '.png')
      const output = join(ctx.tempDir, base + (pdfMode ? '.pdf' : '.txt'))
      await writeFile(source, data, { flag: 'wx', signal: ctx.signal })
      try {
        const args = [base + '.png', base, ...config, '-l', lang, '--dpi', String(dpi), '--psm', psm]
        if (pdfMode) args.push('-c', 'tessedit_create_pdf=1')
        await ctx.exec('tesseract', args, { cwd: ctx.tempDir, timeout: 5 * 60_000 })
        if (target) {
          const doc = await openPdf(output)
          for (const page of await target.copyPages(doc, doc.getPageIndices())) target.addPage(page)
        } else {
          const content = await readFile(output, 'utf8')
          text.push(content.trim())
        }
      } finally {
        await Promise.all([source, output].map(path => unlink(path).catch(() => undefined)))
      }
    }
    if (ext(file) === 'pdf') {
      const { eachPage } = await import('./reader.js')
      await eachPage(ctx, file, report, async (_page, _total, renderAt) => {
        const canvas = await renderAt(dpi)
        await recognize(await canvas.encode('png'))
      })
    } else {
      const { default: sharp } = await import('sharp')
      const options = { limitInputPixels: 48_000_000 }
      const metadata = await sharp(file, options).metadata()
      const total = metadata.format === 'tiff' ? metadata.pages ?? 1 : 1
      for (let i = 0; i < total; i++) {
        report(i / total, pageStatus(i + 1, total))
        const image = sharp(file, { ...options, page: i }).autoOrient().flatten({ background: 'white' })
        await recognize(await image.png().toBuffer())
      }
    }
    if (target) return savePdf(ctx, stem(file) + '_OCR', target)
    if (!text.some(line => line.length)) throw new Error('没有识别出文字。请检查语言、清晰度和版面模式。')
    return save(ctx, stem(file) + '_OCR.txt', text.join('\n\f\n') + '\n')
  })
}
