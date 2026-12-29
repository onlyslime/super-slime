import { checkPartSizes, joinedSummary, joinOrder, partName } from '../../shared/file-parts.js'
import { mkdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Context, Plugin } from '../../shared/plugin.js'
import { MiB, filename, integer, newName, readChunks, safeComponent, save, size, source, table } from './common.js'
import type { Row } from './common.js'

function dateParts(date:Date) {
  return [String(date.getFullYear()), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')]
}
const rename:Plugin = {
  id:'file.rename', name:'批量重命名', category:'file', input:'files', output:'files', icon:'FilePenLine',
  description:'按模板编号、替换文字或添加日期，将改名后的副本另存。',
  keywords:['rename','批量改名','编号','替换','序号'],
  fields:[
    { key:'pattern',type:'text',label:'命名模板',default:'{n}_{name}',required:true,
      hint:'{name} 原名，{n} 序号，{date} 修改日期。自动保留原扩展名。' },
    { key:'start',type:'number',label:'起始序号',min:0,max:999999999,step:1,default:1 },
    { key:'digits',type:'number',label:'序号位数',min:1,max:10,step:1,default:3 },
    { key:'find',type:'text',label:'原名中的文字（可选）',placeholder:'按字面精确匹配，区分大小写' },
    { key:'replace',type:'text',label:'替换为',placeholder:'留空即移除匹配的文字' },
    { key:'preview',type:'checkbox',label:'仅预览，不生成副本',default:false }
  ],
  hint:'不会修改原文件。重名自动追加编号。',
  async run(ctx) {
    const pattern = String(ctx.options.pattern)
    const find = String(ctx.options.find ?? ''), replace = String(ctx.options.replace ?? '')
    if (pattern.length>160 || find.length>255 || replace.length>255) throw new Error('模板或替换文字过长')
    if (/\{(?!name\}|n\}|date\})/.test(pattern)) throw new Error('命名模板仅支持 {name}、{n} 和 {date}')
    const start = integer(ctx.options.start,'起始序号'), digits = integer(ctx.options.digits,'序号位数')
    const plan:{ src:string; dest:string; bytes:number }[] = [], rows:Row[] = []
    for (const src of ctx.files) {
      ctx.signal.throwIfAborted()
      const info = await source(src)
      const name = find ? filename(src).split(find).join(replace) : filename(src)
      const n = String(start + plan.length).padStart(digits,'0')
      const date = dateParts(info.mtime).join('-')
      const stem = pattern.replace(/\{(name|n|date)\}/g,(_,key)=>key==='name' ? name : key==='n' ? n : date)
      if (!stem.trim()) throw new Error('改名后名称为空，请修改模板或替换文字')
      const result = safeComponent(stem + extname(src))
      if (result.length > 156) throw new Error('改名后文件名超过 156 个字符，请缩短模板')
      const dest = ctx.output(result)
      rows.push([basename(src),basename(dest),size(info.size)])
      plan.push({src,dest,bytes:info.size})
    }
    if (ctx.options.preview) return table(['原名','新名称','大小'],rows,'预览 ' + plan.length + ' 项 · 未写入文件')
    const files:string[] = []
    for (const item of plan) {
      ctx.progress(files.length/plan.length,'正在另存 ' + basename(item.dest))
      files.push(await save(ctx,item.dest,readChunks(ctx,item.src)))
    }
    return { files,summary:'已创建 ' + files.length + ' 个副本' }
  }
}

const types:Record<string,string[]> = {
  图片:'jpg jpeg png gif tif tiff svg webp avif heic bmp ico dng raw psd'.split(' '),
  文档:'pdf txt md rst doc docx odt xls xlsx ods csv tsv ppt pptx rtf epub mobi tex'.split(' '),
  视频:'mp4 avi mkv mov flv m4v webm mpg mpeg ts wmv'.split(' '),
  音频:'wav mp3 ogg flac aac opus m4a wma aiff'.split(' '),
  压缩包:'zip 7z rar gz tgz tar bz2 xz zst'.split(' '),
  代码与数据:'js jsx tsx json py html css xml yaml yml c cpp cs go sh rs java sql'.split(' ')
}
function folderFor(file:string, mode:string, modified:Date) {
  const ext = extname(file).slice(1).toLowerCase()
  if (mode === 'extension') return ext ? safeComponent('格式_' + ext) : '无扩展名'
  if (mode === 'month') return dateParts(modified).slice(0,2).join('-')
  return Object.entries(types).find(([,list])=>list.includes(ext))?.[0] ?? '其他'
}

const classify:Plugin = {
  id:'file.classify', producesDirectories:true, name:'文件分类整理', category:'file', input:'files', output:'files', icon:'FolderKanban',
  description:'按文件类型、扩展名或修改月份，将副本整理到新目录中。',
  keywords:['organize','sort','归档','归类'],
  fields:[
    {key:'mode',label:'分类依据',type:'select',default:'type',choices:[
      {value:'type',label:'常用类型'}, {value:'extension',label:'文件扩展名'}, {value:'month',label:'修改月份'}
    ]},
    {key:'preview',type:'checkbox',label:'仅预览，不生成副本',default:false}
  ],
  hint:'常用类型按扩展名识别。不会移动或删除原文件。',
  async run(ctx) {
    const plan:{src:string; folder:string; name:string}[] = [], rows:Row[] = []
    const groups = new Map<string,Set<string>>()
    for (const src of ctx.files) {
      ctx.signal.throwIfAborted()
      const info = await source(src)
      const folder = folderFor(src,String(ctx.options.mode),info.mtime)
      const used = groups.get(folder) ?? new Set<string>()
      const name = newName(basename(src),used)
      groups.set(folder,used)
      plan.push({src,folder,name}); rows.push([basename(src),folder,name])
    }
    if (ctx.options.preview) return table(['原文件','分类','保存名称'],rows,'预览 ' + groups.size + ' 个分类 · 未写入文件')
    const out = ctx.output('分类整理')
    await mkdir(out)
    for (const name of groups.keys()) { ctx.signal.throwIfAborted(); await mkdir(join(out,name)) }
    let i = 0
    for (const p of plan) {
      ctx.progress(i++/plan.length,'正在归类 ' + p.name)
      await save(ctx,join(out,p.folder,p.name),readChunks(ctx,p.src))
    }
    return {files:[out],summary:'已将 ' + plan.length + ' 个文件另存到 ' + groups.size + ' 个分类'}
  }
}

const split:Plugin = {
  id:'file.split', name:'文件分割', category:'file', input:'files', output:'files', icon:'Scissors',
  description:'按指定体积分成编号分片，支持在「文件合并」中按序还原。',
  keywords:['split','分卷','分片','切割'],
  fields:[{ key:'partMiB',type:'number',label:'每片大小（MiB）',min:1,max:16384,step:1,default:10 }],
  hint:'最多生成 2,000 个分片，名称含分片序号和总数。空文件无需拆分。',
  async run(ctx) {
    const width = integer(ctx.options.partMiB,'每片大小')*MiB
    const plan:{file:string; count:number; bytes:number; prefix:string}[] = []
    let total = 0
    const used = new Set<string>()
    for (const file of ctx.files) {
      ctx.signal.throwIfAborted()
      const info = await source(file)
      if (!info.size) throw new Error('空文件无法分割，请选择有内容的文件')
      const count = Math.ceil(info.size/width)
      total += count
      if (total>2000) throw new Error('分片过多，请增大每片大小或分批处理')
      const prefix = newName(basename(file),used)
      if (prefix.length>136) throw new Error('文件名过长，请先用重命名工具创建较短名称的副本')
      plan.push({file,count,bytes:info.size,prefix})
    }
    const files:string[] = []
    for (const { file,count,bytes,prefix } of plan) {
      const dests:string[] = []
      for (let n=0; n<count; n++) {
        const name = partName(prefix,n+1,count)
        const out = ctx.output(name)
        if (basename(out) !== name) throw new Error('已有同名分片，请改用新的输出目录')
        dests.push(out)
      }
      for (let n=0;n<count;n++) {
        ctx.progress(files.length/total,'正在写入第 ' + (n+1) + ' / ' + count + ' 片')
        files.push(await save(ctx,dests[n],readChunks(ctx,file,n*width,Math.min((n+1)*width,bytes)-1)))
      }
      if ((await source(file)).size !== bytes) throw new Error('处理期间文件大小发生变化，请重新分割')
    }
    return {files,summary:'已生成 ' + files.length + ' 个分片'}
  }
}

const merge:Plugin = {
  id:'file.merge', name:'文件合并', category:'file', input:'files', output:'files', icon:'Combine',
  description:'还原 super-slime 分片，或依选择顺序拼接任意文件的原始字节。',
  fields:[
    { key:'mode',label:'合并方式',type:'select',default:'auto',choices:[
      {value:'auto',label:'自动识别分片'}, {value:'raw',label:'按输入顺序拼接字节'}
    ] },
    { key:'name',type:'text',label:'输出文件名（可选）',placeholder:'还原时沿用原名，其他情况使用 合并文件.bin' }
  ],
  keywords:['merge','join','还原','合并分片','二进制拼接'],
  hint:'只按字节拼接。PDF、音频和视频等独立文件请用对应格式的合并工具。',
  async run(ctx) {
    const {items:parts,source:original,format}=joinOrder(ctx.files,f=>basename(f),ctx.options.mode!=='raw')
    const name = safeComponent(String(ctx.options.name || (format==='raw'?'合并文件.bin':original)))
    if (name.length>156) throw new Error('输出文件名过长')
    let total = 0, read = 0, last = 0
    const sizes:number[]=[]
    for (const file of parts) {
      ctx.signal.throwIfAborted()
      const bytes=(await source(file)).size
      sizes.push(bytes)
      total+=bytes
    }
    if(format==='counted')checkPartSizes(sizes)
    async function* content() {
      for (const [n,file] of parts.entries()) {
        const start=read
        for await (const chunk of readChunks(ctx,file)) {
          read += chunk.length
          if (Date.now()-last>120) {
            ctx.progress(read/Math.max(1,total),'正在拼接 ' + size(read) + ' / ' + size(total))
            last = Date.now()
          }
          yield chunk
        }
        if(read-start!==sizes[n])throw new Error('处理期间文件大小发生变化，请重新选择')
      }
      if (total !== read) throw new Error('处理期间文件大小发生变化，请重新选择')
    }
    const result = await save(ctx,ctx.output(name),content())
    return { files:[result],summary:joinedSummary(format,parts.length)+' · '+size(total) }
  }
}
export default [rename,classify,split,merge]
