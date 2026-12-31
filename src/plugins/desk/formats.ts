/** Local conversions share one bounded, ordinary object/array data model. */
const Mi = 1024 ** 2
const maxDepth = 96
const maxNodes = 250_000
const maxRows = 100_000
const maxColumns = 1_000
const maxCells = 250_000
const maxOutput = 8 * Mi
const formats = ['json', 'yaml', 'xml', 'csv', 'jsonl']
const delimiters = [',', '\t', ';', '|']

/** Load the official Node or browser CSV implementation only when a conversion needs it. */
export interface CsvEngine {
  reader(): Promise<Pick<typeof import('csv-parse/sync'), 'parse'>>
  writer(): Promise<Pick<typeof import('csv-stringify/sync'), 'stringify'>>
}

export function required(text: string, allowBlanks = false) {
  if (allowBlanks ? !text : !text.trim()) throw new Error('请先输入要处理的内容')
  return text
}

export function bounded(text: string) {
  if (text.length > maxOutput) throw new Error('输出超过 8,388,608 个字符，请分段处理')
  return text
}

function source(text: string) {
  if (text.length > 4 * Mi) throw new Error('格式转换的输入最多为 4,194,304 个字符，请分批处理')
  return required(text).replace(/^\uFEFF/, '')
}

// Node 24 and Chromium 114+ implement JSON source contexts and rawJSON. Keep the exact spelling of
// numbers when formatting JSON, including identifiers beyond Number.MAX_SAFE_INTEGER.
const json = JSON as JSON & {
  rawJSON(token: string): { rawJSON: string }
  isRawJSON(value: unknown): value is { rawJSON: string }
}
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !json.isRawJSON(v)

/** Compare significant digits and decimal positions before crossing a Number-based format. */
function checkDecimal(token: string, value: number) {
  if (!Number.isFinite(value)) throw new Error('不支持 NaN 或无穷大，请改用带引号的字符串')
  if (token.length > 4096) throw new Error('数值过长，请改用带引号的字符串')
  const parts = (source: string) => {
    const [mantissa, exponent] = source.toLowerCase().split('e')
    const [whole, fraction = ''] = mantissa.replace(/^[+-]/, '').split('.')
    const digits = whole + fraction
    const significant = digits.replace(/^0+/, '')
    if (!significant.length) return '0'
    return significant.replace(/0+$/, '') + 'e' + (significant.length - fraction.length + Number(exponent ?? 0))
  }
  if (parts(token) !== parts(String(value))) {
    throw new Error('目标格式会降低该数值的精度，请用引号将高精度数字保存为字符串')
  }
}

// V8 sometimes reports a token and a snippet instead of a position. Do not
// display the snippet. Only infer missing values outside quoted strings.
function jsonLocation(text: string, message: string) {
  const native = /\(line (\d+) column (\d+)\)$/i.exec(message)
  if (native) return [Number(native[1]), Number(native[2])]
  const token = /^Unexpected token '([,\]}])'/.exec(message)?.[1]
  const end = message === 'Unexpected end of JSON input'
  if (!token && !end) return
  let line = 1, column = 1, previous = '', quoted = false, escaped = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (!quoted && c === token && (!previous || previous === ',' || previous === ':' || previous === '[' && c !== ']'))
      return [line, column]
    if (quoted && !escaped && c === '\\') escaped = true
    else {
      if (!escaped && c === '"') quoted = !quoted
      if (!quoted && !/\s/.test(c)) previous = c
      escaped = false
    }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++
      line++
      column = 1
    } else column++
  }
  if (end) return [line, column]
}

function readJSON(text: string, preserveNumbers: boolean) {
  try {
    return JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
      if (typeof value !== 'number' || !context?.source) return value
      const token = context.source
      if (preserveNumbers) return token === String(value) ? value : json.rawJSON(token)
      if (!Number.isSafeInteger(value) && /^-?\d+$/.test(token)) {
        if (token.length > 4096) throw new Error('整数过长，请改用带引号的字符串')
        return BigInt(token)
      }
      if (token !== String(value)) checkDecimal(token, value)
      return value
    }) as unknown
  } catch (error) {
    if (error instanceof RangeError) throw new Error('JSON 嵌套过深，请减少层级')
    if (!(error instanceof SyntaxError)) throw error
    const location = jsonLocation(text,error.message)
    throw new Error(location ? `JSON 第 ${location[0]} 行第 ${location[1]} 列附近有误` : 'JSON 格式有误，请检查引号、逗号和括号')
  }
}

function writeJSON(value: unknown, indent?: string) {
  return JSON.stringify(value, (_key, v: unknown) => typeof v === 'bigint' ? json.rawJSON(String(v)) : v, indent)
}

/** Bound the expanded tree before serializing. YAML aliases may contain cycles or share nodes. */
function checkTree(data: unknown, sort = false, indentWidth = 0): unknown {
  let nodes = 0, size = 0
  const ancestors = new Set<object>()
  const walk = (item: unknown, depth: number): unknown => {
    if (depth > maxDepth) throw new Error('数据嵌套超过 96 层，请减少层级')
    if (++nodes > maxNodes) throw new Error('数据展开后超过 25 万项，请分批处理')
    // Each nested JSON item starts on a new indented line. Reject large expansions
    // before stringify allocates hundreds of spaces per element on a small device.
    if (indentWidth && depth) size += 1 + depth * indentWidth
    size += typeof item === 'string' ? item.length : typeof item === 'bigint' ? String(item).length : 1
    if (size > maxOutput) throw new Error('数据展开后过长，请拆分处理')
    if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('不支持 NaN 或无穷大，请改用带引号的字符串')
    if (item === null || typeof item !== 'object' || json.isRawJSON(item)) return item
    if (ancestors.has(item)) throw new Error('数据含有循环引用，无法转换')
    ancestors.add(item)
    let result: unknown = item
    if (Array.isArray(item)) {
      if (sort) result = item.map(child => walk(child, depth + 1))
      else for (const child of item) walk(child, depth + 1)
    } else {
      const entries = Object.entries(item)
      if (sort) entries.sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))
      for (const entry of entries) {
        size += entry[0].length
        entry[1] = walk(entry[1], depth + 1)
      }
      if (sort) result = Object.fromEntries(entries)
    }
    ancestors.delete(item)
    return result
  }
  return walk(data, 0)
}

export function prettyJSON(text: string, indent: string, sort: boolean) {
  if (!['tab', '2', '4', '0'].includes(indent)) throw new Error('请选择正确的 JSON 缩进方式')
  const padding = indent === 'tab' ? '\t' : ' '.repeat(Number(indent))
  return bounded(writeJSON(checkTree(readJSON(source(text), true), sort, padding.length), padding))
}

function readLines(text: string, preserveNumbers: boolean) {
  const items: unknown[] = []
  let line = 0
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    const row = match[0].trim()
    line++
    if (!row) continue
    if (items.length >= maxRows) throw new Error('JSON Lines 超过 10 万条，请分批转换')
    try { items.push(readJSON(row, preserveNumbers)) }
    catch (err) { throw new Error(`JSON Lines 第 ${line} 行有误，${(err as Error).message}`) }
  }
  return items
}

// The Node build of yaml is CommonJS. A split ESM bundle exposes it as default.
const yaml = async () => (await import('yaml')).default

async function readYaml(text: string) {
  const { parseDocument, visit } = await yaml()
  const doc = parseDocument(text, {
    schema: 'core', stringKeys: true, intAsBigInt: true, strict: true, uniqueKeys: true, resolveKnownTags: false,
  })
  const issue = doc.errors[0] ?? doc.warnings[0]
  if (issue) {
    const row = issue.linePos?.[0]?.line
    const reason = issue.code === 'DUPLICATE_KEY' ? '键名重复' : '请检查缩进、标签或键值格式'
    throw new Error(`YAML${row ? ' 第 ' + row + ' 行' : ''} 有误，${reason}`)
  }
  visit(doc, { Scalar(_key, node) {
    if (typeof node.value === 'number' && node.source) checkDecimal(node.source, node.value)
  } })
  try { return doc.toJS({ maxAliasCount: 20 }) as unknown }
  catch { throw new Error('YAML 别名无效或引用次数过多，请展开后再试') }
}

function stripIndentation(data: unknown) {
  if (Array.isArray(data)) {
    for (const child of data) stripIndentation(child)
  } else if (object(data)) {
    const text = data['#text']
    if (typeof text === 'string' && !text.trim() && Object.keys(data).some(k => k !== '#text' && !k.startsWith('@_'))) {
      delete data['#text']
    }
    for (const child of Object.values(data)) stripIndentation(child)
  }
}

/** XML 1.0 entity references. The parser otherwise silently drops invalid numeric references. */
function checkXmlReferences(text: string) {
  if (!text.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(text)) {
    throw new Error('XML 含有无效字符')
  }
  const marker = /<!--|<!\[CDATA\[|<\?|<!DOCTYPE|<!ENTITY|&/g
  const reference = /&(amp|lt|gt|apos|quot|#\d+|#x[\da-fA-F]+);/y
  let match
  while ((match = marker.exec(text))) {
    const token = match[0]
    if (token === '<!DOCTYPE' || token === '<!ENTITY') throw new Error('请移除 XML 文档类型和实体定义后再试')
    if (token !== '&') {
      const end = token === '<!--' ? '-->' : token === '<?' ? '?>' : ']]>'
      const at = text.indexOf(end, marker.lastIndex)
      if (at === -1) throw new Error('XML 注释、处理指令或 CDATA 未闭合')
      marker.lastIndex = at + end.length
      continue
    }
    reference.lastIndex = match.index
    const entity = reference.exec(text)?.[1]
    if (!entity) throw new Error('XML 实体无效，请使用预定义实体或数字字符引用')
    marker.lastIndex = reference.lastIndex
    if (entity[0] !== '#') continue
    const n = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    if (![9, 10, 13].includes(n) && !(n >= 32 && n <= 0xd7ff || n >= 0xe000 && n <= 0xfffd || n >= 0x10000 && n <= 0x10ffff)) {
      throw new Error('XML 数字字符引用超出允许范围')
    }
  }
}

async function readXml(text: string) {
  checkXmlReferences(text)
  const { XMLParser, XMLValidator } = await import('fast-xml-parser')
  const valid = XMLValidator.validate(text)
  if (valid !== true) throw new Error(`XML 第 ${valid.err.line} 行有误，请检查标签、属性和根元素`)
  let data: unknown
  try {
    data = new XMLParser({
      ignoreAttributes: false, ignoreDeclaration: true, ignorePiTags: true, parseTagValue: false,
      parseAttributeValue: false, trimValues: false, htmlEntities: true, maxNestedTags: maxDepth,
    }).parse(text)
  } catch { throw new Error('无法解析 XML，请检查节点名称、实体与嵌套层级') }
  if (!object(data) || Object.keys(data).length !== 1 || Array.isArray(Object.values(data)[0])) {
    throw new Error('XML 必须有且仅有一个根元素')
  }
  stripIndentation(data)
  return data
}

async function writeXml(value: unknown) {
  const { XMLBuilder, XMLValidator } = await import('fast-xml-parser')
  const hasRoot = object(value) && Object.keys(value).length === 1 && !Array.isArray(Object.values(value)[0])
    && !Object.keys(value)[0].startsWith('@_') && !Object.hasOwn(value, '#text')
  const root = hasRoot ? value : { root: Array.isArray(value) ? { item: value } : value }
  let estimated = 0
  function check(v: unknown, depth: number) {
    if (typeof v === 'string' && (!v.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(v))) {
      throw new Error('数据含有 XML 不支持的字符，请先移除')
    }
    if (!object(v)) return
    for (const [key, child] of Object.entries(v)) {
      const attr = key.startsWith('@_')
      const tag = attr ? key.slice(2) : key
      if (key !== '#text' && !/^[\p{L}_:][\p{L}\p{M}\p{N}:_.·-]*$/u.test(tag)) {
        throw new Error('XML 字段名必须是合法标签名，不能有空格、特殊符号或数字开头')
      }
      if ((attr || key === '#text') && (Array.isArray(child) || object(child))) {
        throw new Error('XML 属性和 #text 需使用单个文本或数值')
      }
      const items = Array.isArray(child) ? child : [child]
      estimated += items.length * (tag.length * 2 + 4 * depth + 6)
      if (estimated > maxOutput) throw new Error('转换后的 XML 过大，请拆分或缩短字段名')
      for (const item of items) {
        if (Array.isArray(item)) throw new Error('XML 不支持直接嵌套的数组，请为每一级添加字段名')
        check(item, depth + 1)
      }
    }
  }
  check(root, 0)
  let xml: string
  try { xml = new XMLBuilder({ ignoreAttributes: false, format: true, maxNestedTags: maxDepth + 3 }).build(root) }
  catch { throw new Error('无法构造 XML，请检查节点名称和层级') }
  if (XMLValidator.validate(xml) !== true) throw new Error('生成的 XML 无效，请检查字段名和根节点')
  return xml
}

async function readTable(text: string, separator: string, engine: CsvEngine): Promise<string[][]> {
  if (!delimiters.includes(separator)) throw new Error('不支持的 CSV 分隔符')
  const { parse } = await engine.reader()
  let cells = 0, rows = 0
  try {
    return parse(text, {
      delimiter: separator, skip_empty_lines: true, bom: true, max_record_size: Mi,
      cast(value, context) {
        if (context.index >= maxColumns) throw new RangeError('表格最多 1000 列，请拆分数据')
        return value
      },
      on_record(row: string[]) {
        cells += row.length
        if (row.length > maxColumns || ++rows > maxRows || cells > maxCells) {
          throw new RangeError('表格最多 1000 列、10 万行、25 万个单元格，请拆分数据')
        }
        return row
      },
    }) as string[][]
  } catch (err) {
    if (err instanceof RangeError) throw err
    const line = (err as { lines?: number }).lines
    throw new Error(`CSV${line ? ' 第 ' + line + ' 行' : ''} 有误，请检查列数、引号、分隔符或单行长度`)
  }
}

async function csvInput(text: string, separator: string, engine: CsvEngine) {
  const [columns, ...rows] = await readTable(text, separator, engine)
  if (!columns?.length || columns.some(c => !c.trim())) throw new Error('CSV 的每一列都需要非空列名')
  if (new Set(columns).size !== columns.length) throw new Error('CSV 列名重复，请使用不同的列名')
  return { columns, rows }
}

async function readCsv(text: string, separator: string, engine: CsvEngine) {
  const { columns, rows } = await csvInput(text, separator, engine)
  const keySize = columns.reduce((sum, k) => sum + k.length, 0)
  if (keySize * rows.length > maxOutput) throw new Error('展开后的字段名过长，请缩短列名或分批处理')
  return rows.map(row => Object.fromEntries(columns.map((key, i) => [key, row[i]])))
}

async function writeCsv(data: unknown, separator: string, engine: CsvEngine) {
  const rows = Array.isArray(data) ? data : [data]
  if (!rows.length || !rows.every(object)) throw new Error('CSV 需要单个对象或由对象组成的数组')
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))]
  if (!columns.length || columns.some(k => !k.trim())) throw new Error('CSV 的每一列都需要非空列名')
  if (columns.length > maxColumns || rows.length > maxRows || columns.length * rows.length > maxCells) {
    throw new Error('表格过大，请先拆分数据')
  }
  const { stringify } = await engine.writer()
  const matrix = rows.map(row => columns.map(key => {
    const value = Object.hasOwn(row, key) ? row[key] : null
    return (Array.isArray(value) || object(value)) ? writeJSON(value) : value
  }))
  return stringify([columns, ...matrix], {
    delimiter: separator, escape_formulas: true, cast: { boolean: (value: boolean) => String(value) },
  })
}

export async function convertData(input: string, from: string, to: string, separator: string, engine: CsvEngine): Promise<string> {
  const text = source(input)
  if (![from, to].every(v => formats.includes(v))) throw new Error('请选择支持的输入和输出格式')
  if (!delimiters.includes(separator)) throw new Error('不支持的 CSV 分隔符')
  const preserveNumbers = to === 'json' || to === 'jsonl'
  // Preserve header-only CSV files and numeric-looking column names in their original order.
  if (from === 'csv' && to === 'csv') {
    const { columns, rows } = await csvInput(text, separator, engine)
    const { stringify } = await engine.writer()
    return bounded(stringify([columns, ...rows], { delimiter: separator, escape_formulas: true }))
  }
  try {
    const data = checkTree(from === 'json' ? readJSON(text, preserveNumbers)
      : from === 'jsonl' ? readLines(text, preserveNumbers)
      : from === 'yaml' ? await readYaml(text)
      : from === 'xml' ? await readXml(text)
      : await readCsv(text, separator, engine), false, to === 'json' ? 2 : 0)
    if (to === 'jsonl') {
      const rows = Array.isArray(data) ? data : [data]
      if (!rows.length || rows.length > maxRows) throw new Error('JSON Lines 需要 1 到 10 万条数据')
      return bounded(rows.map(row => writeJSON(row)).join('\n') + '\n')
    }
    if (to === 'yaml') return bounded((await yaml()).stringify(data))
    if (to === 'xml') return bounded(await writeXml(data))
    if (to === 'csv') return bounded(await writeCsv(data, separator, engine))
    return bounded(writeJSON(data, '  '))
  } catch (err) {
    if (err instanceof RangeError && /call stack/i.test(err.message)) throw new Error('数据嵌套过深，请减少层级')
    throw err
  }
}

export async function markdownTable(text: string, separator: string, engine: CsvEngine) {
  const rows = await readTable(source(text), separator, engine)
  if (!rows.length) throw new Error('请至少输入一行表头')
  const escape = (cell: string) => cell.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\`*_[\]~|]/g, '\\$&').replace(/\r\n?|\n/g, '<br>')
  const table = rows.map(row => '| ' + row.map(escape).join(' | ') + ' |')
  table.splice(1, 0, '| ' + rows[0].map(() => '---').join(' | ') + ' |')
  return bounded(table.join('\n'))
}
