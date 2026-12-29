import type { Tool, Options, Result } from './plugin.js'
import type {FeatureState} from './modules.js'

export interface Step { id:string; options:Options }
export interface Workflow { id:string; name:string; steps:Step[] }
export interface Job { steps:Step[]; files:string[]; text:string; folder:string; name?:string }
export interface Task {
  id:string
  name:string
  toolId:string
  inputCount:number
  created:number
  started?:number
  ended?:number
  status:'queued'|'running'|'done'|'error'|'cancelled'
  progress:number
  message:string
  logs:string[]
  folder?:string
  error?:string
  summary?:string
  retryable?:boolean
}
export interface Engine {
  id:string
  name:string
  description:string
  repo:string
  url:string
  license:string
  path?:string
  version?:string
  size?:number
  source?:'system'|'custom'|'managed'|'development'
  packageId?:string
  managed?:boolean
  library?:boolean
  sources?:string[]
  packageVersion?:string
  hasUpdate?:boolean
  available?:string
  packageSize?:number
  error?:string
  latest?:string
}
export interface Settings {
  theme:'system'|'light'|'dark'
  scene:'classic'|'ink'
  disabled:string[]
  favorites:string[]
  recent:string[]
  output:string
  config:Record<string,Options>
  workflows:Workflow[]
  paths:Record<string,string>
  tray:boolean
  hotkey:boolean
  zoom:number
  layout:'grid'|'list'
  repository?:string
  engineFolder?:string
}
export interface Boot {settingsUnreadable?:boolean;tools:Tool[];settings:Settings;tasks:Task[];engines:Engine[];version:string;root:string;defaultOutput:string;runtime:string;availableRuntime?:string;features:FeatureState}
export interface TaskEvent { task:Task; result?:Result }
export interface InternalJob extends Job {engines:Record<string,string>;temp:string;out:string;groups:string[];modules?:string[];offset?:number;total?:number}
export type WorkerMessage =
  | {kind:'progress';fraction:number;message?:string}
  | {kind:'log';message:string}
  | {kind:'child';pid:number;alive:boolean}
  | {kind:'load';step:number;part:string;request:number}
  | {kind:'complete';result:Result}
  | {kind:'error';message:string}

export function compatible(a:Tool,b:Tool) {
  if (['text','markdown'].includes(a.output)) return b.input==='text'
  if(a.output==='files'&&a.producesDirectories)return b.input==='paths'||b.input==='folder'
  if (a.output!=='files'||!['files','paths'].includes(b.input)) return false
  return !a.produces?.length||!b.extensions?.length||a.produces.some(x=>b.extensions!.includes(x))
}
export function active(t:Task) {return t.status==='running'||t.status==='queued'}
export const initial:Settings={
  theme:'system',scene:'classic',disabled:[],favorites:[],recent:[],output:'',config:{},workflows:[],paths:{},tray:false,hotkey:false,zoom:1,layout:'grid'
}
