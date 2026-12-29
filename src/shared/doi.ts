export type Metadata = Record<string, unknown>
export const record = (value: unknown): Metadata => value && typeof value === 'object' && !Array.isArray(value) ? value as Metadata : {}
const field = (value: unknown): string => {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 4096)
}
const first = (value: unknown) => field(Array.isArray(value) ? value[0] : value)

export function cleanDoi(text:string){
  const doi = text.trim()
  if (doi.length > 255 || !/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(doi) ||
      doi.split('/').some(part => !part || part === '.' || part === '..') || !/[a-z0-9]/i.test(doi.slice(doi.indexOf('/') + 1))) {
    throw new Error('请只输入一个纯 DOI，不含网址、前缀标签、空格或其他文字')
  }
  return doi
}

function published(data: Metadata): string {
  for (const key of ['published', 'issued', 'published-online', 'published-print']) {
    const parts = record(data[key])['date-parts']
    if (!Array.isArray(parts) || !Array.isArray(parts[0])) continue
    const date = parts[0].slice(0, 3).map((part: unknown, i: number) => field(part).padStart(i ? 2 : 4, '0')).join('-')
    if (/^\d{4}(-\d{2}){0,2}$/.test(date)) return date
  }
  return ''
}

export function referenceResult(data:Metadata,doi:string,reportedCount?:unknown){
  if (field(data.DOI).toLowerCase() !== doi.toLowerCase()) throw new Error('Crossref 返回的 DOI 与输入不符')
  const source = first(data['container-title']), title = first(data.title), date = published(data)
  const people = Array.isArray(data.author) ? data.author : []
  const count = typeof reportedCount==='number' && Number.isSafeInteger(reportedCount)
    && people.length===40 && reportedCount>=40 && reportedCount<=1_000_000 ? reportedCount : people.length
  const authors = people.slice(0, 40).map((item: unknown) => {
    const person = record(item)
    return field(person.name) || [field(person.given), field(person.family)].filter(Boolean).join(' ')
  }).filter(Boolean).join('、') + (count > 40 ? ` 等 ${count} 人` : '')
  const volume = field(data.volume), issue = field(data.issue), page = field(data.page)
  const table = {
    columns: ['字段', 'Crossref 记录'],
    rows: [
      ['标题', title], ['作者', authors], ['发表日期', date], ['刊名或书名', source], ['卷', volume],
      ['期', issue], ['页码', page], ['出版机构', field(data.publisher)], ['文献类型', field(data.type)], ['DOI', field(data.DOI)],
    ].filter(row => row[1]),
  }
  const text = [title, authors, [source, date].filter(Boolean).join(' · '), 'DOI ' + field(data.DOI)].filter(Boolean).join('\n')
  return { table, text, summary: '已查询 Crossref · 1 条题录' }
}
