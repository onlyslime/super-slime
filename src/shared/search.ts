import Fuse from 'fuse.js'
import {editorsForExtension} from './text-drop.js'
import type {Tool} from './plugin.js'

type Entry=Pick<Tool,'id'|'name'|'keywords'|'description'|'extensions'>
const normalize=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/\s+/g,'')

// Use the same small build-time pinyin table on both platforms. Match the
// visible name, aliases and spelling before spending work on approximate hits.
export function makeToolSearch<T extends Entry>(tools:T[],spellings:Record<string,string[]>){
  const rows=tools.map(tool=>{
    const title=normalize(tool.name)
    const [phonetic='',initials='']=spellings[tool.id]??[]
    const terms=Array.from(new Set([
      title,tool.id,tool.id.replaceAll('.',''),tool.id.split('.').at(-1)!,
      phonetic,...(tool.keywords??[])
    ].map(normalize).filter(Boolean)))
    return {tool,title,terms,initials:normalize(initials),description:normalize(tool.description)}
  })
  let fuzzy:Fuse<(typeof rows)[number]>|undefined
  return (query:string):T[]=>{
    const q=normalize(query)
    if(!q)return tools
    if(/^\.[a-z0-9]+$/.test(q)){
      const ext=q.slice(1)
      const editors=editorsForExtension(ext)
      return tools.filter(t=>editors.includes(t.id)||t.extensions?.includes(ext))
        .sort((a,b)=>Number(editors.includes(b.id))-Number(editors.includes(a.id)))
    }
    const words=query.trim().split(/\s+/).map(normalize)
    const hits:{tool:T;rank:number}[]=[]
    const related:T[]=[]
    for(const {tool,title,terms,initials,description} of rows){
      // Initials are shortcuts. A substring inside another shortcut makes
      // unrelated tools appear, e.g. tpys in qctpysj.
      let rank=title===q?0:initials===q?1:initials.startsWith(q)?3:Infinity
      for(const value of terms) {
        if(rank===0)break
        const weight=value===q?1:value.startsWith(q)?value===title?2:3:value.includes(q)?value===title?4:5:Infinity
        rank=Math.min(rank,weight)
      }
      if(!Number.isFinite(rank)&&words.length>1&&words.length<=8&&words.every(w=>terms.some(t=>t.includes(w))))rank=6
      if(Number.isFinite(rank))hits.push({tool,rank})
      else if(description.includes(q))related.push(tool)
    }
    if(hits.length)return hits.sort((a,b)=>a.rank-b.rank).map(h=>h.tool)
    if(related.length||q.length<3||q.length>72)return related
    fuzzy??=new Fuse(rows,{keys:['terms'],ignoreLocation:true,threshold:.28,minMatchCharLength:2})
    return fuzzy.search(q,{limit:16}).map(r=>r.item.tool)
  }
}
