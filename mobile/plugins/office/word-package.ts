import type { MobileContext } from '../../plugin.js'
import { extract } from '../files/archive.js'
import { indexZip } from '../files/index-zip.js'
import { MiB, turn } from '../files/shared.js'
import { children } from '../science/sheet-format.js'
import { mime, office, packaging, word } from './word-format.js'

const parts = new Map<string, [string, string, number]>([
  ['[Content_Types].xml', ['Types', packaging + '/content-types', 256 * 1024]],
  ['_rels/.rels', ['Relationships', packaging + '/relationships', 256 * 1024]],
  ['word/document.xml', ['document', word, 3 * MiB]],
  ['word/styles.xml', ['styles', word, MiB]],
  ['word/numbering.xml', ['numbering', word, MiB]],
])

async function readPart(data: Blob, name: string, ns: string) {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await data.arrayBuffer()) }
  catch { throw new Error('DOCX 内部 XML 必须使用 UTF-8') }
  if (/<!DOCTYPE|<!ENTITY|<\?(?!xml\s)|\0/i.test(text)) {
    throw new Error('DOCX 含不支持的文档类型、实体或 XML 处理指令')
  }
  let tags = 0
  for (let i = text.indexOf('<'); i >= 0; i = text.indexOf('<', i + 1)) {
    if (++tags > 140000) throw new Error('DOCX 内部 XML 标签过多，请拆分文档')
  }
  const xml = new DOMParser().parseFromString(text, 'application/xml')
  const root = xml.documentElement
  if (root.localName !== name || root.namespaceURI !== ns || xml.getElementsByTagNameNS('*', 'parsererror').length) {
    throw new Error('DOCX 内部 XML 损坏或格式不受支持')
  }
  return root
}

export async function wordParts(ctx: MobileContext, file: File, report: (value: number) => void) {
  const contents = new Map<string, Element>()
  const entries = await indexZip(file, ctx.signal, 'utf-8', { count: 128, files: 128, bytes: 10 * MiB })
  const unsupported = () => new Error('仅支持普通 DOCX 正文，请移除宏、嵌入对象和活动内容')
  for (const [index, entry] of entries.entries()) {
    const printer = /^word\/printerSettings\/printerSettings[0-9]+\.bin$/i.test(entry.name)
    if (!printer && /(^|\/)(vbaProject|activeX\/|embeddings\/|afchunk)|\.bin$/i.test(entry.name)) throw unsupported()
    const spec = parts.get(entry.name)
    if (spec && (!entry.size || entry.size > spec[2])) throw new Error('DOCX 正文或附属 XML 为空或过大，请拆分文档')
    const blob = await extract(ctx, entry, v => report((index + v) / entries.length))
    if (spec) contents.set(entry.name, await readPart(blob, spec[0], spec[1]))
    report((index + 1) / entries.length)
    if (index % 12 === 0) await turn(ctx.signal)
  }
  const types = contents.get('[Content_Types].xml')
  const rels = contents.get('_rels/.rels')
  const main = contents.get('word/document.xml')
  if (!types || !rels || !main) throw new Error('缺少 DOCX 必需的正文、类型或关联文件')
  const overrides = children(types, 'Override', packaging + '/content-types')
  const mainTypes = overrides.filter(node => node.getAttribute('PartName') === '/word/document.xml')
  if (mainTypes.length !== 1 || mainTypes[0].getAttribute('ContentType') !== mime + '.main+xml' ||
      overrides.some(node => /vbaProject|macroEnabled|activeX|oleObject/i.test(node.getAttribute('ContentType') ?? '')) ||
      main.getElementsByTagNameNS(word, 'altChunk').length) throw unsupported()

  // Never follow relationships. Only verify the fixed internal main part.
  const roots = children(rels, 'Relationship', packaging + '/relationships')
    .filter(node => node.getAttribute('Type') === office + '/officeDocument')
  if (roots.length !== 1 || !/^\/?word\/document\.xml$/.test(roots[0].getAttribute('Target') ?? '') ||
      ![null, 'Internal'].includes(roots[0].getAttribute('TargetMode'))) throw new Error('仅支持内置正文的标准 DOCX')
  const bodies = children(main, 'body', word)
  if (bodies.length !== 1) throw new Error('未能定位唯一的 DOCX 正文')
  return { body: bodies[0], styles: contents.get('word/styles.xml'), lists: contents.get('word/numbering.xml') }
}
