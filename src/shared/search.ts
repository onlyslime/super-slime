import Fuse from 'fuse.js'
import {editorsForExtension} from './text-drop.js'
import type {Options,Tool} from './plugin.js'

type Entry=Pick<Tool,'id'|'name'|'keywords'|'description'|'extensions'|'produces'|'fields'>
const normalize=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/\s+/g,'')

// Match a category even when the tool name leaves it out, e.g. 智能抠图.
const subjects=new Map(Object.entries({
  image:'图片',video:'视频',audio:'音频',file:'文件',document:'文档'
}))
const actions=new Map(Object.entries({
  变小:'压缩',减小:'压缩',减小体积:'压缩',缩小:'缩放',放大:'缩放',改大小:'缩放',
  加水印:'水印',添加水印:'水印',比对:'对比'
}))
// People often type the action first ("压缩图片") or omit the spaces in
// "文本 比较". An explicit format conversion takes precedence below.
function actionWords(q:string){
  if(q.length>32)return []
  const noun=q.match(/二维码|图片|照片|图像|视频|音频|文件夹|文件|文本|文字|表格|文档|字幕|pdf|json|sql|zip/)?.[0]
  if(!noun)return []
  const subject=noun==='照片'||noun==='图像'?'图片':noun==='文字'?'文本':noun
  const action=q.replace(noun,'')
  if(action.length<2)return []
  if(subject==='图片'&&action==='提取文字')return [subject,'文字识别']
  if(subject==='视频'&&action==='转文字')return [subject,'转写']
  return [subject,actions.get(action)??action]
}

const formats=new Map(Object.entries({
  jpeg:'jpg',tif:'tiff',word:'docx',excel:'xlsx',markdown:'md',htm:'html',yml:'yaml',ndjson:'jsonl',
  文字:'txt',文本:'txt',字幕:'srt',照片:'图片',图像:'图片',image:'图片',video:'视频',audio:'音频'
}))
const format=(value:string)=>formats.get(value)??value
const converters=[
  'image.convert','image.svg','video.convert','video.audio','video.gif','video.transcribe',
  'audio.convert','audio.transcribe','pdf.toImages','pdf.fromImages','pdf.text','pdf.ocr',
  'document.convert','document.extract','document.pandoc','dev.convert','science.convert'
]
const families=new Map([
  ['图片',['png','jpg','webp','tiff','avif']],['视频',['mp4','mov','webm','mkv']],['音频',['wav','mp3','m4a','flac','ogg']]
])
function supports(extensions:string[]|undefined,type:string){
  const family=families.get(type)
  return extensions?.some(ext=>family?family.includes(format(ext)):format(ext)===type)
}
function conversion(q:string){
  if(q.length>48)return
  const pair=/^\.?([a-z0-9]+|图片|照片|图像|视频|音频|文字|文本)(?:转(?:换为|换成|换|为|成)?|to|->|→)\.?([a-z0-9]+|图片|照片|图像|视频|音频|文字|文本|字幕)$/.exec(q)
  if(pair)return {from:format(pair[1]),to:format(pair[2])}
  const target=/^(?:转(?:换?[为成])?|→)\.?([a-z0-9]+)$/.exec(q)
  if(target)return {from:'',to:format(target[1])}
}

// Only actual converters count. A resize or watermark tool can also produce
// PNG but would change the picture in ways the user never requested.
function conversionFields(tool:Entry,pair:NonNullable<ReturnType<typeof conversion>>):Options|undefined {
  if(!converters.includes(tool.id))return
  const {from,to}=pair
  const values=(key:string)=>tool.fields?.find(f=>f.key===key&&f.type==='select')?.choices
  if(tool.id==='dev.convert'){
    if(!values('to')?.some(c=>c.value===to))return
    if(!from)return {to}
    if(values('from')?.some(c=>c.value===from))return {from,to}
    return
  }
  if((from&&!supports(tool.extensions,from))||!supports(tool.produces,to))return
  if(tool.id==='pdf.ocr'&&to==='pdf')return
  for(const key of ['target','format']){
    if(values(key)?.some(c=>c.value===to))return {[key]:to}
  }
  return {}
}

/** Prefill only a declared format choice, never a saved preference or a job. */
export function searchOptions(tool:Entry,query:string,source:Options={}):Options {
  const pair=conversion(normalize(query))
  if(!pair||(pair.from&&source.from&&source.from!==pair.from))return source
  return {...source,...conversionFields(tool,pair)}
}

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
    const subject=subjects.get(tool.id.split('.')[0])
    return {tool,title,terms,subject,initials:normalize(initials),description:normalize(tool.description)}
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
    const pair=conversion(q)
    if(pair){
      const matching=tools.filter(t=>conversionFields(t,pair))
      if(matching.length)return matching.sort((a,b)=>converters.indexOf(a.id)-converters.indexOf(b.id))
    }
    const action=actionWords(q)
    // "Smaller" can mean fewer bytes or fewer pixels. Keep both choices.
    const smaller=action[0]==='图片'&&/变小|减小|缩小/.test(q)&&!q.includes('体积')
    const parts=[query.trim().split(/\s+/).map(normalize),action].filter(words=>words.length>1&&words.length<=8)
    const reverse=action.join('')
    const hits:{tool:T;rank:number}[]=[]
    const related:T[]=[]
    for(const {tool,title,terms,subject,initials,description} of rows){
      // Initials are shortcuts. A substring inside another shortcut makes
      // unrelated tools appear, e.g. tpys in qctpysj.
      let rank=title===q?0:initials===q||terms.includes(reverse)?1:initials.startsWith(q)?5:Infinity
      for(const value of terms) {
        if(rank===0)break
        // A visible action such as "压缩" should beat an incidental keyword
        // (e.g. JSON 格式化 also supports minification).
        const weight=value===title?(value.startsWith(q)?2:value.includes(q)?3:Infinity):
          value===q?4:value.startsWith(q)?5:value.includes(q)?6:Infinity
        rank=Math.min(rank,weight)
      }
      if(!Number.isFinite(rank)&&parts.some(words=>words.every(w=>title.includes(w))))rank=7
      if(!Number.isFinite(rank)&&parts.some(words=>words.every(w=>subject===w||terms.some(t=>t.includes(w)))))rank=8
      if(smaller&&(tool.id==='image.compress'||tool.id==='image.resize'))rank=Math.min(rank,9)
      if(Number.isFinite(rank))hits.push({tool,rank})
      else if(description.includes(q))related.push(tool)
    }
    if(hits.length)return hits.sort((a,b)=>a.rank-b.rank).map(h=>h.tool)
    if(related.length||pair||q.length<3||q.length>72)return related
    fuzzy??=new Fuse(rows,{keys:['terms'],ignoreLocation:true,threshold:.28,minMatchCharLength:2})
    return fuzzy.search(q,{limit:16}).map(r=>r.item.tool)
  }
}
