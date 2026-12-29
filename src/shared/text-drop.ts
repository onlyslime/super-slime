import type {Options} from './plugin.js'

// A file can also be the source of a text editor. The catalog only reads
// metadata. The editor receives plain text after the user chooses a tool.
type TextSource={name:string;size:number;folder?:boolean}
export interface TextDraft {text:string;options:Options}
const formats:Record<string,string[]>={
  json:['dev.json','dev.convert'],jsonl:['dev.convert'],ndjson:['dev.convert'],
  yml:['dev.convert'],yaml:['dev.convert'],xml:['dev.convert'],
  csv:['dev.table','dev.convert'],tsv:['dev.table','dev.convert'],
  md:['document.markdown'],markdown:['document.markdown'],
  sql:['dev.sql'],tex:['science.latex'],bib:['science.bibtex'],
  txt:['document.count','dev.lines'],log:['dev.lines','document.count']
}
const comparable=new Set([...Object.keys(formats),'html','htm','css','js','jsx','ts','tsx','py','java','cs','cpp','c','h','diff','ini','toml','srt','vtt'])
const extension=(f:TextSource)=>/\.([^.]+)$/.exec(f.name)?.[1].toLowerCase()??''
export function editorsForExtension(ext:string){
  return Object.hasOwn(formats,ext)?formats[ext]:[]
}
export function editorTools(files:TextSource[],maxBytes?:number){
  if(!files.length||files.length>2||files.some(f=>f.folder||!f.size||f.size>2*1024**2))return []
  if(maxBytes&&files.reduce((n,f)=>n+f.size,0)>maxBytes)return []
  if(files.length===2)return files.every(f=>comparable.has(extension(f)))?['document.diff']:[]
  return editorsForExtension(extension(files[0]))
}

export async function readDraft<T extends TextSource>(id:string,files:T[],read:(f:T)=>Promise<string>):Promise<TextDraft>{
  if(!editorTools(files).includes(id))throw Error('请选择匹配的文本文件')
  const [text,other]=await Promise.all(files.map(async f=>{
    let value:string
    try{value=await read(f)}catch{throw Error('无法读取「'+f.name+'」，请检查文件权限和 UTF-8 编码')}
    if(value.includes('\0'))throw Error('「'+f.name+'」含有二进制内容，请选择 UTF-8 文本')
    return value.replace(/^\uFEFF/,'')
  }))
  if(text.length+(other?.length??0)>2_000_000)throw Error('请将文本总长度控制在 200 万字符以内')
  const ext=extension(files[0])
  const options:Options={}
  if(id==='document.diff')options.other=other
  if(id==='dev.convert'){
    const from=ext==='tsv'?'csv':ext==='yml'?'yaml':ext==='ndjson'?'jsonl':ext
    options.from=from
    options.to=from==='json'?'yaml':'json'
  }
  if(ext==='tsv'||ext==='csv')options.separator=ext==='tsv'?'\t':','
  return {text,options}
}
