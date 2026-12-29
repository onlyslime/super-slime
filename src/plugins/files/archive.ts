import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { lstat, mkdir } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import type { Readable } from 'node:stream'
import { crc32 } from 'node:zlib'
import yauzl from 'yauzl'
import yazl from 'yazl'
import type { Context, Plugin } from '../../shared/plugin.js'
import { filename, integer, MiB, newName, safeComponent, save, scan, size, source, within } from './common.js'

const maxCount = 20000
const maxPath = 1024
interface Item {
  path:string
  name:string
  folder:boolean
  bytes:number
}

async function collect(ctx:Context) {
  const plan:Item[] = []
  const used = new Set<string>()
  function add(item:Item) {
    if (plan.length >= maxCount) throw new Error('ZIP 最多包含 20,000 项，请拆分后再压缩')
    if (item.name.length > maxPath || item.name.split('/').length > 64) {
      throw new Error('归档目录过深或路径过长，请选择更具体的子文件夹')
    }
    plan.push(item)
  }
  for (const file of ctx.files) {
    ctx.signal.throwIfAborted()
    const info = await lstat(file)
    if (info.isSymbolicLink()) throw new Error('请选择实际的文件或目录，不能直接归档链接')
    const prefix = newName(basename(file) || '根目录', used)
    if (info.isDirectory()) {
      const r = await scan(ctx,file,maxCount)
      if (r.partial || r.skipped) throw new Error('目录包含无法读取的项目、链接或条目过多，请缩小归档范围')
      add({ path:file,name:prefix,folder:true,bytes:0 })
      for (const e of r.items) {
        const rel = e.relative.split(sep).map(safeComponent).join('/')
        add({...e,name:prefix + '/' + rel})
      }
    } else if (info.isFile()) add({path:file,name:prefix,folder:false,bytes:info.size})
    else throw new Error('不支持的归档对象')
  }
  return plan
}

const zip:Plugin = {
  id:'file.zip',name:'ZIP 压缩',category:'file',icon:'Archive',input:'paths',output:'files',
  produces:['zip'],description:'将文件或目录打包为 ZIP，保留子目录与中文文件名。',
  keywords:['压缩包','文件压缩','打包','archive'],
  fields:[
    {key:'name',type:'text',label:'压缩包名称（可选）',placeholder:'默认使用所选项目名称'},
    {key:'level',type:'select',label:'压缩强度',default:'6',choices:[
      {value:'0',label:'仅打包'}, {value:'1',label:'快速'}, {value:'6',label:'均衡'}, {value:'9',label:'较小体积'}
    ]}
  ],
  hint:'上限 20,000 项。归档会包含隐藏文件，遇到目录链接或无权限项时中止并提示。',
  async run(ctx) {
    const plan = await collect(ctx)
    const name = safeComponent(String(ctx.options.name || (ctx.files.length===1?
      (plan[0].folder ? plan[0].name : filename(ctx.files[0])) : '文件归档')).replace(/\.zip$/i,'') + '.zip')
    if (name.length>156) throw new Error('请指定较短的压缩包名称')
    const output = ctx.output(name)
    const writer = new yazl.ZipFile()
    const outputStream = writer.outputStream as Readable
    const compressionLevel = Number(ctx.options.level)
    let active:Readable|undefined, done = 0, last = 0
    const total = plan.reduce((n,e)=>n+e.bytes,0)
    // Handle errors even before the file handle is opened by save().
    outputStream.on('error',()=>{})
    writer.on('error',e=>outputStream.destroy(e))
    const abort = ()=>{ active?.destroy(); outputStream.destroy(new Error('压缩已取消')) }
    ctx.signal.addEventListener('abort',abort,{once:true})
    try {
      for (const item of plan) {
        ctx.signal.throwIfAborted()
        if (item.folder) { writer.addEmptyDirectory(item.name); continue }
        writer.addReadStreamLazy(item.name,{size:item.bytes,compressionLevel},next=>{
          if (ctx.signal.aborted || outputStream.destroyed) { abort(); return }
          const stream = createReadStream(item.path,{signal:ctx.signal})
          active = stream
          stream.once('error',e=>outputStream.destroy(e))
          stream.on('data',chunk=>{
            done += chunk.length
            if (!ctx.signal.aborted && Date.now()-last > 150) {
              ctx.progress(.45+.5*done/Math.max(1,total),'正在压缩 ' + size(done) + ' / ' + size(total))
              last = Date.now()
            }
          })
          next(null,stream)
        })
      }
      writer.end()
      await save(ctx,output,outputStream)
    } finally {
      ctx.signal.removeEventListener('abort',abort)
      active?.destroy()
      outputStream.destroy()
    }
    return { files:[output],summary:'已打包 ' + plan.length + ' 项 · 原始大小 ' + size(total) }
  }
}

interface Extract {
  entry:yauzl.Entry
  segments:string[]
  folder:boolean
}
async function indexArchive(ctx:Context, reader:yauzl.ZipFile, remaining:{count:number;bytes:number}) {
  if (reader.entryCount > remaining.count) throw new Error('ZIP 合计超过 20,000 项，已停止解压')
  const plan:Extract[] = []
  const names = new Map<string,'file'|'dir'|'parent'>()
  let chars = 0
  for await (const e of reader.eachEntry()) {
    ctx.signal.throwIfAborted()
    const folder = e.fileName.endsWith('/')
    if (e.isEncrypted()) throw new Error('暂不支持加密 ZIP，请改用未加密的副本')
    if (![0,8].includes(e.compressionMethod)) throw new Error('仅支持存储或 Deflate 压缩的 ZIP')
    const mode = (e.externalFileAttributes >>> 16) & 0xf000
    if (mode && mode !== (folder ? 0x4000 : 0x8000)) throw new Error('ZIP 含有链接或特殊文件，已拒绝解压')
    if (folder && e.uncompressedSize) throw new Error('ZIP 文件夹条目的长度无效')
    chars += e.fileName.length
    if (e.fileName.length > maxPath || chars > 4*MiB) throw new Error('ZIP 内部路径过长')
    const segments = (folder ? e.fileName.slice(0,-1) : e.fileName).split('/').map(safeComponent)
    if (segments.length>64) throw new Error('ZIP 内部目录超过 64 层')
    let key = ''
    for (const [i,part] of segments.entries()) {
      key += '/' + part.toLowerCase()
      const type = names.get(key), leaf = i === segments.length-1
      if (type === 'file' || (leaf && type && (!folder || type==='dir'))) {
        throw new Error('ZIP 含重名或互相冲突的路径，已停止解压')
      }
      if (leaf) names.set(key,folder?'dir':'file')
      else if (!type) names.set(key,'parent')
      if (names.size>maxCount) throw new Error('ZIP 中隐含目录过多，已停止解压')
    }
    if (!Number.isSafeInteger(e.uncompressedSize) || e.uncompressedSize<0 || e.uncompressedSize>remaining.bytes) {
      throw new Error('ZIP 展开体积超过设置的上限，请检查压缩包或调整限额')
    }
    remaining.count--
    remaining.bytes -= e.uncompressedSize
    plan.push({entry:e,segments,folder})
  }
  return plan
}

async function ensureDirs(root:string, segments:string[], created:Set<string>) {
  let dir = root
  for (const segment of segments) {
    dir = join(dir,segment)
    const key = dir.toLowerCase()
    if (!created.has(key)) {
      await mkdir(dir)
      created.add(key)
    } else await source(dir,true)
  }
}

async function* extractContent(ctx:Context,reader:yauzl.ZipFile,entry:yauzl.Entry) {
  const stream = await reader.openReadStreamPromise(entry)
  let sum = 0, bytes = 0
  try {
    for await (const chunk of stream) {
      ctx.signal.throwIfAborted()
      bytes += chunk.length
      if (bytes > entry.uncompressedSize) throw new Error('文件展开大小超出声明值')
      sum = crc32(chunk,sum)
      yield chunk as Buffer
    }
    if (sum !== entry.crc32 || bytes !== entry.uncompressedSize) throw new Error('ZIP 数据校验失败，压缩包可能已损坏')
  } finally { stream.destroy() }
}

const unzip:Plugin = {
  id:'file.unzip',producesDirectories:true,name:'ZIP 解压',category:'file',input:'files',output:'files',extensions:['zip'],icon:'ArchiveRestore',
  description:'校验 ZIP 条目后，每个压缩包解压到独立的新文件夹。',
  keywords:['解包','文件解压','archive','extract','unzip'],
  fields:[{key:'maxMiB',label:'总展开体积上限（MiB）',type:'number',default:2048,min:1,max:16384,step:1}],
  hint:'最多 20,000 项。支持存储和 Deflate。拒绝加密文件、链接、越界路径和重名条目。',
  async run(ctx) {
    const files:string[] = []
    const remaining = {count:maxCount,bytes:integer(ctx.options.maxMiB,'总展开体积上限')*MiB}
    for (const file of ctx.files) {
      ctx.signal.throwIfAborted()
      await source(file)
      const reader = await yauzl.openPromise(file,{autoClose:false,validateEntrySizes:true}).catch(()=>{
        throw new Error('无法读取 ZIP 目录，请检查压缩包格式或完整性')
      })
      try {
        const plan = await indexArchive(ctx,reader,remaining).catch(e=>{
          if (e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)) throw e
          ctx.signal.throwIfAborted()
          throw new Error('ZIP 目录损坏或包含不安全的路径')
        })
        const root = ctx.output(filename(file) + '_解压')
        await mkdir(root)
        const dirs = new Set<string>()
        let last = 0
        for (const [i,item] of plan.entries()) {
          ctx.signal.throwIfAborted()
          const target = join(root,...item.segments)
          if (!within(root,target)) throw new Error('ZIP 目标路径超出输出目录')
          if (Date.now()-last>150) {
            ctx.progress((files.length + i/plan.length)/ctx.files.length,'正在展开 ' + (i+1) + ' / ' + plan.length)
            last = Date.now()
          }
          await ensureDirs(root,item.folder?item.segments:item.segments.slice(0,-1),dirs)
          if (!item.folder) await save(ctx,target,extractContent(ctx,reader,item.entry))
        }
        files.push(root)
      } finally {
        const closed = once(reader,'close')
        reader.close()
        await closed
      }
    }
    return {files,summary:'已解压 ' + files.length + ' 个压缩包 · ' + (maxCount-remaining.count) + ' 项'}
  }
}
export default [zip,unzip]
