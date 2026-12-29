import DOMPurify from 'dompurify'
import { MiB } from '../files/shared.js'

const ns = 'http://www.w3.org/2000/svg'
const tags = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop']
const paint = ['color', 'fill', 'stroke', 'stop-color']
const appearance = [
  ...paint, 'opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'fill-rule', 'font-size', 'font-family', 'font-weight',
  'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'vector-effect', 'visibility', 'display',
]
const attributes = [
  ...appearance, 'width', 'height', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'fr',
  'dx', 'dy', 'd', 'points', 'transform', 'viewBox', 'preserveAspectRatio', 'offset', 'gradientUnits',
  'gradientTransform', 'spreadMethod', 'id', 'pathLength', 'xmlns',
]
const skip = new Set(['class', 'role', 'tabindex', 'focusable', 'version', 'baseProfile', 'xml:space'])
const bad = () => new Error('仅支持静态 SVG 图形、文字和本地渐变，请移除脚本、链接、嵌入图片、样式表与特效')
const sizeError = () => new Error('请提供有效的 SVG 宽高或 viewBox，宽高单位可用 px、pt、mm、cm、in')
const idPattern = /^[a-zA-Z_][a-zA-Z0-9_.-]{0,79}$/
const numeric = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi

function length(input: string | null) {
  if (input == null || input === '100%') return 0
  const match = /^(\d+(?:\.\d+)?|\.\d+)(px|pt|mm|cm|in)?$/i.exec(input.trim())
  if (!match) throw sizeError()
  const factors: Record<string, number> = { px: 1, pt: 96 / 72, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 }
  const value = Number(match[1]) * factors[(match[2] ?? 'px').toLowerCase()]
  if (!Number.isFinite(value) || value <= 0 || value > 1e6) throw sizeError()
  return value
}

function dimensions(root: Element, target: number) {
  const vb = root.getAttribute('viewBox')?.trim()
  const values = vb?.split(/[\s,]+/).map(Number)
  if (values && (values.length !== 4 || !/^[\d.eE+,\s-]+$/.test(vb!) ||
    !values.every(v => Number.isFinite(v) && Math.abs(v) <= 1e6) || values[2] < .001 || values[3] < .001)) throw sizeError()
  let width = length(root.getAttribute('width')), height = length(root.getAttribute('height'))
  if (values) {
    width ||= height ? height * values[2] / values[3] : values[2]
    height ||= width * values[3] / values[2]
  }
  if (!width || !height) throw sizeError()
  const w = target || Math.max(1, Math.round(width)), h = Math.max(1, Math.round(w * height / width))
  if (w > 4096 || h > 4096 || w * h > 6_000_000) throw new Error('SVG 输出单边最多 4096 像素、单图最多 600 万像素，请调低目标宽度')
  return { width: w, height: h, viewBox: vb ?? `0 0 ${width} ${height}` }
}

function safeValue(key: string, value: string, references: Set<string>) {
  if (!value || value.length > (key === 'd' || key === 'points' ? 120000 : 2048)) throw bad()
  if (paint.includes(key)) {
    const reference = /^url\(#([A-Za-z_][A-Za-z0-9_.-]{0,79})\)$/.exec(value)
    if (reference && ['fill', 'stroke'].includes(key)) {
      references.add(reference[1])
      return
    }
    if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return
    if (/^(?:[A-Za-z]{1,32}|(?:rgba?|hsla?)\([+\-.\d%,\s/]+\))$/i.test(value) && CSS.supports(key === 'color' ? 'color' : 'fill', value)) return
    throw bad()
  }
  if (key === 'd') {
    if (!/^[Mm][MmZzLlHhVvCcSsQqTtAaEe+.,\d\s-]+$/.test(value)) throw bad()
  } else if (key === 'transform' || key === 'gradientTransform') {
    const parts = value.match(/(?:matrix|translate|scale|rotate|skewX|skewY)\([+\-\deE,.\s]+\)/g)
    if (!parts || parts.length > 8 || parts.join('').replace(/[\s,]/g, '') !== value.replace(/[\s,]/g, '')) throw bad()
  } else if (key === 'font-family') {
    if (!/^[\p{L}\p{N}\s'_",\-]{1,128}$/u.test(value)) throw bad()
  } else if (!/^[a-zA-Z\d.%+\s,-]+$/.test(value)) throw bad()
  for (const token of value.matchAll(numeric)) {
    if (!Number.isFinite(Number(token[0])) || Math.abs(Number(token[0])) > 1e6) throw bad()
  }
}

function copyAttributes(source: Element, output: Element, references: Set<string>, gradients: Set<string>) {
  const copy = (key: string, value: string) => {
    if (!attributes.includes(key)) throw bad()
    safeValue(key, value, references)
    output.setAttribute(key, value)
  }
  for (const { name, value } of source.attributes) {
    if (name === 'xmlns' || name.startsWith('xmlns:') || name.startsWith('data-') || name.startsWith('aria-') || skip.has(name)) continue
    if (name === 'style') continue
    if (source.localName === 'svg' && ['width', 'height', 'viewBox'].includes(name)) continue
    if (name === 'id') {
      if (source.localName.endsWith('Gradient')) {
        if (!idPattern.test(value) || gradients.has(value)) throw bad()
        gradients.add(value)
        output.setAttribute(name, value)
      }
      continue
    }
    copy(name, value.trim())
  }
  for (const declaration of (source.getAttribute('style') ?? '').split(';')) {
    if (!declaration.trim()) continue
    const split = declaration.indexOf(':')
    const key = declaration.slice(0, split).trim().toLowerCase()
    if (split <= 0 || !appearance.includes(key)) throw bad()
    copy(key, declaration.slice(split + 1).trim())
  }
}

// Parse as inert XML. Copy only known geometry/presentation attributes into a
// fresh detached SVG, without any source-supplied CSS, links or DOM handlers.
export async function vector(file: File, target: number) {
  if (file.size > MiB / 2) throw new Error('单个 SVG 最多 512 KB')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
  catch { throw new Error('SVG 仅支持 UTF-8 文本') }
  if (/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|\0/i.test(text)) throw new Error('SVG 含不支持的实体、文档类型或处理指令')
  if (text.split('<', 5002).length > 5001 || text.split('=', 16002).length > 16001) throw new Error('SVG 标签或属性过多，请简化图形')
  const input = new DOMParser().parseFromString(text, 'application/xml')
  const root = input.documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== ns || input.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error('文件不是有效的 SVG，请检查 SVG 命名空间和 XML 格式')
  }
  const { width, height, viewBox } = dimensions(root, target)
  const output = document.implementation.createDocument(ns, 'svg', null)
  const svg = output.documentElement, references = new Set<string>(), gradients = new Set<string>()
  const visit = (src: Element, dst: Element, depth: number) => {
    if (depth > 32) throw new Error('SVG 图层嵌套超过 32 层，请简化图形')
    copyAttributes(src, dst, references, gradients)
    for (const child of src.childNodes) {
      if (child instanceof Element) {
        const name = child.localName
        if (['title', 'desc', 'metadata'].includes(name)) continue
        if (child.namespaceURI !== ns || name === 'svg' || !tags.includes(name)) throw bad()
        const element = output.createElementNS(ns, name)
        dst.appendChild(element)
        visit(child, element, depth + 1)
      } else if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
        if (['text', 'tspan'].includes(src.localName)) dst.appendChild(output.createTextNode(child.nodeValue ?? ''))
      }
    }
  }
  visit(root, svg, 1)
  const artwork = svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text')
  if (!Array.from(artwork).some(node => !node.closest('defs'))) throw new Error('未找到可渲染的静态 SVG 图形或文字')
  for (const name of references) if (!gradients.has(name)) throw new Error('SVG 引用了未定义的渐变')
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(height))
  svg.setAttribute('viewBox', viewBox)
  const safe = DOMPurify.sanitize(svg, {
    IN_PLACE: true, ALLOWED_TAGS: [...tags, '#text'], ALLOWED_ATTR: attributes,
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, KEEP_CONTENT: false,
  })
  if (!safe || DOMPurify.removed.length) throw bad()
  const xml = new XMLSerializer().serializeToString(svg)
  return { width, height, blob: new Blob([xml], { type: 'image/svg+xml' }) }
}
