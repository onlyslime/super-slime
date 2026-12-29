import { basename, join } from 'node:path'
import type { Context } from '../../shared/plugin.js'
import { batch, choice, ext, save, source, stem } from './common.js'
import { blocks, content, escapeHtml, plainText } from './content.js'

function standalone(body: string, title: string) {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{color:#213048;background:#fff;font:16px/1.8 "Segoe UI","Microsoft YaHei UI",sans-serif;max-width:52rem;margin:auto;padding:3vw 5vw 6vw;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{color:#122238;line-height:1.4;margin:1.45em 0 .5em;break-after:avoid}h1{font-size:1.85em}h2{font-size:1.42em}h3{font-size:1.18em}
a{color:#047375}img{max-width:100%;height:auto}hr{border:0;border-top:1px solid #cfd9e2}blockquote{border-left:3px solid #18847d;margin:1.2em 0;padding-left:1em;color:#425567}
code,kbd{font-family:Consolas,monospace;font-size:.95em;background:#f1f5f9}pre{padding:.8em 1em;background:#f1f5f9;border-radius:6px;white-space:pre-wrap}table{border-collapse:collapse;margin:1em 0;max-width:100%}th,td{border:1px solid #ccd6df;padding:.35em .75em;text-align:left}th{background:#eef3f8}tr{break-inside:avoid}
@page{size:A4;margin:18mm}@media print{body{font-size:11pt;padding:0}}
</style></head><body>
${body}
</body></html>
`
}

async function word(html: string, title: string, ctx: Context) {
  const { Document, Packer } = await import('docx')
  const { htmlToContent } = await import('docx/html')
  const children = htmlToContent(html, {
    maxImageWidth: 585,
    stylesheet: 'body {font-family:"Microsoft YaHei UI",sans-serif} th {background-color:#e8eff6} blockquote {color:#425567}',
    onWarning: warning => ctx.log('Word · ' + warning.code),
  })
  const doc = new Document({
    title, creator: 'super-slime',
    styles: { default: { document: {
      run: { font: { ascii: 'Calibri', eastAsia: 'Microsoft YaHei', hAnsi: 'Calibri', cs: 'Calibri' }, size: 22 },
      paragraph: { spacing: { after: 130, line: 340 } },
    } } },
    sections: [{ children }],
  })
  return Packer.toBuffer(doc)
}

async function markdown(html: string) {
  const { default: Turndown } = await import('turndown')
  const converter = new Turndown({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced' })
  converter.addRule('table', {
    filter: 'table',
    replacement: (_text, node) => {
      const table = Array.from((node as HTMLTableElement).querySelectorAll('tr'), row =>
        Array.from(row.querySelectorAll('th,td'), cell => (cell.textContent ?? '').replace(/\s+/g, ' ').trim().replaceAll('|', '\\|')))
      if (!table.length) return ''
      const width = table.reduce((max, row) => Math.max(max, row.length), 1)
      const lines = table.map(row => '| ' + Array.from({ length: width }, (_, i) => row[i] || '').join(' | ') + ' |')
      lines.splice(1, 0, '|' + ' --- |'.repeat(width))
      return '\n\n' + lines.join('\n') + '\n\n'
    },
  })
  return converter.turndown(html) + '\n'
}

export async function convert(ctx: Context, extract = false) {
  const target = extract ? 'txt' : choice(ctx.options.target, ['docx', 'html', 'pdf', 'md'])
  let preview: string | undefined
  const result = await batch(ctx, async (file, report) => {
    const title = stem(file)
    const html = await content(ctx, file, report, !extract && ctx.options.images !== false)
    report(0.72, '生成 ' + target.toUpperCase())
    const name = title + (extract ? '_正文' : '_转换') + '.' + target
    if (target === 'html') return save(ctx, name, standalone(html, title))
    if (target === 'docx') return save(ctx, name, await word(html, title, ctx))
    if (target === 'md') return save(ctx, name, await markdown(html))
    const items = blocks(html)
    if (!items.length) throw new Error('没有找到可导出的内容')
    if (target === 'pdf') {
      const { layout } = await import('./layout.js')
      const pdf = await layout(ctx, title, items)
      return save(ctx, name, await pdf.save())
    }
    const text = plainText(items) + '\n'
    if (!text.trim()) throw new Error('文档中没有可提取的文字')
    if (ctx.files.length === 1 && text.length <= 40_000) preview = text
    return save(ctx, name, text)
  })
  return preview ? { ...result, text: preview } : result
}

const readers: Record<string, string> = {
  md: 'markdown-raw_html-raw_tex-yaml_metadata_block', markdown: 'markdown-raw_html-raw_tex-yaml_metadata_block',
  htm: 'html', html: 'html', docx: 'docx', odt: 'odt', epub: 'epub', rst: 'rst', org: 'org', rtf: 'rtf',
}
const writers = { docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub3', rst: 'rst', org: 'org', md: 'gfm', txt: 'plain' }

export async function pandoc(ctx: Context) {
  const target = choice(ctx.options.target, ['docx', 'odt', 'rtf', 'epub', 'rst', 'org', 'md', 'txt'])
  let i = 0
  return batch(ctx, async (file, report) => {
    const input = readers[ext(file)]
    if (!input) throw new Error('不支持该输入格式')
    const output = `converted-${++i}.${target}`
    report(0.15, 'Pandoc 转换中')
    const run = await ctx.exec('pandoc', [
      '--sandbox', '--from=' + input, '--to=' + writers[target], '--wrap=none', '--output=' + output, '--', file,
    ], { cwd: ctx.tempDir, timeout: 180_000 })
    if (run.stderr.trim()) ctx.log(`${basename(file)} · Pandoc 有提示，部分样式或外部资源可能未保留`)
    report(0.9, '保存转换结果')
    return save(ctx, stem(file) + '_Pandoc.' + target, await source(join(ctx.tempDir, output), 180))
  })
}
