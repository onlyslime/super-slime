import { basename } from 'node:path'
import { checkbox, number, select, textField } from '../../shared/fields.js'
import type { Field, Plugin } from '../../shared/plugin.js'
import { exportHint, extensions, outputFields, readData, sourceFields, tableHint, writeData } from './dataset.js'
import { chartData, cleanData, previewData, statsTable, summarize } from './operations.js'
import type { Dataset } from './limits.js'
import { batch, science } from './shared.js'

const input = { input: 'files', extensions, maxFiles: 1 } as const
const batchInput = { ...input, maxFiles: 12 }
const startField = { ...number('start', '起始数据行', 1, 1, 20000), hint: '从 1 开始，不计表头' }
const columnsField = (key: string, label: string, placeholder: string): Field => ({
  ...textField(key, label, '', false), placeholder, hint: '填列名或从 1 开始的列号，多列用逗号分隔',
})
const notes = (data: Dataset) => data.notes.length ? ' · ' + data.notes.join(' · ') : ''

const preview = science({
  ...input, id: 'science.preview', name: '数据表预览', icon: 'Table2',
  description: '分页查看 CSV、TSV、JSON 和 Excel 工作表', keywords: ['数据预览', '表格', 'XLSX', 'CSV', 'Excel', '预览'],
  output: 'table', fields: [startField, number('limit', '显示行数', 50, 1, 300), ...sourceFields], hint: tableHint,
  async run(ctx) {
    return previewData(ctx, await readData(ctx, ctx.files[0]))
  },
})

const convert = science({
  ...batchInput, id: 'science.convert', name: '表格格式转换', icon: 'ArrowRightLeft',
  description: '批量转换 CSV、TSV、JSON 对象数组与 XLSX',
  keywords: ['数据格式转换', '数据互转', 'CSV', 'TSV', 'Excel', 'XLSX', 'JSON', '表格转换'],
  output: 'files', produces: extensions, fields: [...outputFields, ...sourceFields], hint: exportHint + tableHint,
  async run(ctx) {
    let count = 0
    const files = await batch(ctx, async file => {
      const data = await readData(ctx, file)
      count += data.rows.length
      if (data.notes.length) ctx.log(basename(file) + notes(data))
      return writeData(ctx, file, data, '转换')
    })
    return { files, summary: `已转换 ${files.length} 个文件 · 共 ${count} 行数据` }
  },
})

const clean = science({
  ...batchInput, id: 'science.clean', name: '数据清洗', icon: 'BrushCleaning',
  description: '批量清理首尾空格、删除空白行、按列去重和填补空值',
  keywords: ['表格清洗', '空值', '去重', '重复行', 'CSV', 'Excel', 'clean'],
  output: 'files', produces: extensions, hint: '按清理空格、移除空行、去重、填空的顺序处理。' + exportHint + tableHint,
  fields: [
    checkbox('trim', '清理文本单元格首尾空格', true), checkbox('removeEmpty', '移除整行空白的数据', true),
    checkbox('deduplicate', '移除重复行，保留首次出现的记录', true),
    { ...columnsField('keys', '去重依据', '留空时比较整行'), showIf: { key: 'deduplicate', value: true } },
    { ...textField('fill', '用以下内容填空', '', false), placeholder: '留空时保持原样' },
    ...outputFields, ...sourceFields,
  ],
  async run(ctx) {
    let removed = 0, duplicates = 0, filled = 0, kept = 0
    const files = await batch(ctx, async file => {
      const result = cleanData(ctx, await readData(ctx, file))
      removed += result.removed
      duplicates += result.duplicates
      filled += result.filled
      kept += result.data.rows.length
      return writeData(ctx, file, result.data, '清洗')
    })
    return { files, summary: `保留 ${kept} 行 · 移除空行 ${removed} · 去重 ${duplicates} · 填空 ${filled}` }
  },
})

const statistics = science({
  ...batchInput, id: 'science.stats', name: '描述性统计', icon: 'ChartNoAxesCombined',
  description: '按列统计均值、中位数、标准差、四分位数和缺失值',
  keywords: ['统计分析', '标准差', '平均值', '方差', '统计量', 'CSV', 'Excel', 'statistics'],
  output: 'table',
  fields: [
    columnsField('columns', '统计列', '留空时统计含数值的所有列'),
    select('mode', '标准差计算方式', [['sample', '样本标准差 · n − 1'], ['population', '总体标准差 · n']]),
    ...sourceFields,
  ],
  hint: '空白值和非数字单独计数，不参与计算。样本量为 1 时不显示样本标准差，四分位数采用线性插值。' + tableHint,
  async run(ctx) {
    const results = await batch(ctx, async file => summarize(ctx, await readData(ctx, file), basename(file)))
    return statsTable(ctx, results)
  },
})

const chart = science({
  ...input, id: 'science.chart', name: '表格生成图表', icon: 'ChartColumn',
  description: '用指定数据列绘制柱状图、折线图或散点图',
  keywords: ['绘图', '趋势', '可视化', '统计图', '柱形图', '折线图', '散点图', 'chart', 'Excel'],
  output: 'chart', fields: [
    select('type', '图表类型', [['bar', '柱状图'], ['line', '折线图'], ['scatter', '散点图']]),
    { ...textField('x', '横轴标签列', '', false), placeholder: '默认首列，填 0 使用行号' },
    columnsField('y', '绘制的数值列', '默认取前四个含数值的其他列'),
    startField, number('limit', '最多读取数据行', 200, 1, 1000),
    select('invalid', '缺失值或非数字', [['skip', '跳过该行并计数'], ['error', '停止并提示行号']]),
    ...sourceFields,
  ],
  hint: '横轴按原始行序等距显示标签，最多 4 组数据。自动选列时建议检查横轴和数值列是否符合预期。' + tableHint,
  async run(ctx) {
    return chartData(ctx, await readData(ctx, ctx.files[0]))
  },
})

export const tables: Plugin[] = [preview, clean, convert, statistics, chart]
