import type { Field, Options } from '../../../src/shared/plugin.js'
import { number, select, visible } from '../../../src/shared/fields.js'
import type { MobileContext, MobileOutput, MobileResult, MobileTool } from '../../plugin.js'

export const limits = { files: 12, fileBytes: 20 * 1024 ** 2, totalBytes: 64 * 1024 ** 2, resultBytes: 32 * 1024 ** 2 }
export const extensions = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif']
export const still = '仅处理首帧，另存副本不保留 EXIF。单张最多 20 MB、2400 万像素。'
export const images = { extensions, input: 'files', output: 'files', maxFiles: limits.files } as const
export const formats = [['jpg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP']]
export const format = (initial = 'same') => select('format', '输出格式', initial === 'same'
  ? [['same', '跟随原图，GIF 转 PNG'], ...formats] : formats, initial)
export const quality: Field = {
  ...number('quality', '图像质量', 90, 1, 100), showIf: { key: 'format', value: ['jpg', 'webp'] },
}
export const color = (key: string, label: string, initial: string): Field => ({ key, label, type: 'color', default: initial })
export const rgb = (hex: string) => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16))
export const sizeText = (bytes: number) => bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(2) + ' MB' : (bytes / 1024).toFixed(1) + ' KB'
export const stem = (file: File) => {
  const raw = file.name.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()
  return Array.from(raw).slice(0, 80).join('') || '图片'
}
export function check(ctx: MobileContext) {
  if (ctx.signal.aborted) throw new DOMException('已取消处理', 'AbortError')
}
export async function yieldTask(ctx: MobileContext) {
  check(ctx)
  await new Promise<void>(done => setTimeout(done, 0))
  check(ctx)
}

function validate(fields: Field[], values: Options): Options {
  const options: Options = {}
  for (const field of fields) {
    if (!visible(field, options)) continue
    const value = values[field.key] ?? field.default
    const invalid = () => new Error(`请检查「${field.label}」的取值`)
    if (value == null || (field.required && !String(value).trim())) throw invalid()
    if (field.type === 'number') {
      const n = Number(value)
      if (typeof value === 'boolean' || !Number.isInteger(n) || n < (field.min ?? -Infinity) || n > (field.max ?? Infinity)) throw invalid()
      options[field.key] = n
    } else {
      if (field.type === 'select' && !field.choices?.some(opt => opt.value === value)) throw invalid()
      if (field.type === 'checkbox' && typeof value !== 'boolean') throw invalid()
      if (field.type === 'color' && !/^#[0-9a-f]{6}$/i.test(String(value))) throw invalid()
      options[field.key] = value
    }
  }
  return options
}

export function tool(spec: Omit<MobileTool, 'category'>): MobileTool {
  return {
    category: 'image', version: '1.0.0', maxFileBytes:limits.fileBytes, maxBatchBytes:limits.totalBytes, ...spec,
    async run(context) {
      check(context)
      const ctx = { ...context, options: validate(spec.fields ?? [], context.options) }
      if (spec.input === 'files') {
        if (ctx.files.length < (spec.minFiles ?? 1)) throw new Error(`请至少选择 ${spec.minFiles ?? 1} 张图片`)
        if (ctx.files.length > (spec.maxFiles ?? limits.files)) throw new Error(`最多选择 ${spec.maxFiles ?? limits.files} 张图片`)
        let total = 0
        for (const file of ctx.files) {
          if (!file.size || file.size > limits.fileBytes) throw new Error(`${file.name} 为空或超过 20 MB`)
          if ((total += file.size) > limits.totalBytes) throw new Error('一批图片最多 64 MB，请分批处理')
        }
      }
      ctx.progress(0, '准备处理')
      const result = await spec.run(ctx)
      check(ctx)
      ctx.progress(1, result.summary ?? '处理完成')
      return result
    },
  }
}

export type Tick = (fraction: number, message?: string) => void
export async function each<T>(
  ctx: MobileContext, process: (file: File, index: number, tick: Tick) => Promise<T>,
): Promise<T[]> {
  const result: T[] = []
  for (const [index, file] of ctx.files.entries()) {
    const tick: Tick = (v, message) => {
      check(ctx)
      ctx.progress((index + v) / ctx.files.length, `${index + 1}/${ctx.files.length} · ${message ?? file.name}`)
    }
    tick(0)
    await yieldTask(ctx)
    try { result.push(await process(file, index, tick)) }
    catch (error) {
      check(ctx)
      throw new Error(`${file.name} · ${error instanceof Error ? error.message : '无法处理图片'}`)
    }
    tick(1)
  }
  return result
}

export class Outputs {
  readonly outputs: MobileOutput[] = []
  private readonly names = new Set<string>()
  private bytes = 0
  image?: string

  add(name: string, blob: Blob) {
    if (!blob.size) throw new Error('图片编码未生成内容')
    if ((this.bytes += blob.size) > limits.resultBytes) throw new Error('处理结果共超过 32 MB，请分批处理或缩小图片')
    const dot = name.lastIndexOf('.')
    let unique = name
    for (let i = 2; this.names.has(unique.toLowerCase()); i++) unique = `${name.slice(0, dot)} (${i})${name.slice(dot)}`
    this.names.add(unique.toLowerCase())
    this.outputs.push({ name: unique, blob })
  }
  done(originalBytes?: number): MobileResult {
    let summary = `已生成 ${this.outputs.length} 个文件 · ${sizeText(this.bytes)}`
    if (originalBytes) {
      const ratio = this.bytes / originalBytes
      summary += ` · 体积${ratio > 1 ? '增加' : '减少'} ${Math.abs(100 * (ratio - 1)).toFixed(1)}%`
    }
    if (this.outputs.length > 1 && this.image) summary += ' · 预览首张'
    return { outputs: this.outputs, summary, image: this.image }
  }
}
