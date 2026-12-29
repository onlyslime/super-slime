import { select, textField } from '../../shared/fields.js'
import type { Context, Field } from '../../shared/plugin.js'
import { checkValues, limits, type Dataset, type Grid } from './limits.js'
import { localBytes, save, stem, suffix } from './shared.js'
import { decode, delimited, infer, inferField, jsonRows, makeDelimited, makeJson, rectangular, textSourceFields } from './grid.js'

export const extensions = ['csv', 'tsv', 'xlsx', 'json']
export const sourceFields: Field[] = [
  { ...textField('sheet', 'Excel 工作表名称', '', false), placeholder: '默认首个可见工作表' },
  ...textSourceFields,
]
export const outputFields: Field[] = [
  select('format', '导出格式', [['xlsx', 'Excel 工作簿 · XLSX'], ['csv', 'CSV · UTF-8 含 BOM'], ['tsv', 'TSV · UTF-8 含 BOM'], ['json', 'JSON 对象数组']]),
  inferField,
]
export const tableHint = '每个文件最多 8 MB、2 万行、256 列、20 万个单元格。仅处理所选工作表，读取公式缓存，不执行宏和公式。'
export const exportHint = '导出数据副本，保留表头，不保留样式、公式和其他工作表。CSV / TSV 中的疑似公式会加单引号。'

export async function readData(ctx: Context, file: string): Promise<Dataset> {
  const bytes = await localBytes(ctx, file, limits.fileBytes)
  const format = suffix(file)
  const notes: string[] = []
  let rows: Grid, header = !!ctx.options.header
  if (format === 'xlsx') {
    rows = await (await import('./xlsx.js')).loadXlsx(bytes, String(ctx.options.sheet ?? '').trim(), ctx.signal, notes)
  } else if (format === 'json') {
    const result = jsonRows(decode(bytes, 'utf-8'), notes)
    rows = result.rows
    header ||= !!result.header
  } else if (format === 'csv' || format === 'tsv') {
    let delimiter = String(ctx.options.delimiter)
    if (delimiter === 'auto') delimiter = format === 'tsv' ? '\t' : ','
    const { parse } = await import('csv-parse/sync')
    rows = delimited(decode(bytes, String(ctx.options.encoding)), delimiter, parse)
  } else throw new Error('不支持该表格格式')
  ctx.signal.throwIfAborted()
  return rectangular(rows, header, notes)
}

export async function writeData(ctx: Context, file: string, data: Dataset, operation: string) {
  const format = String(ctx.options.format)
  checkValues([data.columns, ...data.rows])
  if (ctx.options.numeric) data.rows = data.rows.map(row => row.map(infer))
  let result: Buffer | string
  if (format === 'xlsx') {
    result = await (await import('./xlsx.js')).makeXlsx(data.columns, data.rows, ctx.signal)
  } else if (format === 'json') {
    result = makeJson(data)
  } else if (format === 'csv' || format === 'tsv') {
    const { stringify } = await import('csv-stringify/sync')
    result = makeDelimited(data, format === 'tsv' ? '\t' : ',', stringify)
  } else throw new Error('请选择导出格式')
  return save(ctx, `${stem(file)}_${operation}.${format}`, result)
}
