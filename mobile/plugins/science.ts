import type { Field, Options } from '../../src/shared/plugin.js'
import { visible } from '../../src/shared/fields.js'
import { calculation } from '../../src/plugins/science/calculation.js'
import type { MobileTool } from '../plugin.js'
import { tables } from './science/tables.js'

function validate(fields: Field[], values: Options): Options {
  const options: Options = {}
  for (const field of fields) {
    if (!visible(field, options)) continue
    const value = values[field.key] ?? field.default
    const invalid = () => new Error(`请检查「${field.label}」的取值`)
    if (value == null || (field.required && !String(value).trim())) throw invalid()
    if (field.type === 'number') {
      const n = Number(value)
      if (typeof value === 'boolean' || !Number.isFinite(n) || (field.step === 1 && !Number.isInteger(n))) throw invalid()
      if (n < (field.min ?? -Infinity) || n > (field.max ?? Infinity)) throw invalid()
      options[field.key] = n
    } else {
      if (field.type === 'select' && !field.choices?.some(o => o.value === value)) throw invalid()
      if (field.type === 'checkbox' && typeof value !== 'boolean') throw invalid()
      if (field.type === 'text' && (typeof value !== 'string' || value.length > 512)) throw invalid()
      options[field.key] = value
    }
  }
  return options
}

function mobile(tool: MobileTool): MobileTool {
  return {
    ...tool, version: '1.0.0',
    async run(ctx) {
      const { signal } = ctx
      const progress = (fraction: number, message?: string) => {
        signal.throwIfAborted()
        ctx.progress(fraction, message)
        signal.throwIfAborted()
      }
      progress(0, '准备处理')
      const options = validate(tool.fields ?? [], ctx.options)
      if (tool.input === 'files' && (!ctx.files.length || ctx.files.length > (tool.maxFiles ?? 1))) {
        throw new Error(`请选择 1 至 ${tool.maxFiles ?? 1} 个数据文件`)
      }
      const result = await tool.run({ ...ctx, options, progress })
      progress(1, result.summary ?? '处理完成')
      return result
    },
  }
}

const science: MobileTool[] = [...calculation, ...tables].map(mobile)
export default science
