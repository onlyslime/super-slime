import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'

// Upstream releases offer standalone CommonJS or UMD files that Node can load directly.
// Exports are explicit: a new dependency cannot silently end up in the download path.
// docx/html and docx/math import the core by name. Keep the namespace identical
// to the package that the build and audit scripts have verified.
const docxNames=Object.keys(createRequire(import.meta.url)('docx')).sort()
if(!docxNames.includes('Document')||!docxNames.includes('Packer')||docxNames.some(k=>!/^[a-z_$][a-z0-9_$]*$/i.test(k))){
  throw Error('请检查 docx 导出接口')
}
const config={
  docx:['dist/index.cjs',docxNames.join(' ')],
  'pdf-lib':['dist/pdf-lib.min.js','PDFDocument PDFName PDFRef degrees rgb StandardFonts PDFNumber PDFRawStream'],
  '@pdf-lib/fontkit':['dist/fontkit.umd.min.js',''],
  katex:['dist/katex.min.js',''],
  'sql-formatter':['dist/sql-formatter.min.js','format'],
  jsqr:['dist/jsQR.js',''],
  exifr:['dist/full.umd.js','']
}
function leaf(id){return id==='@pdf-lib/fontkit'?'fontkit':id}
export const plugin={name:'windows-providers',setup(b){
  b.onResolve({filter:/^(?:docx|pdf-lib|@pdf-lib\/fontkit|katex|sql-formatter|jsqr|exifr)$/},args=>({
    namespace:'vendor',path:args.path.replace(/\/number$/,'')
  }))
  b.onLoad({namespace:'vendor',filter:/.*/},({path:id})=>{
    const [,exports]=config[id]
    const source=[
      'import {createRequire} from "node:module"',
      'const api=createRequire(import.meta.url)("../vendor/'+leaf(id)+'.cjs")',
      'export default api.default??api',
      ...exports.split(' ').filter(Boolean).map(k=>'export const '+k+'=api.'+k)
    ].join('\n')
    return {contents:source,loader:'js'}
  })
}}
export async function windowsVendors(){
  const lock=JSON.parse(await readFile('package-lock.json','utf8'))
  const result={}
  for(const [id,[filename]] of Object.entries(config)){
    const directory='node_modules/'+id
    const version=lock.packages[directory].version
    const bytes=await readFile(directory+'/'+filename)
    const hash=createHash('sha256').update(bytes).digest('hex')
    const path='vendor/'+leaf(id)+'.cjs'
    const remote='https://cdn.jsdelivr.net/npm/'+id+'@'+version+'/'+filename
    result['vendor:'+id]={path,key:hash,hash,size:bytes.length,bytes:bytes.length,imports:[],remote}
  }
  return result
}
// These data files belong to the formula renderer alone. They are not
// executable imports and are never loaded for Word or other document work.
export async function windowsFonts(){
  const lock=JSON.parse(await readFile('package-lock.json','utf8'))
  const version=lock.packages['node_modules/katex'].version
  const fonts=JSON.parse(await readFile('scripts/katex-fonts.json','utf8'))
  if(fonts.length!==20||new Set(fonts.map(f=>f.file)).size!==20)throw Error('公式字体清单有误')
  return Promise.all(fonts.map(async({file,sha256:hash,...font})=>{
    const bytes=await readFile('node_modules/katex/dist/fonts/'+file)
    if(createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('公式字体版本变更，请复核 '+file)
    return {path:'vendor/'+file,key:hash,hash,size:bytes.length,bytes:bytes.length,imports:[],font,
      remote:'https://cdn.jsdelivr.net/npm/katex@'+version+'/dist/fonts/'+file}
  }))
}
if(process.argv.includes('--check-cdn')){
  const all=[...Object.values(await windowsVendors()),...await windowsFonts()]
  for(let i=0;i<all.length;i+=5)await Promise.all(all.slice(i,i+5).map(async p=>{
    let bytes
    for(let i=1;i<=3;i++){
      try{
        const r=await fetch(p.remote,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(42000*i)})
        if(!r.ok)throw Error('HTTP '+r.status)
        bytes=Buffer.from(await r.arrayBuffer())
        break
      }catch(e){
        console.warn(p.path,'第 '+i+' 次获取失败',e.message)
        if(i===3){process.exitCode=1;return}
      }
    }
    if(bytes.length!==p.size||createHash('sha256').update(bytes).digest('hex')!==p.hash){
      console.error('固定版本校验失败 '+p.path);process.exitCode=1;return
    }
    console.log(p.path,bytes.length,'verified')
  }))
}
