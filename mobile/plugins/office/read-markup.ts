import DOMPurify from 'dompurify'
import { append, bold, code, italic, strike, underline, type Block, type Paragraph, type Run, type Table } from './model.js'

const styles = new Map([['B', bold], ['STRONG', bold], ['I', italic], ['EM', italic],
  ['DEL', strike], ['S', strike], ['CODE', code], ['U', underline]])
const allowed = ['p', 'section', 'article', 'div', 'main', 'span', 'hr', 'br', 'pre', 'blockquote', 'ol', 'ul', 'li',
  'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  ...Array.from(styles.keys(), name => name.toLowerCase())]
const discarded = new Set(['SCRIPT', 'STYLE', 'LINK', 'BASE', 'META', 'TEMPLATE', 'TITLE', 'NOSCRIPT', 'PICTURE',
  'IFRAME', 'OBJECT', 'EMBED', 'CANVAS', 'AUDIO', 'VIDEO', 'SOURCE', 'TRACK', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'])

// A template's inert contents have no browsing context. Remove resource-bearing
// attributes here, before handing even a detached copy to another HTML parser.
function isolated(html: string) {
  if (html.length > 1000000 || html.split('<', 30002).length > 30001) throw new Error('HTML 内容或标签过多，请拆分文档')
  const template = document.createElement('template')
  template.innerHTML = html
  // Form controls and their current values are outside the document subset.
  // Remove the form itself before reading any named properties on its nodes.
  for (const form of template.content.querySelectorAll('form')) Element.prototype.remove.call(form)
  const clean = (parent: ParentNode, depth: number) => {
    if (depth > 48) throw new Error('HTML 元素嵌套超过 48 层，请简化文档')
    for (let node = parent.firstElementChild, next; node; node = next) {
      next = node.nextElementSibling
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || discarded.has(node.tagName) || node.hasAttribute('hidden')) {
        node.remove()
      } else if (node.tagName === 'IMG') {
        node.replaceWith(template.content.ownerDocument.createTextNode(node.getAttribute('alt') ?? ''))
      } else {
        for (let i = node.attributes.length - 1; i >= 0; --i) node.removeAttributeNode(node.attributes[i])
        clean(node, depth + 1)
      }
    }
  }
  clean(template.content, 0)
  return DOMPurify.sanitize(template.content, {
    ALLOWED_TAGS: allowed, ALLOWED_ATTR: [], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM_FRAGMENT: true,
  })
}

const lineTags = new Set(['P', 'DIV', 'LI', 'SECTION', 'ARTICLE', 'HR', 'PRE', 'BLOCKQUOTE'])
function inline(parent: Node) {
  const runs: Run[] = []
  const walk = (node: Node, style: number) => {
    if (node.nodeType === Node.TEXT_NODE) append(runs, (node.nodeValue ?? '').replace(/[ \r\n\t\f]+/g, ' '), style)
    else if (node.nodeName === 'BR') append(runs, '\n', style)
    else {
      for (const child of node.childNodes) walk(child, style | (styles.get(node.nodeName) ?? 0))
      if (lineTags.has(node.nodeName)) append(runs, '\n')
    }
  }
  walk(parent, 0)
  return trim(runs)
}

function trim(runs: Run[]) {
  if (runs.length) {
    runs[0].text = runs[0].text.trimStart()
    const last = runs[runs.length - 1]
    last.text = last.text.trimEnd()
  }
  return runs.filter(r => r.text)
}

function tableOf(element: HTMLTableElement): Table {
  if (element.querySelector('table')) throw new Error('暂不支持嵌套表格，请简化文档')
  const rows = Array.from(element.rows, row => Array.from(row.cells, inline)).filter(row => row.length)
  return { kind: 'table', rows, header: !!element.rows[0]?.querySelector('th') }
}

function readBlocks(root: DocumentFragment) {
  const blocks: Block[] = []
  let runs: Run[] = []
  const flush = (parent: Omit<Paragraph, 'runs'>) => {
    const contents = trim(runs)
    if (contents.length) blocks.push({ ...parent, runs: contents })
    runs = []
  }
  const walk = (node: Node, parent: Omit<Paragraph, 'runs'>, style = 0) => {
    let index = 0
    for (const child of node.childNodes) {
      const tag = child.nodeName
      if (child.nodeType === Node.TEXT_NODE) {
        const space = runs.at(-1)?.text.endsWith(' ')
        const value = (child.nodeValue ?? '').replace(/[ \r\n\t\f]+/g, ' ')
        append(runs, space && value.startsWith(' ') ? value.slice(1) : value, style)
      } else if (tag === 'BR') {
        append(runs, '\n', style)
      } else if (tag === 'SPAN' || styles.has(tag)) {
        walk(child, parent, style | (styles.get(tag) ?? 0))
      } else {
        flush(parent)
        if (tag === 'PRE') {
          const source = (child.textContent ?? '').replace(/\n$/, '')
          blocks.push({ kind: 'code', runs: [{ text: source, style: code }] })
        } else if (tag === 'TABLE') {
          const table = child as HTMLTableElement
          if (table.caption) blocks.push({ kind: 'p', runs: inline(table.caption) })
          const result = tableOf(table)
          if (result.rows.length) blocks.push(result)
        } else {
          let current = parent
          if (/^H[1-6]$/.test(tag)) current = { kind: 'heading', level: Number(tag[1]) }
          if (tag === 'BLOCKQUOTE') current = { kind: 'quote' }
          if (tag === 'LI') current = { kind: 'li', ordered: node.nodeName === 'OL', index: ++index }
          walk(child, current, style)
          flush(current)
        }
      }
    }
  }
  walk(root, { kind: 'p' })
  flush({ kind: 'p' })
  return blocks
}

export async function readMarkup(text: string, markdown: boolean) {
  if (markdown) {
    if (text.length > 100000 || text.split('\n').some(line => line.length > 8192)) {
      throw new Error('Markdown 最多 10 万字符，每行最多 8,192 字符')
    }
    const { marked } = await import('marked')
    try { text = marked.parse(text, { async: false, gfm: true }) }
    catch { throw new Error('Markdown 结构过于复杂，请简化后重试') }
  }
  const root = isolated(text)
  if (!root) throw new Error('无法安全读取网页内容')
  return readBlocks(root)
}
