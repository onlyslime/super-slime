import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { degrees, rgb, StandardFonts } from 'pdf-lib'
import type { PDFDocument, PDFFont, PDFPage } from 'pdf-lib'
import type { Context } from '../../shared/plugin.js'
import { batch, choice, integer, pageList, pageStatus, stem } from './common.js'
import { openPdf, savePdf } from './pages.js'

/** Only permit editable/installed document embedding with subsetting, never ship Windows font files. */
function supportsEmbedding(data: Buffer) {
  let allowed = false
  for (let i = 12; i < 12 + data.readUInt16BE(4) * 16; i += 16) {
    const table = data.toString('ascii', i, i + 4)
    // In fontkit 1.1.1 a variable subset can yield missing contours even when extraction is correct.
    if (table === 'fvar') return false
    if (table === 'OS/2') {
      const fsType = data.readUInt16BE(data.readUInt32BE(i + 8) + 8)
      allowed = fsType === 0 || fsType === 8
    }
  }
  return allowed
}

export async function documentFont(doc: PDFDocument, text: string, bold = false): Promise<PDFFont> {
  if (/^[\x20-\x7e\r\n\t]*$/.test(text)) return doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica)
  const { default: fontkit } = await import('@pdf-lib/fontkit')
  const chars = new Set(text.replace(/[\t\r\n]/g, ''))
  const dirs = [join(process.env.SystemRoot || 'C:\\Windows', 'Fonts')]
  if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'))
  let firstMissing = ''
  const candidates = [
    ...(bold ? ['NotoSansSC-Bold.ttf', 'Dengb.ttf', 'NotoSerifSC-Bold.ttf'] : []),
    'NotoSansSC-Regular.ttf', 'Deng.ttf', 'NotoSerifSC-Regular.ttf', 'simhei.ttf', 'simfang.ttf',
    bold ? 'arialbd.ttf' : 'arial.ttf',
  ]
  for (const file of candidates.flatMap(name => dirs.map(dir => join(dir, name)))) {
    let bytes: Buffer, face: ReturnType<typeof fontkit.create>
    try {
      bytes = await readFile(file)
      if (!supportsEmbedding(bytes)) continue
      face = fontkit.create(bytes)
    } catch { continue }
    const missing = Array.from(chars).find(c => !face.hasGlyphForCodePoint(c.codePointAt(0)!))
    if (missing) {
      if (!firstMissing) firstMissing = missing
      continue
    }
    // Reuse the already parsed face, avoiding a second font parse and load.
    doc.registerFontkit({ create: () => face })
    return doc.embedFont(bytes, { subset: true })
  }
  if (firstMissing) {
    throw new Error(`本机字体不支持“${firstMissing}”，请替换特殊字符，或改用 HTML、Word 格式导出`)
  }
  throw new Error('没有找到可嵌入的静态中文字体，请安装 Windows 简体中文补充字体或静态版 Noto Sans SC')
}

/** Map upright coordinates on a rotated crop box into PDF's unrotated page space. */
function display(page: PDFPage) {
  const { x, y, width: w, height: h } = page.getCropBox()
  const angle = (page.getRotation().angle % 360 + 360) % 360
  return {
    width: angle % 180 ? h : w,
    height: angle % 180 ? w : h,
    angle,
    point(u: number, v: number) {
      if (angle === 90) return { x: x + w - v, y: y + u }
      if (angle === 180) return { x: x + w - u, y: y + h - v }
      if (angle === 270) return { x: x + v, y: y + h - u }
      return { x: x + u, y: y + v }
    },
  }
}

function ink(hex: string) {
  if (!/^#[a-f0-9]{6}$/i.test(hex)) throw new Error('请选择有效的文字颜色')
  const n = Number.parseInt(hex.slice(1), 16)
  return rgb((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255)
}

export function mark(ctx: Context, watermark: boolean) {
  const o = ctx.options
  const template = String(watermark ? o.watermark ?? '' : o.format ?? '{n} / {total}').trim()
  if (!template || /[\x00-\x1f]/.test(template) || template.length > 160) throw new Error('请输入 1 到 160 个字符的单行文字')
  const color = ink(String(o.color ?? '#4b5563'))
  const desired = integer(o.size, watermark ? 46 : 11, 5, 220)
  const tilt = watermark ? integer(o.tilt, 32, -90, 90) : 0
  const layout = watermark ? choice(o.layout, ['center', 'grid', 'dense']) : 'center'
  const opacity = watermark ? integer(o.opacity, 24, 1, 100) / 100 : 1
  const start = integer(o.start, 1, 0, 99999)
  const position = choice(o.position, ['bottom-center', 'bottom-right', 'bottom-left', 'top-center', 'top-right', 'top-left'])
  const cos = Math.cos(Math.PI * tilt / 180)
  const sin = Math.sin(Math.PI * tilt / 180)
  return batch(ctx, async (file, report) => {
    const pdf = await openPdf(file)
    const numbers = [...new Set(pageList(o.pages, pdf.getPageCount()))]
    const font = await documentFont(pdf, template + '0123456789')
    for (const [i, n] of numbers.entries()) {
      report(i / numbers.length, pageStatus(n, pdf.getPageCount()))
      const page = pdf.getPage(n - 1)
      const view = display(page)
      const { width, height } = view
      const text = watermark ? template : template
        .replaceAll('{n}', String(start + i))
        .replaceAll('{page}', String(n))
        .replaceAll('{total}', String(pdf.getPageCount()))
      const unit = font.widthOfTextAtSize(text, 1)
      let [cols, rows] = layout === 'dense' ? [3, 5] : layout === 'grid' ? [2, 3] : [1, 1]
      if (width > height) [cols, rows] = [rows, cols]
      const cellW = width / cols, cellH = height / rows
      const inset = layout === 'center' ? 0.88 : 0.77
      const size = Math.min(desired, inset * cellW / (unit * cos + Math.abs(sin)),
        inset * cellH / (unit * Math.abs(sin) + cos), cellH * 0.25)
      if (!Number.isFinite(size) || size < 3) throw new Error('页面过小或文字过长，请缩短文字')
      const length = unit * size
      const draw = (x: number, y: number) => {
        page.drawText(text, { ...view.point(x, y), size, font, opacity, color, rotate: degrees(view.angle + tilt) })
      }
      if (watermark) {
        const offsetX = (cellW - length * cos) / 2 + 0.32 * size * sin
        const offsetY = (cellH - length * sin) / 2 - 0.32 * size * cos
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) draw(col * cellW + offsetX, row * cellH + offsetY)
        }
      } else {
        const margin = Math.min(24, width * 0.06, height * 0.06)
        const x = position.endsWith('left') ? margin : position.endsWith('right') ? width - margin - length : (width - length) / 2
        draw(x, position.startsWith('top') ? height - margin - size : margin + 0.16 * size)
      }
    }
    return savePdf(ctx, stem(file) + (watermark ? '_水印' : '_页码'), pdf)
  })
}
