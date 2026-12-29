import type { Context, Result, Tool } from '../../shared/plugin.js'

/** Platform-neutral calculations and validation, shared by the desktop worker and mobile web app. */
export type CalculationContext = Pick<Context, 'text' | 'options' | 'signal' | 'progress'>
interface Calculation extends Omit<Tool, 'input'> {
  input: 'text'
  run(ctx: CalculationContext): Promise<Omit<Result, 'files'>>
}
export const computation = (tool: Omit<Calculation, 'category'>): Calculation => ({ ...tool, category: 'science' })

export const MiB = 1024 * 1024

export function int(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label}应为 ${min} 到 ${max} 之间的整数`)
  }
  return value
}

export function decimal(value: number, digits = 12) {
  return Number(value.toPrecision(digits)).toString()
}

export function scalar(value: string) {
  const text = value.trim()
  if (!text || text.length > 128 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return undefined
  const n = Number(text)
  return Number.isFinite(n) ? n : undefined
}
