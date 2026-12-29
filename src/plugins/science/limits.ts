import type { Result } from '../../shared/plugin.js'
import { MiB } from './core.js'

export type Cell = NonNullable<Result['table']>['rows'][number][number]
export type Grid = Cell[][]
export interface Dataset { columns: string[]; rows: Grid; notes: string[] }
export const limits = {
  fileBytes: 8 * MiB, expandedBytes: 32 * MiB, rows: 20000, columns: 256,
  cells: 200000, chars: 8 * MiB, perCell: 32767,
}
export type TableSize = Pick<typeof limits, 'rows' | 'columns' | 'cells'>
export function checkSize(height: number, width: number, size: TableSize = limits) {
  if (height > size.rows + 1 || width > size.columns || height * width > size.cells) {
    throw new Error(`表格过大，请限制在 ${size.rows} 行、${size.columns} 列和 ${size.cells} 个单元格以内`)
  }
}
export function checkValues(rows: Grid) {
  let chars = 0
  for (const row of rows) {
    for (const value of row) {
      if (typeof value === 'string') {
        if (value.length > limits.perCell) throw new Error('单个单元格超过 32767 个字符')
        if ((chars += value.length) > limits.chars) throw new Error('表格文本总量超过 8 MiB 字符限制')
        if (value.includes('\0')) throw new Error('内容包含空字符，请检查文件编码')
      } else if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('表格中存在超出有效范围的数值')
    }
  }
}
