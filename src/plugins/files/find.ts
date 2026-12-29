import { createHash } from 'node:crypto'
import { basename, relative, resolve, sep } from 'node:path'
import Fuse from 'fuse.js'
import type { Context, Field, Plugin } from '../../shared/plugin.js'
import { byName, caseField, depthField, integer, keyword, limitField, MiB, queryField, readChunks,
  scan, size, source, status, table, within } from './common.js'
import type { Entry, Row } from './common.js'

function engineField(name:string):Field {
  return { key:'engine', label:'搜索方式', type:'select', default:'auto', choices:[
    { value:'auto', label:'自动选择' }, { value:'local', label:'内置扫描' }, { value:'cli', label:name + ' 加速' }
  ], hint:'自动模式优先使用已配置的 ' + name + '，未找到时使用内置扫描。' }
}
function useEngine(ctx:Context, id:string) {
  if (ctx.options.engine === 'local') return false
  try { ctx.engine(id); return true }
  catch(e) {
    if (ctx.options.engine === 'cli') throw e
    ctx.log('未配置 ' + id + '，已启用内置扫描')
    return false
  }
}
function params(ctx:Context) {
  return {
    root:ctx.files[0], limit:integer(ctx.options.limit, '最多显示'),
    query:keyword(ctx), depth:integer(ctx.options.depth, '扫描层级'),
    matchCase:ctx.options.matchCase === true
  }
}
function textTest(query:string, matchCase:boolean) {
  const q = matchCase ? query : query.toLowerCase()
  return (s:string)=>(matchCase ? s : s.toLowerCase()).includes(q)
}

const search:Plugin = {
  id:'file.search', name:'快速文件搜索', category:'file', input:'folder', output:'table',
  icon:'FolderSearch', keywords:['fd','find','文件名','查找','路径'],
  description:'按文件名中的文字搜索子目录，显示相对路径与大小。',
  fields:[{ ...queryField, placeholder:'例如 报告 或 .xlsx' }, depthField, limitField, caseField, engineField('fd')],
  hint:'搜索包含隐藏项和忽略文件中的项目，跳过链接。不解析正则或通配符。',
  async run(ctx) {
    const { root, limit, query, depth, matchCase } = params(ctx)
    const columns = ['文件名','相对路径','大小']
    if (useEngine(ctx,'fd')) {
      await source(root,true)
      ctx.progress(.1,'正在使用 fd 搜索')
      const {stdout} = await ctx.exec('fd', [
        '--absolute-path','--fixed-strings','--hidden','--no-ignore','--color','never',
        '--type','file','--max-depth',String(depth),'--max-results',String(limit+1),
        matchCase ? '--case-sensitive' : '--ignore-case','--print0','--',query,root
      ],{ timeout:120000, maxBuffer:8*MiB })
      const paths = stdout.split('\0').filter(p=>p && within(root,p)).sort(byName)
      const rows:Row[] = []
      for (const f of paths.slice(0,limit)) {
        ctx.signal.throwIfAborted()
        const info = await source(f).catch(()=>undefined)
        if (info) rows.push([basename(f),relative(root,f),size(info.size)])
      }
      return table(columns,rows,'fd · ' + rows.length + ' 项' + (paths.length > limit ? ' · 已截断' : ''))
    }
    const r = await scan(ctx)
    const matches = textTest(query,matchCase)
    const hits = r.items.filter(e=>!e.folder && matches(e.name))
    const rows = hits.slice(0,limit).map(e=>[e.name,e.relative,size(e.bytes)])
    return table(columns,rows,'内置 · 匹配 ' + hits.length + ' 项 · ' + status(r) + (hits.length>limit ? ' · 已截断' : ''))
  }
}

const excerpt = (line:string, query:string, matchCase:boolean)=>{
  const index = matchCase ? line.indexOf(query) : line.toLowerCase().indexOf(query.toLowerCase())
  const start = Math.max(0,index - 72)
  const end = start + Math.max(280,query.length + 100)
  return (start ? '…' : '') + line.slice(start,end).replace(/[\r\n]+$/,'') + (end < line.length ? '…' : '')
}
function decode(bytes:Buffer) {
  if (bytes[0] === 255 && bytes[1] === 254) return bytes.subarray(2).toString('utf16le')
  if (bytes[0] === 254 && bytes[1] === 255) {
    if (bytes.length % 2) return
    return bytes.subarray(2).swap16().toString('utf16le')
  }
  if (bytes.includes(0)) return
  return new TextDecoder('utf-8',{ fatal:true }).decode(bytes)
}

const grep:Plugin = {
  id:'file.grep', name:'全文搜索', category:'file', input:'folder', output:'table',
  icon:'TextSearch', keywords:['rg','ripgrep','内容检索','文本查找','grep'],
  description:'在本地文本中查找关键词，查看匹配行号和上下文。',
  fields:[queryField, depthField, limitField,
    { key:'size', label:'单文件上限（MiB）', type:'number', min:1, max:16, step:1, default:4 },
    caseField,engineField('ripgrep')],
  hint:'仅搜索文字，包含隐藏项。内置扫描支持 UTF-8 和含 BOM 的 UTF-16。二进制与超大文件会跳过。',
  async run(ctx) {
    const { root, limit, query, depth, matchCase } = params(ctx)
    const max = integer(ctx.options.size,'单文件上限')
    const columns = ['相对路径','行号','匹配内容']
    const rows:Row[] = []
    if (useEngine(ctx,'rg')) {
      await source(root,true)
      ctx.progress(.1,'正在使用 ripgrep 搜索')
      const complete = new Error('达到搜索条数上限')
      let truncated = false, warnings = false
      try {
        await ctx.exec('rg',[
          '--no-config','--json','--fixed-strings','--hidden','--no-ignore','--no-follow',
          '--max-depth',String(depth),'--max-count',String(limit+1),'--max-filesize',max+'M',
          matchCase ? '--case-sensitive' : '--ignore-case','--',query,root
        ], { timeout:120000, maxBuffer:24*MiB, onLine(line){
          if (!line.startsWith('{') || truncated) return
          const message = JSON.parse(line)
          if (message.type !== 'match') return
          const { path, lines, line_number } = message.data
          if (!path.text || !within(root,path.text)) return
          if (rows.length >= limit) { truncated=true; throw complete }
          const content = lines.text ?? Buffer.from(lines.bytes,'base64').toString('utf8')
          rows.push([relative(root,path.text),line_number,excerpt(content,query,matchCase)])
        } })
      } catch(e) {
        ctx.signal.throwIfAborted()
        const code = (e as {code?:number}).code
        if (code === 2 && rows.length) warnings = true
        else if (e !== complete && code !== 1) throw e
      }
      return table(columns,rows,'ripgrep · ' + rows.length + ' 行' + (truncated?' · 已截断':'') +
        (warnings?' · 部分文件无法读取':''))
    }
    const r = await scan(ctx)
    const matches = textTest(query,matchCase)
    let ignored = 0, processed = 0, clipped = false, scannedBytes = 0, last = 0
    for (const e of r.items) {
      if (e.folder) continue
      ctx.signal.throwIfAborted()
      processed++
      if (Date.now() - last > 160) {
        ctx.progress(.45 + .52 * processed / r.count, '正在检索 ' + processed + ' / ' + r.count)
        last = Date.now()
      }
      if (!e.bytes || e.bytes > max*MiB) { ignored++; continue }
      if (scannedBytes + e.bytes > 1024*MiB) { clipped = true; break }
      scannedBytes += e.bytes
      let text:string|undefined
      try {
        const chunks:Buffer[] = []
        for await (const chunk of readChunks(ctx,e.path,0,e.bytes-1)) chunks.push(chunk)
        text = decode(Buffer.concat(chunks))
      } catch { ctx.signal.throwIfAborted() }
      if (text === undefined) { ignored++; continue }
      let line = 0, at = 0
      while (at < text.length) {
        const index = text.indexOf('\n',at)
        const s = text.slice(at,index < 0 ? text.length : index)
        line++
        if (matches(s)) {
          if (rows.length >= limit) { clipped = true; break }
          rows.push([e.relative,line,excerpt(s,query,matchCase)])
        }
        if (index < 0) break
        at = index + 1
      }
      if (clipped) break
    }
    return table(columns,rows,'内置 · ' + rows.length + ' 行 · ' + status(r) +
      (ignored ? ' · 未检索 ' + ignored + ' 个空、超限或非文本文件' : '') +
      (clipped ? ' · 达到条数或 1 GiB 读取上限' : ''))
  }
}

// Compare word edits with jsdiff, keeping work bounded for unrelated documents.
// Whitespace and letter case are ignored. The score is the common token count
// divided by the mean of the two token counts, not a semantic similarity score.
async function textSimilarity(ctx:Context) {
  const { diffWords } = await import('diff')
  const intlSegmenter = new Intl.Segmenter('zh-CN',{granularity:'word'})
  const reference = String(ctx.options.reference)
  const bound = 64*1024, info = await source(reference)
  async function read(path:string) {
    const buffers:Buffer[] = []
    for await (const b of readChunks(ctx,path,0,bound)) buffers.push(b)
    const bytes = Buffer.concat(buffers)
    return bytes.length<=bound ? decode(bytes)?.trim() : undefined
  }
  const base = info.size<=bound ? await read(reference).catch(()=>undefined) : undefined
  ctx.signal.throwIfAborted()
  if (!base) throw new Error('请选择非空的 UTF-8 或带 BOM 的 UTF-16 文本，大小不超过 64 KiB')
  const r = await scan(ctx)
  const candidates = r.items.filter(e=>!e.folder && e.bytes>0 && e.bytes<=bound &&
    resolve(e.path).toLowerCase()!==resolve(reference).toLowerCase())
  const hits:{ file:Entry; score:number }[] = []
  let ignored = 0, last = 0
  const count = Math.min(candidates.length,300)
  for (let i=0; i<count; i++) {
    const file = candidates[i]
    ctx.signal.throwIfAborted()
    if (Date.now()-last>140) {
      ctx.progress(.45 + .53*i/count,'正在比较文本 ' + (i+1) + ' / ' + count)
      last = Date.now()
    }
    const value = await read(file.path).catch(()=>undefined)
    if (!value) { ignored++; continue }
    const changes = diffWords(base,value,{intlSegmenter,ignoreCase:true,timeout:100,maxEditLength:1024})
    if (!changes) { ignored++; continue }
    let common = 0, changed = 0
    for (const c of changes) {
      if (c.added || c.removed) changed += c.count
      else common += c.count
    }
    const score = 2*common/Math.max(1,2*common + changed)
    if (score >= 1-Number(ctx.options.threshold)) hits.push({file,score})
  }
  hits.sort((a,b)=>b.score-a.score || byName(a.file.name,b.file.name))
  const limit = integer(ctx.options.limit,'最多显示')
  return table(['文件名','匹配度','相对路径','大小'],
    hits.slice(0,limit).map(({file,score})=>[file.name,(score*100).toFixed(1)+'%',file.relative,size(file.bytes)]),
    '匹配 ' + hits.length + ' 项 · 已比较 ' + (count-ignored) + ' 个文本' +
      (ignored ? ' · 跳过 ' + ignored + ' 个不可读、非文本或差异过大项' : '') +
      (candidates.length>count || r.partial || hits.length>limit ? ' · 已截断' : ''))
}

const similar:Plugin = {
  id:'file.similar', name:'相似文件查找', category:'file', input:'folder', output:'table',
  icon:'Files', description:'模糊搜索文件名，或选择一份短文本，按词语重合度查找相近版本。',
  keywords:['fuzzy','fuse','近似','版本','相似文件名','文本相似度','diff'],
  fields:[
    { key:'mode',label:'比较方式',type:'select',default:'name',choices:[
      {value:'name',label:'文件名相似'}, {value:'text',label:'纯文本内容相似'}
    ]},
    { ...queryField,label:'参考文件名',placeholder:'例如 项目计划书.docx',showIf:{key:'mode',value:'name'} },
    { key:'reference',type:'file',label:'参考文本',required:true,showIf:{key:'mode',value:'text'},
      hint:'仅比较 64 KiB 以内的纯文本，最多检查 300 个候选。忽略空白与大小写，过大差异会跳过。' },
    { key:'threshold',label:'匹配范围',type:'select',default:'0.35',choices:[
      {label:'严格',value:'0.2'}, {label:'适中',value:'0.35'}, {label:'宽松',value:'0.55'}
    ] },depthField,limitField
  ],
  hint:'匹配度供筛选相近版本使用。若需确认内容完全一致，请使用「重复文件查找」。',
  async run(ctx) {
    if (ctx.options.mode === 'text') return textSimilarity(ctx)
    const { query,limit } = params(ctx)
    const r = await scan(ctx,ctx.files[0],30000)
    ctx.progress(.55,'正在匹配文件名')
    const fuse = new Fuse(r.items.filter(e=>!e.folder), {
      keys:['name'],includeScore:true,ignoreLocation:true,threshold:Number(ctx.options.threshold)
    })
    const result = fuse.search(query,{limit})
    return table(['文件名','匹配度','相对路径','大小'],
      result.map(({item,score})=>[item.name,Math.round(100*(1-(score??0)))+'%',item.relative,size(item.bytes)]),
      '按名称匹配 · 显示 ' + result.length + ' 项 · ' + status(r))
  }
}

const big:Plugin = {
  id:'file.large', name:'大文件分析', category:'file', input:'folder', output:'table', icon:'FileChartColumn',
  description:'按大小列出指定文件夹内的文件，定位占用空间的项目。',
  keywords:['big','large','大小排序','空间'],
  fields:[{key:'minMiB',label:'最小体积（MiB）',type:'number',min:0,max:1048576,default:0},depthField,limitField],
  async run(ctx) {
    const r = await scan(ctx)
    const matches = r.items.filter(e=>!e.folder && e.bytes >= Number(ctx.options.minMiB)*MiB)
      .sort((a,b)=>b.bytes-a.bytes || byName(a.name,b.name))
    const limit = integer(ctx.options.limit,'最多显示')
    return table(['文件名','大小','字节数','相对路径'],matches.slice(0,limit).map(e=>[e.name,size(e.bytes),e.bytes,e.relative]),
      '匹配 ' + matches.length + ' 项 · 合计 ' + size(matches.reduce((n,e)=>n + e.bytes,0)) + ' · ' + status(r))
  }
}

const space:Plugin = {
  id:'file.space', name:'文件夹空间分析', category:'file', input:'folder', output:'table',icon:'ChartPie',
  description:'统计一级子目录与根目录散放文件的大小、数量和占比。',
  keywords:['disk','size','空间分布','磁盘占用'],fields:[depthField,limitField],
  hint:'按逻辑字节数统计。硬链接按路径分别计数，结果可能与实际占用的磁盘块不同。',
  async run(ctx) {
    const r = await scan(ctx)
    const groups = new Map<string,{count:number; bytes:number}>()
    for (const e of r.items) {
      const key = e.folder || e.relative.includes(sep) ? e.relative.split(sep,1)[0] : ''
      const g = groups.get(key) ?? {count:0, bytes:0}
      if (!e.folder) { g.count++; g.bytes += e.bytes }
      groups.set(key,g)
    }
    const entries = Array.from(groups).sort((a,b)=>b[1].bytes-a[1].bytes)
    const rows = entries.slice(0,integer(ctx.options.limit,'最多显示')).map(([name,g])=>[
      name ? name + sep : '本层散放文件', g.count,size(g.bytes),g.bytes,(r.bytes ? 100*g.bytes/r.bytes : 0).toFixed(2)+'%'
    ])
    return table(['目录','文件数','大小','字节数','占比'],rows,
      '合计 ' + size(r.bytes) + ' · ' + status(r) + (entries.length>rows.length?' · 仅显示排名靠前的目录':''))
  }
}

const tree:Plugin = {
  id:'file.tree', name:'目录树生成', category:'file',input:'folder',output:'text',icon:'FolderTree',
  description:'生成可复制的文字目录树，可选仅显示文件夹或标注文件大小。',
  keywords:['tree','目录结构','目录清单','树形'],
  fields:[{...depthField,default:4},{key:'folders',type:'checkbox',label:'仅显示文件夹',default:false},
    {key:'sizes',type:'checkbox',label:'附加文件大小',default:false,showIf:{key:'folders',value:false}}],
  async run(ctx) {
    const r = await scan(ctx,ctx.files[0],10000)
    const map = new Map<string,Entry[]>()
    for (const e of r.items) {
      if (ctx.options.folders && !e.folder) continue
      const parent = e.relative.slice(0,Math.max(0,e.relative.lastIndexOf(sep)))
      const children = map.get(parent) ?? []
      children.push(e); map.set(parent,children)
    }
    const lines = [basename(ctx.files[0]) || ctx.files[0]]
    function append(folder:string,prefix:string) {
      const children = map.get(folder) ?? []
      children.forEach((e,i)=>{
        const end = i === children.length-1
        lines.push(prefix + (end?'└─ ':'├─ ') + e.name + (e.folder?'/':ctx.options.sizes?'  (' + size(e.bytes) + ')':''))
        if (e.folder) append(e.relative,prefix + (end?'   ':'│  '))
      })
    }
    append('','')
    if (r.partial) lines.push('… 达到扫描上限')
    return { text:lines.join('\r\n'),summary:status(r) }
  }
}

async function digest(ctx:Context, file:string, algorithm:string, onChunk:(n:number)=>void) {
  const hash = createHash(algorithm)
  for await (const chunk of readChunks(ctx,file)) { hash.update(chunk); onChunk(chunk.length) }
  return hash.digest('hex')
}

const checksum:Plugin = {
  id:'file.hash', name:'文件完整性校验', category:'file', input:'files',output:'table',icon:'Fingerprint',
  description:'流式计算文件摘要，支持批量对照各文件的预期值。',
  keywords:['hash','checksum','sha256','sha512','MD5','哈希','校验和'],
  fields:[
    { key:'algorithm',label:'摘要算法',type:'select',default:'sha256',choices:[
      {label:'SHA-256',value:'sha256'}, {label:'SHA-512',value:'sha512'}, {label:'MD5（兼容旧清单）',value:'md5'}
    ] },
    { key:'expected',type:'textarea',label:'预期值（可选）',placeholder:'每行一个十六进制摘要，按文件顺序填写' }
  ],
  async run(ctx) {
    const algo = String(ctx.options.algorithm)
    const expected = String(ctx.options.expected ?? '').trim().toLowerCase().split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
    const len = algo === 'sha512' ? 128 : algo === 'md5' ? 32 : 64
    if (expected.length && (expected.length !== ctx.files.length || expected.some(s=>s.length !== len || !/^[a-f0-9]+$/.test(s)))) {
      throw new Error('请按文件顺序逐行填写 ' + len + ' 位十六进制摘要，或留空')
    }
    const rows:Row[] = []
    let mismatch = 0, last = 0
    for (const file of ctx.files) {
      const info = await source(file)
      let read = 0
      const hex = await digest(ctx,file,algo,n=>{
        read += n
        if (Date.now()-last > 100) {
          ctx.progress((rows.length + read/Math.max(info.size,1))/ctx.files.length,'正在校验 ' + basename(file))
          last = Date.now()
        }
      })
      const match = expected[rows.length] === hex
      if (expected.length && !match) mismatch++
      rows.push([basename(file),size(read),hex,expected.length ? match?'一致':'不一致' : '仅计算'])
    }
    return table(['文件','大小',algo.toUpperCase(),'对照结果'],rows,rows.length + ' 个摘要' +
      (expected.length?' · ' + mismatch + ' 个不一致':''))
  }
}

const duplicate:Plugin = {
  id:'file.duplicates', name:'重复文件查找', category:'file', input:'folder',output:'table',icon:'CopyCheck',
  description:'先按大小筛选，再计算 SHA-256 摘要，列出内容相同的文件。',
  keywords:['duplicate','去重','重复文件','查重'],
  fields:[depthField,limitField,{key:'empty',type:'checkbox',label:'包含空文件',default:false}],
  hint:'仅读取，不会自动删除。硬链接可能出现多次。',
  async run(ctx) {
    const r = await scan(ctx)
    const groups = new Map<number,Entry[]>()
    for (const e of r.items) {
      if (e.folder || (!e.bytes && !ctx.options.empty)) continue
      const group = groups.get(e.bytes) ?? []
      group.push(e); groups.set(e.bytes,group)
    }
    const candidates = Array.from(groups.values()).filter(g=>g.length>1).flat()
    const total = candidates.reduce((n,f)=>n + f.bytes, 0)
    let bytes = 0, last = 0, groupCount = 0, copies = 0
    const hashes = new Map<string,Entry[]>()
    for (const file of candidates) {
      ctx.signal.throwIfAborted()
      try {
        const info = await source(file.path)
        if (info.size !== file.bytes) { r.skipped++; continue }
        const key = await digest(ctx,file.path,'sha256',n=>{
          bytes += n
          if (Date.now()-last > 120) {
            ctx.progress(.45 + .52*bytes/Math.max(1,total),'正在比对 ' + size(bytes) + ' / ' + size(total))
            last = Date.now()
          }
        })
        const after = await source(file.path)
        if (info.size !== after.size || info.mtimeMs !== after.mtimeMs || info.ino !== after.ino) { r.skipped++; continue }
        const g = hashes.get(key) ?? []
        g.push(file); hashes.set(key,g)
      } catch { ctx.signal.throwIfAborted(); r.skipped++ }
    }
    const rows:Row[] = [], limit = integer(ctx.options.limit,'最多显示')
    for (const [hash,files] of hashes) {
      if (files.length < 2) continue
      groupCount++; copies += files.length
      for (const e of files) {
        if (rows.length >= limit) break
        rows.push([groupCount,files.length,e.relative,size(e.bytes),hash])
      }
    }
    return table(['组号','组内数量','相对路径','文件大小','SHA-256'],rows,
      groupCount + ' 组 · ' + copies + ' 个文件 · ' + status(r) + (copies>limit ? ' · 已截断' : ''))
  }
}

export default [search,grep,similar,duplicate,big,space,tree,checksum]
