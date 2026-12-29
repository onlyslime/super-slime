// Create per-tool dependency graphs. Static imports travel together. Dynamic imports are
// requested by the worker at the point of use, including mode-dependent codecs.
import {createHash} from 'node:crypto'
import {brotliCompressSync,constants as z} from 'node:zlib'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {posix,join} from 'node:path'

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
function startPaths(tool){
  const id=tool.id
  if(id.startsWith('pdf.')){
    if(['merge','split','extract','rotate','delete','metadata','info'].includes(id.slice(4)))return ['pdf/pages.ts']
    if(['pdf.number','pdf.watermark'].includes(id))return ['pdf/marks.ts']
  }
  return ({
    'dev.sql':['sql-formatter/','vendor:sql-formatter'],'dev.table':['csv-parse/'],'document.diff':['diff/'],
    'image.scan':['jsqr/','vendor:jsqr'],'image.qrcode':['qrcode/'],'image.exif':['exifr/','vendor:exifr'],
    'image.compare':['pixelmatch/'],'science.latex':['katex/','vendor:katex'],'science.calculator':['science/expression.ts'],
    'science.plot':['science/expression.ts'],'science.unit':['mathjs/lib/esm/index.js','science/math.ts','vendor:mathjs'],'science.stats':['science/math.ts','vendor:mathjs'],
    'science.bibtex':['@citation-js/core/','@citation-js/plugin-bibtex/'],
    'science.bibliography':['@citation-js/core/','@citation-js/plugin-bibtex/'],
  })[id]||[]
}
export async function featureGraph({meta,platform,prefix,tools,version,repository,store,custom={},vendors={},assets={}}) {
  const parts={},initial={},entries={}
  const names=Object.keys(meta.outputs).filter(n=>n.startsWith(prefix+'/')&&/\.[cm]?js$/.test(n))
  const short=file=>file.slice(prefix.length+1)
  const closure=(files,dynamic)=>{
    const seen=new Set()
    function visit(file){
      if(seen.has(file))return
      const item=meta.outputs[file]
      if(!item)throw Error('未知分块 '+file)
      seen.add(file)
      for(const e of item.imports){
        if(e.external||(!dynamic&&e.kind==='dynamic-import')||!names.includes(e.path))continue
        visit(e.path)
      }
    }
    files.forEach(visit)
    return [...seen]
  }
  const app=names.filter(file=>/^plugins\//.test(short(file)))
  const modules=closure(app,true)
  const main=closure(names.filter(n=>['index.mjs','worker.mjs'].includes(short(n))),true)
  const encoded=new Map()
  await mkdir(store,{recursive:true})
  for(const file of modules.sort()){
    let code=await readFile(file,'utf8')
    const item=meta.outputs[file]
    const path=short(file)
    if(item.entryPoint)entries[path]=item.entryPoint
    const imports=[]
    for(const e of item.imports){
      if(e.external||!names.includes(e.path))continue
      const dep=short(e.path)
      if(e.kind==='dynamic-import'){
        const relative=posix.relative(posix.dirname(file),e.path)
        const part=relative.startsWith('.')?relative:'./'+relative
        const token='import('+JSON.stringify(part)+')'
        const substitution='globalThis.__slimeLoad('+JSON.stringify(dep)+')'
        if(!code.includes(token)&&!code.includes(substitution))throw Error('无法识别分块引用 '+file+' — '+part)
        code=code.replaceAll(token,substitution)
      }else if(!imports.includes(dep))imports.push(dep)
    }
    for(const name of Object.keys(item.inputs)){
      if(!name.startsWith('vendor:'))continue
      const vendor=vendors[name]
      if(!vendor||! /^(plugins|chunks)\/[^/]+$/.test(path))throw Error('无法解析组件 '+name+' '+path)
      parts[vendor.path]=vendor
      if(!imports.includes(vendor.path))imports.push(vendor.path)
    }
    const body=Buffer.from(code)
    // Packaging is a one-off step. Keep downloads small without introducing
    // an extra decoder or changing any original third-party distribution.
    const zipped=brotliCompressSync(body,{params:{
      [z.BROTLI_PARAM_QUALITY]:11,
      [z.BROTLI_PARAM_MODE]:z.BROTLI_MODE_TEXT,
      [z.BROTLI_PARAM_SIZE_HINT]:body.length
    }})
    const key=sha(zipped)
    const info={path,key,codec:'br',hash:sha(body),size:zipped.length,bytes:body.length,imports}
    parts[path]=info
    encoded.set(key,zipped)
    await writeFile(join(store,key+'.ssm'),zipped)
  }
  for(const vendor of Object.values(vendors))if(!parts[vendor.path])throw Error('组件未被构建引用 '+vendor.path)
  for(const t of tools){
    const entry=app.find(p=>posix.basename(p).replace(/\.[cm]?js$/,'')===t.group)
    if(!entry)throw Error('找不到工具模块 '+t.id+' '+t.group)
    const reachable=new Set(closure([entry],true).map(short))
    const prefetch=startPaths(t)
    if(custom[t.id])prefetch.push(...custom[t.id])
    initial[t.id]=[short(entry),...Object.keys(entries).filter(p=>reachable.has(p)&&prefetch.some(s=>entries[p].includes(s)))]
  }
  for(const [tool,required] of Object.entries(assets)){
    if(!Object.hasOwn(initial,tool))throw Error('未知的资源入口 '+tool)
    for(const item of required){
      if(!item.remote||Object.hasOwn(parts,item.path))throw Error('额外资源冲突 '+item.path)
      parts[item.path]=item
      initial[tool].push(item.path)
    }
  }
  const revision=sha(JSON.stringify({parts,initial})).slice(0,20)
  const library={platform,version,revision,parts,initial,repository:repository||''}
  await writeFile(join(store,'library.json'),JSON.stringify(library,null,2))
  return {library,encoded,main:main.map(short)}
}
