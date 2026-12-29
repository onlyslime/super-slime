import { bold, code, escapeText, italic, joinRuns, strike, underline, type Block, type Run } from './model.js'

const inline = [[bold, 'strong'], [italic, 'em'], [strike, 'del'], [underline, 'u'], [code, 'code']] as const

function markup(runs: Run[]) {
  return runs.map(({ text, style }) => {
    let content = escapeText(text).replace(/\n/g, '<br>')
    for (const [flag, tag] of inline) if (style & flag) content = `<${tag}>${content}</${tag}>`
    return content
  }).join('')
}

function htmlBody(blocks: Block[]) {
  const lines: string[] = []
  let list = ''
  for (const block of blocks) {
    const next = block.kind === 'li' ? (block.ordered ? 'ol' : 'ul') : ''
    const restart = next === 'ol' && block.kind === 'li' && block.index === 1
    if (next !== list || restart) {
      if (list) lines.push(`</${list}>`)
      list = next
      if (list) lines.push(`<${list}>`)
    }
    if (block.kind === 'table') {
      lines.push('<table>')
      for (const [n, row] of block.rows.entries()) {
        const tag = n === 0 && block.header ? 'th' : 'td'
        lines.push('<tr>' + row.map(cell => `<${tag}>${markup(cell)}</${tag}>`).join('') + '</tr>')
      }
      lines.push('</table>')
    } else if (block.kind === 'code') {
      lines.push(`<pre><code>${escapeText(joinRuns(block.runs))}</code></pre>`)
    } else {
      const tag = block.kind === 'heading' ? 'h' + block.level : block.kind === 'quote' ? 'blockquote' : block.kind
      lines.push(`<${tag}>${markup(block.runs)}</${tag}>`)
    }
  }
  if (list) lines.push(`</${list}>`)
  return lines.join('\n')
}

export function webpage(blocks: Block[]) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>文档正文</title>
<style>
body{font:16px/1.8 system-ui,"Microsoft YaHei",sans-serif;color:#26384a;background:#fff;max-width:48rem;margin:auto;padding:1.5rem;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.35;color:#163d56;margin:1.15em 0 .5em;break-after:avoid}
p,blockquote,td,th,li{white-space:pre-wrap}p:empty{min-height:1em}
blockquote{border-left:3px solid #377980;padding:.5em 1em;background:#f3f8f8;margin:1em 0}
code{font-family:Consolas,monospace;background:#eef4f6}pre{background:#eef4f6;white-space:pre-wrap;padding:.8em}
table{width:100%;border-collapse:collapse;margin:1em 0;font-size:.95em}
th,td{padding:.45em .65em;border:1px solid #cad6de;vertical-align:top;text-align:left}th{background:#eef4f6}tr{break-inside:avoid}
</style></head>
<body>
${htmlBody(blocks)}
</body></html>`
}

export async function markdown(blocks: Block[]) {
  const { default: Turndown } = await import('turndown')
  const writer = new Turndown({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' })
  const escape = writer.escape.bind(writer)
  writer.escape = value => escape(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  writer.addRule('strike', { filter: 'del', replacement: text => '~~' + text + '~~' })
  writer.addRule('code-block', {
    filter: 'pre',
    replacement(_value, node) {
      const source = node.textContent ?? ''
      let length = 3
      // A Markdown closing fence may be indented by up to three spaces.
      for (const m of source.matchAll(/^ {0,3}(`{3,})/gm)) length = Math.max(length, m[1].length + 1)
      const fence = '`'.repeat(length)
      return '\n\n' + fence + '\n' + source + '\n' + fence + '\n\n'
    },
  })
  writer.addRule('table', {
    filter: 'table',
    replacement(_value, node) {
      const rows = Array.from((node as HTMLTableElement).rows)
      const width = Math.max(...rows.map(row => row.cells.length))
      const table = rows.map(row => {
        const cells = Array.from(row.cells, cell => {
          for (const br of cell.querySelectorAll('br')) br.replaceWith(' ')
          return writer.escape(cell.textContent ?? '').replace(/\|/g, '\\|').replace(/[\n\t]+/g, ' ')
        })
        while (cells.length < width) cells.push('')
        return '| ' + cells.join(' | ') + ' |'
      })
      table.splice(1, 0, '|' + ' --- |'.repeat(width))
      return '\n\n' + table.join('\n') + '\n\n'
    },
  })
  // Turndown receives only the allowlisted tags we have generated ourselves.
  const result = writer.turndown(htmlBody(blocks))
  if (!result.trim()) throw new Error('无法生成有效的 Markdown 内容')
  return result
}
