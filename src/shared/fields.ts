import type { Field, Tool, Options } from './plugin.js'

export const select = (key:string, label:string, choices:string[][], initial?:string):Field => ({
  key,label,type:'select',default:initial ?? choices[0][0],choices:choices.map(([value,title])=>({value,label:title ?? value}))
})
export const number = (key:string, label:string, initial:number, min:number, max:number, step=1):Field => ({
  key,label,type:'number',default:initial,min,max,step,required:true
})
export const checkbox = (key:string, label:string, initial=false):Field => ({key,label,type:'checkbox',default:initial})
export const textField = (key:string, label:string, initial='', required=true):Field => ({key,label,type:'text',default:initial,required})
export function defaults(tool:Tool):Options {
  return Object.fromEntries((tool.fields??[]).filter(f=>f.default!==undefined).map(f=>[f.key,f.default!]))
}
export function visible(f:Field, values:Options) {
  if(!f.showIf) return true
  const expected=f.showIf.value,actual=values[f.showIf.key]
  return Array.isArray(expected)?expected.includes(actual):actual===expected
}
