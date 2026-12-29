import { basename } from 'node:path'
import { parseDocument } from 'htmlparser2'
import type { Context } from '../../shared/plugin.js'
import type { Report } from './reader.js'
import { choice, ext, source } from './common.js'

type Node = ReturnType<typeof parseDocument>['children'][number]
const MiB = 1024 ** 2
const tags = new Set('p div h1 h2 h3 h4 h5 h6 ul ol li blockquote hr br pre code strong b i em s u del sub sup kbd mark table thead tbody tfoot tr td th small a'.split(' '))
const ignored = new Set('head title script style noscript iframe svg math template object embed audio video canvas frame frameset textarea button select'.split(' '))
export const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const paragraphs = (text: string) => text.split(/\n{2,}/).map(part => '<p>' + escapeHtml(part).replaceAll('\n', '<br>') + '</p>').join('\n')

/** Read archive metadata first. No entries are written to disk. */
async function wordInput(file: string, includeImages: boolean) {
  const buffer = await source(file, 64)
  const { unzipSync } = await import('fflate')
  let document = false, total = 0, count = 0
  try {
    unzipSync(buffer, { filter(entry) {
      if (entry.name === 'word/document.xml') document = true
      total += entry.originalSize
      if (++count > 6000 || total > 180 * MiB || (entry.name.endsWith('.xml') && entry.originalSize > 20 * MiB)) {
        throw new RangeError('DOCX 解压体积或条目过多，请拆分文档')
      }
      return false
    } })
  } catch (e) {
    if (e instanceof RangeError) throw e
    throw new Error('无法打开 DOCX，请确认文档完整且未加密')
  }
  if (!document) throw new Error('缺少 DOCX 正文，请确认文档格式')
  const { default: mammoth } = await import('mammoth')
  const { value } = await mammoth.convertToHtml({ buffer }, {
    includeEmbeddedStyleMap: false, externalFileAccess: false,
    convertImage: mammoth.images.imgElement(async image => {
      const supported = /^image\/(png|jpeg|webp)$/i.test(image.contentType)
      if (!includeImages || !supported) return { src: '' }
      const bytes = await image.readAsBuffer()
      if (bytes.length > 12 * MiB) throw new Error('单张图片过大，最大 12 MiB')
      return { src: `data:${image.contentType};base64,${bytes.toString('base64')}` }
    }),
  })
  return value
}

async function decodeText(file: string, ctx: Context) {
  const buffer = await source(file, 8)
  const encoding = choice(ctx.options.encoding, ['auto', 'utf8', 'gb18030', 'utf16le'])
  let text: string
  if (encoding === 'auto') {
    const bom = buffer.length > 1 && buffer.readUInt16BE(0)
    if (bom === 0xfffe || bom === 0xfeff) text = new TextDecoder(bom === 0xfffe ? 'utf-16le' : 'utf-16be').decode(buffer)
    else {
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
      } catch {
        const { default: iconv } = await import('iconv-lite')
        text = iconv.decode(buffer, 'gb18030')
        ctx.log(`${basename(file)} 使用 GB18030 解码`)
      }
    }
  } else {
    const { default: iconv } = await import('iconv-lite')
    text = iconv.decode(buffer, encoding)
  }
  if (text.includes('\0')) throw new Error('无法按文本读取，请检查编码或文件格式')
  return text.replace(/\r\n?/g, '\n')
}

function safeLink(raw: string) {
  if (!/^https?:\/\//i.test(raw) || raw.length > 4096) return ''
  try {
    const url = new URL(raw)
    return url.username || url.password ? '' : url.href
  } catch { return '' }
}

/**
 * Rebuild a semantic subset. All original styles and attributes are dropped.
 * External image references are never opened. Only re-encoded local raster data can pass.
 */
async function normalize(html: string, ctx: Context, includeImages: boolean) {
  if (html.length > 96 * MiB) throw new Error('文档展开后过大，请拆分处理')
  let omitted = 0, imageBytes = 0, nodes = 0
  async function image(src: string, alt: string) {
    if (includeImages && src.length <= 16 * MiB && /^data:image\/(?:png|jpeg|webp);base64,/i.test(src)) {
      const bytes = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64')
      const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      const webp = bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
      if (!png && !jpeg && !webp) { omitted++; return escapeHtml(alt) }
      const { default: sharp } = await import('sharp').catch(() => {
        throw new Error('保留嵌入的位图需要图片引擎 sharp。请到「设置 → 组件」安装，或取消勾选「保留嵌入的位图」后重试。')
      })
      const input = sharp(bytes, { limitInputPixels: 24_000_000 })
      const meta = await input.metadata()
      if (meta.format === 'png' || meta.format === 'jpeg' || meta.format === 'webp') {
        const resized = input.autoOrient().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
        const encoded = meta.hasAlpha ? await resized.png().toBuffer({ resolveWithObject: true })
          : await resized.jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true })
        imageBytes += encoded.data.length
        if (imageBytes > 48 * MiB) throw new Error('嵌入图片总量过大，请关闭保留插图后重试')
        const { width, height, format } = encoded.info
        const scale = Math.min(1, 585 / width, 760 / height)
        const url = `data:image/${format};base64,${encoded.data.toString('base64')}`
        return `<img alt="${escapeHtml(alt)}" width="${Math.max(1, Math.round(width * scale))}" height="${Math.max(1, Math.round(height * scale))}" src="${url}">`
      }
    }
    omitted++
    return escapeHtml(alt)
  }
  async function walk(children: Node[], depth = 0) {
    if (depth > 96) throw new Error('文档结构嵌套过深')
    let output = ''
    for (const node of children) {
      ctx.signal.throwIfAborted()
      if (++nodes > 250_000) throw new Error('文档元素过多，请拆分后重试')
      if (node.type === 'text') { output += escapeHtml(node.data); continue }
      if (node.type !== 'tag' || ignored.has(node.name) || 'hidden' in node.attribs) continue
      const tag = node.name
      if (tag === 'img') {
        output += await image(node.attribs.src ?? '', node.attribs.alt ?? '')
      } else if (tag === 'br' || tag === 'hr') output += `<${tag}>`
      else {
        const body = await walk(node.children, depth + 1)
        if (tag === 'a') {
          const link = safeLink(node.attribs.href ?? '')
          output += link ? `<a href="${escapeHtml(link)}" rel="noreferrer">${body}</a>` : body
        } else if (tags.has(tag)) output += `<${tag}>${body}</${tag}>`
        else output += body
      }
    }
    return output
  }
  const clean = await walk(parseDocument(html).children)
  if (omitted && includeImages) ctx.log(`已跳过 ${omitted} 张外部或不支持的图片`)
  return clean
}

export async function content(ctx: Context, file: string, report: Report, includeImages: boolean) {
  let html: string
  const suffix = ext(file)
  if (suffix === 'docx') html = await wordInput(file, includeImages)
  else if (suffix === 'pdf') {
    const { readText } = await import('./reader.js')
    const pages = await readText(ctx, file, (p, m) => report(p * 0.55, m))
    if (!pages.some(p => p.trim())) throw new Error('PDF 中缺少文字层，请先用 OCR 识别')
    html = pages.map(paragraphs).join('\n')
  } else {
    const input = await decodeText(file, ctx)
    if (suffix === 'md' || suffix === 'markdown') {
      const { marked } = await import('marked')
      html = marked.parse(input, { async: false, gfm: true })
    } else if (suffix === 'html' || suffix === 'htm') html = input
    else html = paragraphs(input)
  }
  report(0.58, '整理文档结构')
  const clean = await normalize(html.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''), ctx, includeImages)
  if (!clean.trim()) throw new Error('文档中没有找到可导出的正文或嵌入图片')
  return clean
}

export type Block =
  | { kind: 'title' | 'text' | 'item' | 'code' | 'quote'; text: string; level: number }
  | { kind: 'rule' }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'image'; src: string; width: number; height: number; alt: string }

function nodeText(node: Node): string {
  if (node.type === 'text') return node.data
  if (node.type !== 'tag') return ''
  if (node.name === 'br') return '\n'
  if (node.name === 'img') return node.attribs.alt ?? ''
  return node.children.map(nodeText).join('') + (node.name === 'p' || node.name === 'div' ? '\n' : '')
}

function tableRows(root: Node): string[][] {
  const rows: string[][] = []
  function collect(node: Node) {
    if (node.type !== 'tag') return
    if (node.name === 'tr') {
      const cells = node.children.filter(c => c.type === 'tag' && ['th', 'td'].includes(c.name))
      if (cells.length) rows.push(cells.map(c => nodeText(c).trim().replace(/\s+/g, ' ')))
    } else node.children.forEach(collect)
  }
  collect(root)
  return rows
}

export function blocks(html: string) {
  const output: Block[] = []
  function walk(children: Node[], kind: 'title' | 'text' | 'item' | 'quote' = 'text', level = 0, marker = '') {
    let text = ''
    const flush = () => {
      const body = text.trim()
      if (body) {
        output.push({ kind, level, text: marker + body })
        marker = ''
      }
      text = ''
    }
    function inline(node: Node) {
      if (node.type === 'text') { text += node.data.replace(/\s+/g, ' '); return }
      if (node.type !== 'tag') return
      const name = node.name
      if (name === 'br') { text += '\n'; return }
      if (name === 'img') {
        flush()
        output.push({ kind: 'image', src: node.attribs.src, width: Number(node.attribs.width), height: Number(node.attribs.height), alt: node.attribs.alt })
      } else if (/^h[1-6]$/.test(name)) {
        flush()
        walk(node.children, 'title', Number(name[1]))
      } else if (name === 'blockquote') {
        flush()
        walk(node.children, 'quote', level)
      } else if (name === 'pre') {
        flush()
        output.push({ kind: 'code', level: 0, text: nodeText(node).replace(/\n$/, '') })
      } else if (name === 'table') {
        flush()
        const rows = tableRows(node)
        if (rows.length) output.push({ kind: 'table', rows })
      } else if (name === 'hr') { flush(); output.push({ kind: 'rule' }) }
      else if (name === 'ul' || name === 'ol') {
        flush()
        let count = 0
        for (const item of node.children) {
          if (item.type !== 'tag' || item.name !== 'li') continue
          walk(item.children, 'item', level + 1, name === 'ul' ? '• ' : `${++count}. `)
        }
      } else if (name === 'div' || name === 'p') {
        flush()
        node.children.forEach(inline)
        flush()
      } else node.children.forEach(inline)
    }
    children.forEach(inline)
    flush()
  }
  walk(parseDocument(html).children)
  return output
}

export function plainText(items: Block[]) {
  return items.map(b => {
    switch (b.kind) {
      case 'table': return b.rows.map(row => row.join('\t')).join('\n')
      case 'image': return b.alt
      case 'rule': return ''
      default: return b.text
    }
  }).filter(Boolean).join('\n\n')
}
