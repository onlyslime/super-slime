import { visible } from '../../../src/shared/fields.js'
import type { Field, Options } from '../../../src/shared/plugin.js'
import type { MobileContext, MobileTool } from '../../plugin.js'

export const MiB = 1024 ** 2
export const turn = async (signal: AbortSignal) => {
  signal.throwIfAborted()
  await new Promise<void>(resolve => setTimeout(resolve, 0))
  signal.throwIfAborted()
}
export const extension = (file: File) => /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? ''

function optionsOf(fields: Field[], values: Options): Options {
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
      if (field.type === 'select' && !field.choices?.some(c => c.value === value)) throw invalid()
      if (field.type === 'checkbox' && typeof value !== 'boolean') throw invalid()
      if (field.type === 'text' && (typeof value !== 'string' || value.length > 512)) throw invalid()
      options[field.key] = value
    }
  }
  return options
}

type Specification = Omit<MobileTool, 'input' | 'category' | 'output'> & { output?: 'files' | 'table' }
export function batch(spec: Specification, maxMB?: number, singleMB?: number): MobileTool {
  const min = spec.minFiles ?? 1, max = spec.maxFiles ?? 64
  return {
    input: 'files', output: 'files', category: 'file', version: '1.0.0', ...spec, maxFiles: max,
    ...(singleMB ? {maxFileBytes:singleMB*MiB} : {}), ...(maxMB ? {maxBatchBytes:maxMB*MiB} : {}),
    async run(ctx) {
      const progress: MobileContext['progress'] = (fraction, label) => {
        ctx.signal.throwIfAborted()
        ctx.progress(fraction, label)
        ctx.signal.throwIfAborted()
      }
      progress(0, '检查所选文件')
      if (ctx.files.length < min || ctx.files.length > max) {
        throw new Error(min === max ? `请选择 ${min} 个文件` : `请选择 ${min} 至 ${max} 个文件`)
      }
      const options = optionsOf(spec.fields ?? [], ctx.options)
      let total = 0
      for (const file of ctx.files) {
        if (spec.extensions?.length && !spec.extensions.includes(extension(file))) throw new Error('不支持的文件格式 · ' + file.name)
        if (singleMB && file.size > singleMB * MiB) throw new Error(`单个文件最多 ${singleMB} MB · ${file.name}`)
        if (maxMB && (total += file.size) > maxMB * MiB) throw new Error(`所选文件合计超过 ${maxMB} MB，请分批处理`)
      }
      const result = await spec.run({ ...ctx, options, progress })
      progress(1, result.summary ?? '处理完成')
      return result
    },
  }
}

const reserved = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9]|lpt[0-9]) *(?:\.|$)/i
const special = /^(?:__proto__|constructor|prototype)$/i
export const blocked = (value: string) => {
  const key = value.normalize('NFKC')
  return !key || /[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/u.test(value) || /[\\/]/.test(key) || /[ .]$/.test(key) ||
    key !== key.trim() || reserved.test(key) || special.test(key)
}

const encoder = new TextEncoder()
function clip(value: string, maxBytes: number) {
  if (encoder.encode(value).length <= maxBytes) return value
  let text = '', n = 0
  for (const char of value) {
    if ((n += encoder.encode(char).length) > maxBytes) break
    text += char
  }
  return text
}
export function unique(files: File[] = []) {
  const names = new Set(files.map(file => file.name.normalize('NFC').toLowerCase()))
  return (original: string) => {
    const value = original.normalize('NFC').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/gu, '_').trim().replace(/[ .]+$/, '')
    const dot = value.lastIndexOf('.')
    const ext = dot > 0 && encoder.encode(value.slice(dot)).length <= 40 ? value.slice(dot) : ''
    const stem = clip(value.slice(0, value.length - ext.length), 180).trim().replace(/[ .]+$/, '') || '未命名'
    const base = reserved.test(stem.normalize('NFKC')) || special.test(stem) ? '_' + stem : stem
    let name = base + ext
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} (${n})${ext}`
    names.add(name.toLowerCase())
    return name
  }
}
