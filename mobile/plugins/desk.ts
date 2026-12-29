import {longTask} from './text/long.js'
import { defaults, visible } from '../../src/shared/fields.js'
import { createTextTools } from '../../src/plugins/desk/portable.js'
import { count, diff, markdown } from '../../src/plugins/desk/text-documents.js'
import type { MobileContext, MobileTool } from '../plugin.js'
import { fileTools } from './text/files.js'
import { base64, checkSize, limit, uuid } from './text/native.js'
import { regex } from './text/regex.js'

const tools: MobileTool[] = [
  ...createTextTools({
    base64, regex, uuid,
    csv: {
      reader: () => import('csv-parse/browser/esm/sync'),
      writer: () => import('csv-stringify/browser/esm/sync'),
    },
  }),
  { ...markdown, description:'预览标题、列表、代码块和表格', placeholder:'在此输入 Markdown' },
  diff, ...fileTools, count,
]

function checked(tool: MobileTool, ctx: MobileContext) {
  const options = { ...defaults(tool), ...ctx.options }
  for (const f of tool.fields ?? []) {
    if (!visible(f, options)) continue
    const value = options[f.key]
    if (f.type === 'number') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < (f.min ?? -Infinity) || value > (f.max ?? Infinity)) {
        throw new Error(f.label + '应为 ' + f.min + ' 到 ' + f.max + ' 的整数')
      }
    } else if (f.type === 'select') {
      if (!f.choices?.some(choice => choice.value === value)) throw new Error('请选择有效的' + f.label)
    } else if (f.type === 'checkbox') {
      if (typeof value !== 'boolean') throw new Error('请检查选项“' + f.label + '”')
    } else {
      if (value === undefined && !f.required) continue
      if (typeof value !== 'string' || f.required && !value) throw new Error('请输入' + f.label)
      checkSize(value, f.label)
    }
  }
  if (tool.input === 'text') checkSize(ctx.text, '输入文本')
  if (tool.id === 'document.diff') {
    const other = String(options.other ?? '')
    const encoder = new TextEncoder()
    if (encoder.encode(ctx.text).length + encoder.encode(other).length > limit) {
      throw new Error('两段文本总量不能超过 2 MB，请分段比较')
    }
  }
  if (['dev.json','dev.convert'].includes(tool.id) && !('rawJSON' in JSON)) {
    throw new Error('当前 WebView 无法保留高精度数字，请更新 Android System WebView 后再试')
  }
  return { ...ctx, options }
}

function mobile(tool: MobileTool): MobileTool {
  const notes: Record<string,string> = {
    'dev.regex':'在独立线程运行，超过 2 秒自动中止。',
    'dev.base64':'输入和结果各限 2 MB。URL 安全编码省略末尾填充符。',
    'document.markdown':'超过 10 万字符时暂停预览，仍可保存完整原文。',
    'document.diff':'两段文本合计不超过 2 MB。较长内容建议逐行比较。',
  }
  return {
    ...tool,
    hint: [tool.hint, notes[tool.id]].filter(Boolean).join('') || undefined,
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const input = checked(tool, ctx)
      ctx.progress(0, '准备处理')
      ctx.signal.throwIfAborted()
      const result = await (longTask(tool.id,input) ?? tool.run(input))
      ctx.signal.throwIfAborted()
      if (result.text) checkSize(result.text, '输出文本')
      ctx.progress(1, '已完成')
      return result
    },
  }
}

export default tools.map(mobile)
