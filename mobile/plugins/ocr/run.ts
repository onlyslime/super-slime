import type { MobileContext, MobileOutput, MobileResult } from '../../plugin.js'
import { extension, turn, unique } from '../files/shared.js'
import { stem } from '../images/core.js'
import type { Session } from '../pdf/engine.js'
import { pages } from '../pdf/shared.js'
import { withOcr, type Recognize } from './client.js'
import { photo, sheet, type Budget, type Picture } from './picture.js'

function normalize(value: string, compact: boolean) {
  const clean = value.replace(/\r\n?/g, '\n').replace(/\f/g, '').trim()
  return compact ? clean.replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu, '$1') : clean
}

async function files(ctx: MobileContext, recognize: Recognize, reader?: Session): Promise<MobileResult> {
  const outputs: MobileOutput[] = [], rows: (string | number)[][] = [], previews: string[] = []
  const left: Budget = { count: 8, pixels: 18_000_000 }
  const allocate = unique(ctx.files)
  let total = 0, blank = 0
  for (const [index, file] of ctx.files.entries()) {
    const report = (v: number, detail: string) =>
      ctx.progress(.1 + .89 * (index + v) / ctx.files.length, file.name + ' · ' + detail)
    const contents: string[] = []
    let nonempty = false
    const checkPages = (count: number) => {
      if ((left.count -= count) < 0) throw new Error('每批最多识别 8 页，每张图片计 1 页，请缩小页码范围')
    }
    const scan = async (render: () => Promise<Picture>, position: number, count: number, page?: number) => {
      const label = page ? `第 ${page} 页` : '图片'
      const tick = (v: number, text: string) => report((position + v) / count, label + ' · ' + text)
      tick(0, '准备画面')
      await turn(ctx.signal)
      const { png, dpi, width, height } = await render()
      tick(.15, '识别文字')
      const result = await recognize(png, dpi, v => tick(.15 + .84 * v, '识别文字'))
      ctx.signal.throwIfAborted()
      const text = normalize(result.text, Boolean(ctx.options.compact))
      const characters = Array.from(text.replace(/\s+/gu, '')).length
      if (!characters) blank++
      else nonempty = true
      if ((total += characters) > 240000) throw new Error('本批识别文字超过 24 万字符，请减少页数')
      rows.push([file.name, page ?? '图片', `${width} × ${height}`, characters, characters ? result.confidence : '未识别'])
      contents.push(page && count > 1 ? `【第 ${page} 页】\n${text}` : text)
      tick(1, characters ? `识别 ${characters} 字符` : '未识别到文字')
    }
    try {
      report(0, '读取本地文件')
      if (!file.size) throw new Error('不能识别空文件')
      if (extension(file) === 'pdf') {
        if (!reader) throw new Error('PDF 阅读组件未就绪')
        await reader.read(file, async pdf => {
          const selected = pages(ctx.options.pages, pdf.numPages)
          checkPages(selected.length)
          for (const [position, page] of selected.entries()) {
            await scan(() => sheet(ctx, pdf, reader, page, left), position, selected.length, page)
          }
        })
      } else {
        checkPages(1)
        await scan(() => photo(ctx, file, left), 0, 1)
      }
      if (!nonempty) continue
      const text = contents.join('\n\n')
      const name = allocate(stem(file) + '_识别.txt')
      outputs.push({ name, blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) })
      previews.push(ctx.files.length > 1 ? `【${file.name}】\n${text}` : text)
    } catch (error) {
      ctx.signal.throwIfAborted()
      throw new Error(file.name + ' · ' + (error instanceof Error ? error.message : '识别失败'))
    }
  }
  if (!outputs.length) throw new Error('未识别到文字，请检查图片方向、识别语言和版面模式')
  const text = previews.join('\n\n')
  return {
    outputs, text: text.length <= 40000 ? text : undefined,
    table: { columns: ['原文件', '页码', '识别尺寸', '字符数', '置信度（0–100）'], rows },
    summary: `已生成 ${outputs.length} 份文本 · 共 ${total} 字符` +
      (blank ? ` · ${blank} 页未识别到文字` : ' · 请核对原文'),
  }
}

export async function run(ctx: MobileContext): Promise<MobileResult> {
  const hasPdf = ctx.files.some(file => extension(file) === 'pdf')
  if (!hasPdf) return withOcr(ctx, recognize => files(ctx, recognize))
  const { withReader } = await import('../pdf/engine.js')
  try {
    return await withReader(ctx, session => withOcr(ctx, recognize => files(ctx, recognize, session)), 'visual')
  } catch (err) {
    ctx.signal.throwIfAborted()
    throw err
  }
}
