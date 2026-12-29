import type {Options,Result,Tool} from '../src/shared/plugin.js'

export interface MobileContext {
  files:File[]
  text:string
  options:Options
  signal:AbortSignal
  progress:(fraction:number,message?:string)=>void
}
export interface MobileOutput {name:string;blob:Blob}
export interface MobileResult extends Omit<Result,'files'> {
  outputs?:MobileOutput[]
}
export interface MobileTool extends Omit<Tool,'input'> {
  input:'files'|'text'|'none'
  maxFileBytes?:number
  maxBatchBytes?:number
  flow?:import('../src/shared/types.js').Workflow
  run(ctx:MobileContext):MobileResult|Promise<MobileResult>
}
