import { mkdir, readdir, readFile, writeFile, copyFile, rm, access } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import sharp from 'sharp'
import {pinyin} from 'pinyin-pro'
import {tsImport} from 'tsx/esm/api'
import {validateMath} from './math-subset.mjs'
import {plugin as onlineProviders} from './vendor-windows.mjs'

const require=createRequire(import.meta.url)
const here=fileURLToPath(new URL('../',import.meta.url))
process.chdir(here)
const getDev = (name)=>require.resolve(name)
const {build}=await import(pathToFileURL(getDev('esbuild')).href)
const pkg=JSON.parse(await readFile('package.json','utf8'))
const prod=process.argv.includes('--release')
const target=resolve('dist')
const pluginsDir=join(target,'main','plugins')
const web=join(target,'web')
for(const directory of [pluginsDir,web,'.cache']) await mkdir(directory,{recursive:true})
const groups=(await readdir('src/plugins',{withFileTypes:true})).filter(d=>d.isDirectory()&&existsSync('src/plugins/'+d.name+'/index.ts')).map(d=>d.name)
const entryPoints={'index':'src/main/index.ts','worker':'src/main/worker.ts'}
for(const name of groups) entryPoints['plugins/'+name]='src/plugins/'+name+'/index.ts'
const banner="import { createRequire as __makeRequire } from 'node:module';import { fileURLToPath as __fileToPath } from 'node:url';import {dirname as __dir} from 'node:path';var require=__makeRequire(import.meta.url),__filename=__fileToPath(import.meta.url),__dirname=__dir(__filename);"
const common={bundle:true,legalComments:'eof',minify:prod,logLevel:'warning',metafile:true,charset:'utf8',treeShaking:true}
if(prod) {
  for (const leaf of ['main','web','online']) {
    const out=join(target,leaf)
    if(!out.startsWith(here)||!['main','web','online'].includes(leaf)) throw new Error('非法路径')
    await rm(out,{recursive:true,force:true})
  }
}
const optionalSharp={name:'optional-sharp',setup(b){
  b.onResolve({filter:/^sharp$/},()=>({path:'sharp',namespace:'optional'}))
  b.onLoad({filter:/.*/,namespace:'optional'},()=>({contents:"import {createRequire} from 'node:module';const local=createRequire(import.meta.url);let impl;try{impl=local('sharp')}catch{throw new Error('图像处理引擎不可用，请在「设置 → 组件」安装 Sharp。')}export default impl",resolveDir:here,loader:'js'}))
}}
const serviceBuild={...common,entryPoints,outdir:'dist/main',outExtension:{'.js':'.mjs'},platform:'node',target:'node24',format:'esm',plugins:[optionalSharp],
  splitting:true,chunkNames:'chunks/[name]-[hash]',...(!prod?{packages:'external'}:{external:['sharp','@napi-rs/canvas','pdfjs-dist']}),
  banner:{js:banner}
}
const server=await build(serviceBuild)
if(prod){
  const online=await build({...serviceBuild,outdir:'dist/online',plugins:[optionalSharp,onlineProviders]})
  validateMath(server.metafile)
  validateMath(online.metafile)
  await writeFile('.cache/build-online.json',JSON.stringify(online.metafile))
}
const {quickTools}=await tsImport('../src/renderer/quick-tools.ts',import.meta.url)
const tools=[]
for(const group of groups) {
  const {default:plugins}=await import(pathToFileURL(join(pluginsDir,group+'.mjs')).href)
  for(const {run,...p} of plugins) {
    if(!p.id||!p.name||tools.some(t=>t.id===p.id)||typeof run!=='function') throw new Error('插件描述无效或重复 '+p.id)
    tools.push({version:'1.0.0',...p,group,...(quickTools.has(p.id)?{quick:true}:{})})
  }
}
for(const [id,t] of quickTools) {
  const original=tools.find(x=>x.id===id)
  if(!original||original.engines?.length||!['none','text'].includes(original.input)||JSON.stringify(t.fields)!==JSON.stringify(original.fields))throw Error('轻量工具与桌面清单不一致 '+id)
}
await writeFile('dist/main/tools.json',JSON.stringify({version:pkg.version,development:!prod,tools},null,prod?0:2))
// A missing system runtime must not prevent browsing the catalog, settings or file recommendations.
const {initial}=await tsImport('../src/shared/types.ts',import.meta.url)
const {catalogue}=await tsImport('../src/main/engines.ts',import.meta.url)
const {packageSize,packages}=await tsImport('../src/main/packages.ts',import.meta.url)
const inventory=catalogue.map(({exe,flags,model,...engine})=>{
  const p=packages[engine.id]
  return {...engine,packageId:p.base??engine.id,packageSize:packageSize(engine.id),available:p.version,sources:p.assets.map(a=>a.url)}
})
// The host may run before Node is installed. Only relative package entries and
// executable names belong in this manifest. Discover machine paths on demand.
const localEngineFiles=Object.fromEntries(catalogue.map(({id,exe,model,library})=>[
  id,{entry:packages[id].entry,...(!library?{exe}:{}),...(model?{model:true}:{})}
]))
await writeFile('dist/main/bootstrap.json',JSON.stringify({initial,engines:inventory,localEngineFiles}))
const lucide=require('lucide-react')
const icons=[...new Set(tools.map(t=>t.icon))].filter(name=>name&&/^[A-Za-z0-9]+$/.test(name)&&lucide[name])
const missing=tools.filter(t=>t.icon&&!icons.includes(t.icon)).map(t=>t.icon)
if(missing.length) console.warn('回退图标',missing)
// Store spellings at build time. The whole Chinese pronunciation dictionary stays out of the app.
const spellings=Object.fromEntries(tools.map(t=>{
  const words=pinyin(t.name.replace(/\s+/g,''),{toneType:'none',type:'array'})
  return [t.id,[words.join('').toLowerCase(),words.map(c=>/[a-zA-Z]/.test(c)?c.charAt(0):c).join('').toLowerCase()]]
}))
const generator={name:'catalog-icons',setup(b){
  // The supported system WebView2 runtime reads WOFF2. Keep one copy of each font.
  b.onLoad({filter:/katex\.min\.css$/},async({path})=>({
    contents:(await readFile(path,'utf8')).replace(/,url\(fonts\/[^)]+\.(woff|ttf)\) format\("[^"]+"\)/g,''),
    loader:'css'
  }))
  b.onResolve({filter:/^super-slime:icons$/},()=>({path:'catalog',namespace:'icons'}))
  b.onLoad({filter:/.*/,namespace:'icons'},()=>({
    contents:"import { "+icons.join(',')+" } from 'lucide-react';export const spellings="+JSON.stringify(spellings)+";export default {"+icons.join(',')+"};",resolveDir:here,loader:'ts'
  }))
}}
const ui=await build({...common,minify:true,write:false,entryPoints:{app:'src/renderer/app.tsx','quick-worker':'src/renderer/quick-worker.ts'},platform:'browser',target:'edge120',format:'esm',
  jsx:'automatic',outdir:web,splitting:true,chunkNames:'chunks/[name]-[hash]',assetNames:'media/[name]-[hash]',
  loader:{'.woff2':'file','.woff':'file','.ttf':'file','.svg':'file'},external:['./nunito.woff2'],plugins:[generator],define:{'process.env.NODE_ENV':'"production"'}
})
// Include only reachable UI chunks, excluding imports used solely by Node-side paths.
const reachable=new Set()
function visit(file){
  if(reachable.has(file))return
  const output=ui.metafile.outputs[file]
  if(!output||!file.startsWith('dist/web/')||file.includes('..'))throw Error('无效的界面模块 '+file)
  reachable.add(file)
  if(output.cssBundle)visit(output.cssBundle)
  for(const item of output.imports)if(!item.external)visit(item.path)
}
visit('dist/web/app.js')
visit('dist/web/quick-worker.js')
for(const file of Object.keys(ui.metafile.outputs))if(!reachable.has(file))delete ui.metafile.outputs[file]
for(const file of ui.outputFiles){
  const id=file.path.slice(here.length).replaceAll('\\','/')
  if(!file.path.startsWith(here)||!reachable.has(id))continue
  await mkdir(resolve(file.path,'..'),{recursive:true})
  await writeFile(file.path,file.contents)
  reachable.delete(id)
}
if(reachable.size)throw Error('有界面资源未写出 '+[...reachable])
await writeFile('.cache/build-'+(prod?'release':'dev')+'.json',JSON.stringify({ui:ui.metafile,server:server.metafile},null,2))
await copyFile('src/renderer/index.html',join(web,'index.html'))
await copyFile('assets/logo.svg',join(web,'logo.svg'))
await copyFile('node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2',join(web,'nunito.woff2'))
const {default:pngToIco}=await import(pathToFileURL(getDev('png-to-ico')).href)
const sprites=await Promise.all([16,24,32,48,64,128,256].map(size=>sharp(size<=24?'assets/logo-small.svg':'assets/logo.svg',{density:576}).resize(size,size).png().toBuffer()))
await writeFile('dist/super-slime.ico',await pngToIco(sprites))
execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',join(here,'scripts','host.ps1')],{stdio:'inherit',windowsHide:true})
console.log('super-slime '+pkg.version+' · '+tools.length+' 个工具 · '+groups.length+' 个模块 · '+join(target,'super-slime.exe'))
