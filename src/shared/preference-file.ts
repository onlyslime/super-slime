import type {Platform} from './workflow-file.js'

type Label={id:string;name:string}
export type Appearance={theme:'system'|'light'|'dark';palette:'classic'|'ink'}
export type PortablePreferences=Appearance&{favorites:string[]}
export type TransferState=PortablePreferences&{hidden:string[]}
export type Incoming=PortablePreferences&{platform:Platform}
const kind='super-slime/preferences'
const maxBytes=32768
const maxFavorites=512
const names=['kind','version','platform','theme','palette','favorites']

// This is deliberately separate from the application profile. Never serialize
// the profile, tool settings, system switches, paths, or a user's documents.
function parse(value:unknown):Incoming{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('偏好格式不完整')
  const data=value as Record<string,unknown>
  if(data.kind!==kind)throw Error('请选择 super-slime 导出的偏好文件')
  if(data.version!==1)throw Error('不支持此版本的偏好文件')
  if(Object.keys(data).some(key=>!names.includes(key)))throw Error('偏好文件含有无法识别的字段')
  const {theme,palette,favorites,platform}=data
  if(platform!=='windows'&&platform!=='android')throw Error('来源平台不正确')
  if(theme!=='system'&&theme!=='light'&&theme!=='dark'||palette!=='classic'&&palette!=='ink')throw Error('外观设置无法识别')
  if(!Array.isArray(favorites)||favorites.length>maxFavorites||favorites.some(id=>
    typeof id!=='string'||id.length>80||!/^[a-zA-Z][\w-]*(?:\.[a-zA-Z0-9_-]+)+$/.test(id)
  )||new Set(favorites).size!==favorites.length)throw Error('收藏列表不正确')
  return {platform,theme,palette,favorites}
}

export function exportPreferences(state:TransferState,tools:readonly Label[],platform:Platform):string{
  const available=new Set(tools.map(t=>t.id))
  const favorites=[...new Set(state.favorites.filter(id=>available.has(id)&&!state.hidden.includes(id)))]
  const record={kind,version:1,platform,theme:state.theme,palette:state.palette,favorites}
  parse(record)
  const text=JSON.stringify(record,null,2)+'\n'
  if(new TextEncoder().encode(text).length>maxBytes)throw Error('收藏列表过长，请先精简收藏')
  return text
}
export async function readPreferences(file:File):Promise<Incoming>{
  if(!/\.json$/i.test(file.name)||!file.size||file.size>maxBytes)throw Error('请选择 32 KiB 以内的偏好 JSON 文件')
  let value:unknown
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}
  catch{throw Error('偏好文件读取失败，请检查 UTF-8 编码和 JSON 格式')}
  return parse(value)
}
export function reviewPreferences(incoming:Incoming,current:TransferState,tools:readonly Label[]){
  const known=new Map(tools.map(t=>[t.id,t]))
  const added:Label[]=[]
  let skipped=0,kept=0
  for(const id of incoming.favorites){
    const tool=known.get(id)
    if(!tool||current.hidden.includes(id))skipped++
    else if(current.favorites.includes(id))kept++
    else added.push(tool)
  }
  const changesAppearance=incoming.theme!==current.theme||incoming.palette!==current.palette
  function merge(stars:boolean,appearance:boolean):Partial<PortablePreferences>{
    const patch:Partial<PortablePreferences>={}
    if(stars&&added.length)patch.favorites=[...current.favorites,...added.map(t=>t.id)]
    if(appearance&&changesAppearance){patch.theme=incoming.theme;patch.palette=incoming.palette}
    return patch
  }
  return {added,kept,skipped,changesAppearance,merge}
}
