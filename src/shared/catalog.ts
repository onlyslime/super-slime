import type {Category,Tool} from './plugin.js'

// Keep plugin categories stable for workflows and preferences. Only the catalog
// groups them for people browsing by the kind of work they want to do.
export const groups={
  picture:'图片', media:'音视频', documents:'PDF 与文档', files:'文件',
  text:'文本与开发', data:'数据与计算', system:'系统'
} as const
export type Group = keyof typeof groups
export const groupIds=Object.keys(groups) as Group[]
const sections:Record<Category,Group>={
  image:'picture',video:'media',audio:'media',pdf:'documents',document:'documents',file:'files',
  dev:'text',science:'data',system:'system',other:'data'
}
const textTools=new Set(['document.diff','document.encoding','document.replace','document.count','document.markdown'])
type Item=Pick<Tool,'category'|'id'>
export function groupOf(t:Item):Group {
  return textTools.has(t.id)?'text':sections[t.category]
}
// Common actions come first on both platforms regardless of plugin file order.
// The rest remain in registration order, including newly added plugins.
const leads:Record<Group,string[]>={
  picture:['image.convert','image.compress','image.resize','image.crop','image.rotate','image.watermark','image.cutout','image.join'],
  media:['video.convert','video.compress','video.trim','video.audio','video.gif','video.transcribe','audio.convert','audio.trim','audio.denoise','audio.transcribe'],
  documents:['pdf.merge','pdf.split','pdf.compress','pdf.toImages','pdf.fromImages','pdf.ocr','document.convert','document.extract'],
  files:['file.rename','file.search','file.grep','file.duplicates','file.zip','file.unzip','file.hash','file.large'],
  text:['dev.json','document.diff','document.count','document.markdown','dev.convert','document.encoding','dev.regex','dev.timestamp'],
  data:['science.calculator','science.unit','science.plot','science.latex','science.preview','science.convert','science.clean','science.chart'],
  system:['system.monitor','system.clipboard','system.info','system.disks']
}
const rank=new Map(Object.values(leads).flatMap(ids=>ids.map((id,i)=>[id,i] as const)))
const order=(a:{id:string},b:{id:string})=>(rank.get(a.id)??99)-(rank.get(b.id)??99)
export function catalogGroups<T extends Item>(tools:T[]){
  return groupIds.map(id=>({id,name:groups[id],tools:groupTools(tools,id)})).filter(g=>g.tools.length)
}
export function groupTools<T extends Item>(tools:T[],id:Group){
  return tools.filter(t=>groupOf(t)===id).sort(order)
}
export function byIds<T extends Item>(ids:string[],tools:T[]):T[]{
  const byId=new Map(tools.map(t=>[t.id,t]))
  return Array.from(new Set(ids)).flatMap(id=>{const t=byId.get(id);return t?[t]:[]})
}

const picks=['pdf.merge','image.compress','video.convert','dev.json','image.qrcode','file.rename','document.diff','video.audio']
export function frequent<T extends Item>(tools:T[],prefs:{favorites:string[];recent:string[]}){
  return byIds([...prefs.favorites,...prefs.recent,...picks],tools).slice(0,8)
}

// A file match should be immediately useful. A single PDF can still be opened
// for merging, but actions that can run on this selection take priority.
type Candidate=Pick<Tool,'id'|'input'|'minFiles'|'maxFiles'|'extensions'>&{name?:string}
export function missingFiles(tool:Pick<Tool,'minFiles'>,count:number){
  return Math.max(0,(tool.minFiles??1)-count)
}
export function acceptsFiles(tool:Candidate,items:{folder:boolean;extension:string}[]) {
  if(!items.length||!['folder','files','paths'].includes(tool.input))return false
  if(items.length>(tool.maxFiles??(tool.input==='folder'?1:5000)))return false
  return items.every(it=>it.folder?['folder','paths'].includes(tool.input):tool.input!=='folder'&&(!tool.extensions?.length||tool.extensions.includes(it.extension)))
}
export function rankFiles<T extends Candidate>(tools:T[],count:number,extension='',favorites:string[]=[],editors:string[]=[],query=''):T[]{
  const sheet=['csv','tsv','json','xlsx'].includes(extension)
  const normalize=(value:string)=>value.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
  const term=normalize(query)
  function priority(t:T){
    // An explicit tool wins. Otherwise "合并" on PDFs should open the PDF
    // operation, not the generic byte joiner, even during a search.
    if(term&&(normalize(t.id)===term||t.name&&normalize(t.name)===term))return -100
    const editor=editors.indexOf(t.id)
    if(term){
      const generic=editor<0&&t.input!=='folder'&&!t.extensions?.length
      return (generic?2:0)+(missingFiles(t,count)>0?1:0)
    }
    if(editor!==-1)return (extension==='csv'||extension==='tsv'?6:-2)+editor-(favorites.includes(t.id)?4:0)
    const specific=t.input==='folder'||!!t.extensions?.length
    const needsMore=missingFiles(t,count)>0
    const exact=(sheet&&t.id.startsWith('science.'))||t.extensions?.length===1
    return (specific?0:16)+(needsMore?8:0)+(favorites.includes(t.id)?0:4)+(exact?0:2)
  }
  return tools.slice().sort((a,b)=>priority(a)-priority(b)||(term?0:order(a,b)))
}
