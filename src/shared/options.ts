import type { Options, Tool, Value } from './plugin.js'

export function checkOptions(tool:Tool, raw:Options={}, isAbsolute:(path:string)=>boolean=()=>false) {
  const values:Options = {}
  for (const f of tool.fields ?? []) {
    let val:Value|undefined = Object.hasOwn(raw,f.key) ? raw[f.key] : f.default
    if (f.showIf) {
      const condition = f.showIf.value
      if (Array.isArray(condition) ? !condition.includes(values[f.showIf.key]) : values[f.showIf.key] !== condition) continue
    }
    const error = () => new Error('请检查「' + f.label + '」的取值')
    if (val === undefined || val === '') {
      if (f.required) throw error()
      if (val === '') values[f.key] = val
      continue
    }
    if (f.type === 'number') {
      if (typeof val === 'boolean') throw error()
      val = Number(val)
      if(!Number.isFinite(val) || val < (f.min ?? -Infinity) || val > (f.max ?? Infinity)) throw error()
    } else if (f.type === 'checkbox') {
      if (typeof val !== 'boolean') throw error()
    } else {
      if (typeof val !== 'string') throw error()
      if (f.type === 'select' && !f.choices?.some(c=> c.value===val)) throw error()
      if (f.type === 'color' && !/^#[\da-f]{6}$/i.test(val)) throw error()
      if ((f.type === 'folder' || f.type==='file') && !isAbsolute(val)) throw error()
    }
    values[f.key] = val
  }
  return values
}
