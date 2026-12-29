import {checkMobileFontNotices} from './mobile-fonts.mjs'
import {mobileWorker} from './mobile-worker.mjs'
import {build} from 'esbuild'
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {tsImport} from 'tsx/esm/api'
import {gzipSync} from 'node:zlib'
import {pinyin} from 'pinyin-pro'
import * as lucide from 'lucide-react'
import {vendors} from './vendor-mobile.mjs'
import {modelURL} from './mobile-source.mjs'
import {subset} from './math-subset.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
process.chdir(root)
const {version}=JSON.parse(await readFile('package.json','utf8'))
await mkdir('.cache',{recursive:true})
const vendor=await vendors()
const math=await subset()
const worker=await mobileWorker(true)
const groups=(await readdir('mobile/plugins')).filter(n=>/^[a-z0-9-]+\.ts$/.test(n))
const scanned=await Promise.all(groups.map(g=>tsImport('../mobile/plugins/'+g,import.meta.url)))
const tools=scanned.flatMap(mod=>mod.default)
if(new Set(tools.map(t=>t.id)).size!==tools.length||tools.some(t=>!t.run||!t.name))throw Error('移动工具清单无效')
const tokens=Object.fromEntries(tools.map(t=>{
  const chars=pinyin(t.name.replace(/\s+/g,''),{toneType:'none',type:'array'})
  return [t.id,[chars.join(''),chars.map(c=>c.charAt(0)).join('')]]
}))
const icons=Array.from(new Set(tools.map(t=>t.icon).filter(n=>lucide[n]&&/^[A-Za-z0-9]+$/.test(n))))
const registry=[
  ...groups.map((f,i)=>'import group'+i+' from "./mobile/plugins/'+f+'"'),
  'import {'+icons.join(',')+'} from "lucide-react"',
  'export const icons={'+icons.join(',')+'}',
  'export const tokens='+JSON.stringify(tokens),
  'export default ['+groups.map((_,i)=>'...group'+i).join(',')+']'
].join('\n')
const dir='dist/mobile-raw/mobile-shell'
const plugin={name:'mobile-catalog',setup(b){
  b.onResolve({filter:/^super-slime:mobile-/},args=>({path:args.path,namespace:'inline'}))
  b.onLoad({filter:/.*/,namespace:'inline'},args=>({
    contents:args.path.endsWith('-tools')?registry:'export const version='+JSON.stringify(version)+',assets='+JSON.stringify(vendor)+',builtinReader=null;',
    resolveDir:root,loader:'js'
  }))
  // The ESM loader accepts verified local or network content only.
  b.onResolve({filter:/^mediabunny$/},args=>{
    if(args.kind!=='dynamic-import')throw Error('视频编解码组件只能在调用工具时使用')
    return {path:'mediabunny',namespace:'film'}
  })
  b.onLoad({filter:/.*/,namespace:'film'},()=>({
    contents:'module.exports=globalThis.__slimeVendor("mediabunny")',loader:'js'
  }))
  b.onLoad({filter:/gif\.worker\.js$/},async({path})=>{
    const notices=await Promise.all(['TypedNeuQuant','GIFEncoder','LZWEncoder'].map(async part=>{
      const text=await readFile('node_modules/gif.js/src/'+part+'.js','utf8')
      const comment=text.match(/\/\*[\s\S]*?\*\//)?.[0]
      if(!comment)throw Error('缺少 GIF 编码器署名 '+part)
      return comment
    }))
    const worker=await readFile(path,'utf8')
    if(createHash('sha256').update(worker).digest('hex')!=='ca9e3048557ec05d619e18b83403cd3669c88939e5fa2d6034ce7625d445970d')throw Error('GIF 编码器工作线程版本已改变，请核对来源和许可')
    return {contents:notices.join('\n')+'\n'+worker,loader:'text'}
  })
  b.onLoad({filter:/katex\.min\.css$/},async({path})=>{
    const css=await readFile(path,'utf8')
    // The formula tool installs verified fonts on its first use.
    return {contents:css.replace(/@font-face\{[^}]*\}/g,''),loader:'css'}
  })
  b.onResolve({filter:/^(?:pdf-lib|jsqr|exifr|katex|echarts|sql-formatter)$/},args=>{
    const id=args.path.split('/')[0]
    if(!vendor[id])throw Error('缺少浏览器发行物 '+id)
    return {path:id,namespace:'vendor'}
  })
  b.onLoad({filter:/.*/,namespace:'vendor'},args=>({contents:'module.exports = globalThis.__slimeVendor('+JSON.stringify(args.path)+');',loader:'js'}))
}}
const result=await build({
  entryPoints:{app:'mobile/app.tsx'},format:'iife',target:'chrome120',platform:'browser',bundle:true,minify:true,
  charset:'utf8',metafile:true,treeShaking:true,jsx:'automatic',outdir:dir,
  supported:{'inline-script':true,'inline-style':true},legalComments:'eof',
  define:{...worker.define,'process.env.NODE_ENV':'"production"'},loader:{'.svg':'dataurl','.woff2':'dataurl'},plugins:[math.plugin,plugin]
})
math.annotate(result.metafile)
const js=(await readFile(dir+'/app.js','utf8')).replaceAll('\r\n','\n').replace(/<\/script/gi,'<\\/script')
const css=await readFile(dir+'/app.css','utf8')
const vendorsUsed=Object.values(vendor)
const app=result.metafile.outputs[dir+'/app.js']
if(!app?.inputs['film:mediabunny'])throw Error('视频转换工具缺少按需调用')
if(!app.inputs['mobile/plugins/ocr.ts']||!app.inputs['mobile/plugins/denoise.ts'])throw Error('缺少文字识别或降噪工具入口')
for(const a of vendorsUsed){
  for(const id of a.uses)if(!tools.some(t=>t.id===id))throw Error('组件来源未匹配工具 '+id)
  if(!a.format&&!app.inputs['vendor:'+a.id])throw Error('未拆出 '+a.id+' 组件，请核对 import')
}
worker.audit(result.metafile)
const metadata={version,ui:result.metafile,vendors:vendorsUsed}
const manifest='.cache/build-mobile.json'
await writeFile(manifest,JSON.stringify(metadata))
execFileSync(process.execPath,['scripts/licenses.mjs','--mobile'],{stdio:'inherit',windowsHide:true})
const text=async f=>readFile(f,'utf8')
const license=[
  await text('LICENSE'),
  await text('dist/mobile-licenses/THIRD_PARTY_LICENSES.md'),
  await text('dist/mobile-licenses/THIRD_PARTY_NOTICES.txt'),
  await text('mobile/plugins/text/NOTICE.txt')
].join('\n\n').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const sig=createHash('sha256').update(js).digest('base64')
const csp=[
  "default-src 'none'","script-src 'sha256-"+sig+"' blob: 'wasm-unsafe-eval'","script-src-attr 'none'",
  "style-src 'unsafe-inline'",'connect-src https://cdn.jsdelivr.net/npm/ '+modelURL,
  "img-src data: blob:","font-src data:","worker-src blob:","media-src data: blob:",
  "frame-src 'none'","object-src 'none'","base-uri 'none'","form-action 'none'"
].join('; ')
const page='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'">'+
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">'+
  '<meta name="theme-color" content="#fcfbf9"><title>super-slime</title><style>'+css+'</style></head>'+
  '<body><div id="root"></div><div hidden id="notices">'+license+'</div><script>'+js+'</script></body></html>'
checkMobileFontNotices(page)
await mkdir('dist/mobile-shell',{recursive:true})
await writeFile('dist/mobile-shell/index.html',page)
metadata.entrySha256=createHash('sha256').update(page).digest('hex')
await writeFile(manifest,JSON.stringify(metadata))
console.log('super-slime',tools.length+' 个工具',Buffer.byteLength(page)+' B',gzipSync(page,{level:9}).length+' B gzip')
await writeFile('.cache/mobile-tools.json',JSON.stringify(tools,null,2))
