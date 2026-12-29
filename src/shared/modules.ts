export interface Part {
  /** Relative path, never supplied by a downloaded file. */
  path:string
  /** Omitted for legacy Gzip modules and uncompressed upstream distributions. */
  codec?:'br'
  /** SHA-256 of the exact artifact and its decompressed contents. */
  key:string
  hash:string
  size:number
  bytes:number
  imports:string[]
  /** Optional exact upstream npm distribution. Verified before loading. */
  remote?:string
  /** Non-executable formula typeface, only used by the online Windows build. */
  font?:{family:string;weight:string;style:string}
}
export interface Library {
  version:string
  revision:string
  platform:'windows'|'android'
  parts:Record<string,Part>
  initial:Record<string,string[]>
  repository?:string
}
export interface PreviousModules {
  count:number
  bytes:number
  versions:number
  unknown:number
  token:string
}
export interface FeatureState {
  modular:boolean
  local:boolean
  source:string
  cached:string[]
  bytes:number
  usage:Record<string,number>
  damaged?:string[]
  version?:string
  providers?:string[]
}
export const bundled:FeatureState={modular:false,local:false,source:'',cached:[],bytes:0,usage:{}}

export function closure(library:Library,entries:string[]) {
  const visited=new Set<string>()
  const add=(name:string)=>{
    if(visited.has(name))return
    const part=Object.hasOwn(library.parts,name)&&library.parts[name]
    if(!part)throw Error('此功能未列入当前版本清单，请检查软件版本')
    visited.add(name)
    for(const child of part.imports)add(child)
  }
  for(const name of entries)add(name)
  return Array.from(visited)
}
