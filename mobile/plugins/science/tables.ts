import { checkbox, number, select, textField } from '../../../src/shared/fields.js'
import type { Field } from '../../../src/shared/plugin.js'
import { inferField, textSourceFields } from '../../../src/plugins/science/grid.js'
import { chartData, cleanData, previewData, statsTable, summarize } from '../../../src/plugins/science/operations.js'
import type { MobileTool } from '../../plugin.js'
import { each, extensions, writer } from './data.js'

const sourceFields = [
  { ...textField('sheet', 'XLSX 工作表名称', '', false), placeholder: '默认首个可见工作表' },
  ...textSourceFields,
]
const outputFields = [
  select('format', '导出格式', [['csv', 'CSV · UTF-8 含 BOM'], ['tsv', 'TSV · UTF-8 含 BOM'], ['json', 'JSON 对象数组'], ['xlsx', 'Excel 数据表 · XLSX']]),
  inferField,
]
const tableHint = '单份 2 MB、5000 行、80 列。普通 XLSX 最多 2.4 万格，仅读一张表。公式显示缓存值或公式文本，不重新计算。其他格式最多 8 万格。'
const exportHint = '导出带列名的单表副本，不保留原样式和其他工作表。CSV 和 TSV 中的疑似公式加单引号。'
const science = (tool: Omit<MobileTool, 'category'>): MobileTool => ({ ...tool, category: 'science' })

const input = { input: 'files', extensions, maxFiles: 1 } as const
const batchInput = { ...input, maxFiles: 6 }
const startField = { ...number('start', '起始数据行', 1, 1, 5000), hint: '从 1 开始，不计表头' }
const columnsField = (key: string, label: string, placeholder: string): Field => ({
  ...textField(key, label, '', false), placeholder, hint: '填列名或从 1 开始的列号，多列用逗号分隔',
})

const preview = science({
  ...input, id: 'science.preview', name: '数据表预览', icon: 'Table2',
  description: '分页查看 Excel、CSV、TSV 和 JSON 数据', keywords: ['数据预览', '表格', 'JSON', 'CSV', 'TSV', 'Excel', 'XLSX', '预览'],
  output: 'table', fields: [startField, number('limit', '显示行数', 50, 1, 120), ...sourceFields], hint: tableHint,
  async run(ctx) {
    return (await each(ctx, data => previewData(ctx, data)))[0]
  },
})

const convert = science({
  ...batchInput, id: 'science.convert', name: '表格格式转换', icon: 'ArrowRightLeft',
  description: '批量转换 XLSX、CSV、TSV 和 JSON 数据表',
  keywords: ['数据格式转换', '数据互转', 'CSV', 'TSV', 'JSON', 'Excel', 'XLSX', '表格转换'],
  output: 'files', produces: extensions, fields: [...outputFields, ...sourceFields], hint: exportHint + tableHint,
  async run(ctx) {
    let count = 0
    const write = writer(ctx, '转换')
    const outputs = await each(ctx, (data, file) => {
      count += data.rows.length
      return write(data, file)
    })
    return { outputs, summary: `已转换 ${outputs.length} 个文件 · 共 ${count} 行数据` }
  },
})

const clean = science({
  ...batchInput, id: 'science.clean', name: '数据清洗', icon: 'BrushCleaning',
  description: '批量清理首尾空格、删除空白行、按列去重和填补空值',
  keywords: ['表格清洗', '空值', '去重', '重复行', 'CSV', 'Excel', 'XLSX', 'clean'],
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
    const write = writer(ctx, '清洗')
    const outputs = await each(ctx, (data, file) => {
      const result = cleanData(ctx, data)
      removed += result.removed
      duplicates += result.duplicates
      filled += result.filled
      kept += result.data.rows.length
      return write(result.data, file)
    })
    return { outputs, summary: `保留 ${kept} 行 · 移除空行 ${removed} · 去重 ${duplicates} · 填空 ${filled}` }
  },
})

const statistics = science({
  ...batchInput, id: 'science.stats', name: '描述性统计', icon: 'ChartNoAxesCombined',
  description: '按列统计均值、中位数、标准差、四分位数和缺失值',
  keywords: ['统计分析', '标准差', '平均值', '方差', '统计量', 'CSV', 'Excel', 'XLSX', 'statistics'],
  output: 'table',
  fields: [
    columnsField('columns', '统计列', '留空时统计含数值的所有列'),
    select('mode', '标准差计算方式', [['sample', '样本标准差 · n − 1'], ['population', '总体标准差 · n']]),
    ...sourceFields,
  ],
  hint: '空白值和非数字单独计数，不参与计算。样本量为 1 时不显示样本标准差，四分位数采用线性插值。' + tableHint,
  async run(ctx) {
    const results = await each(ctx, (data, file) => summarize(ctx, data, file.name))
    return statsTable(ctx, results)
  },
})

const chart = science({
  ...input, id: 'science.chart', name: '表格生成图表', icon: 'ChartColumn',
  description: '用指定数据列绘制柱状图、折线图或散点图',
  keywords: ['绘图', '趋势', '可视化', '统计图', '柱形图', '折线图', '散点图', 'Excel', 'XLSX', 'chart'],
  output: 'chart', fields: [
    select('type', '图表类型', [['bar', '柱状图'], ['line', '折线图'], ['scatter', '散点图']]),
    { ...textField('x', '横轴标签列', '', false), placeholder: '默认首列，填 0 使用行号' },
    columnsField('y', '绘制的数值列', '默认取前四个含数值的其他列'),
    startField, number('limit', '最多读取数据行', 100, 1, 500),
    select('invalid', '缺失值或非数字', [['skip', '跳过该行并计数'], ['error', '停止并提示行号']]),
    ...sourceFields,
  ],
  hint: '横轴按原始行序等距显示标签，最多 4 组数据。自动选列时建议检查横轴和数值列是否符合预期。' + tableHint,
  async run(ctx) {
    return (await each(ctx, (data, _, local) => chartData(local, data)))[0]
  },
})

export const tables: MobileTool[] = [preview, clean, convert, statistics, chart]
