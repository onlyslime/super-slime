import {randomUUID} from 'node:crypto'
import {createWriteStream,lstatSync} from 'node:fs'
import {readFile,writeFile,mkdir,rename,lstat,readdir} from 'node:fs/promises'
import {resolve,join,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {pipeline} from 'node:stream/promises'
import assert from 'node:assert/strict'
import yazl from 'yazl'
import {featureGraph,sha} from './modules.mjs'
import {inspectArchive} from './ready.mjs'
import {windowsVendors,windowsFonts} from './vendor-windows.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
process.chdir(root)
const source=resolve('dist')
const output=resolve('release')
const store=resolve('.cache/distribution/windows')
const {tools,development,version}=JSON.parse(await readFile('dist/main/tools.json','utf8'))
assert.equal(development,false,'请使用 --release 重新构建')
assert.match(version,/^\d+\.\d+\.\d+$/)
assert.equal(JSON.parse(await readFile('package.json')).version,version)
execFileSync(process.execPath,['scripts/licenses.mjs','--check'],{windowsHide:true,stdio:'inherit'})
for(const folder of [output,'.cache','.cache/distribution',store]){
  await mkdir(folder,{recursive:true})
  assert.ok((await lstat(folder)).isDirectory(),'输出目录不能是链接 '+folder)
}

// Only the download-enabled graph is distributed. Leave other build inputs,
// runtime binaries, optional providers and users' Data out of the archive.
const fonts=await windowsFonts()
const graph=await featureGraph({
  meta:JSON.parse(await readFile('.cache/build-online.json','utf8')),
  platform:'windows',prefix:'dist/online',tools,version,store,
  vendors:await windowsVendors(),assets:{'science.latex':fonts}
})
const files=new Map()
files.set('LICENSE',resolve('LICENSE'))
for(const name of ['super-slime.exe','super-slime.exe.config','Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','main/tools.json','main/bootstrap.json','main/matte.exe']){
  files.set(name,join(source,name))
}
for(const file of graph.main)files.set('main/'+file,join(source,'online',file))
for(const key of graph.encoded.keys())files.set('modules/'+key+'.ssm',join(store,key+'.ssm'))
for(const dir of ['main','modules'])files.set(dir+'/library.json',join(store,'library.json'))
for(const key of ['web','licenses']){
  const dir=join(source,key)
  assert.ok((await lstat(dir)).isDirectory(),dir)
  for(const entry of await readdir(dir,{recursive:true,withFileTypes:true})){
    assert.ok(!entry.isSymbolicLink(),'请勿在构建产物中使用链接')
    if(!entry.isFile())continue
    const path=resolve(entry.parentPath,entry.name)
    const rel=relative(source,path).split(sep).join('/')
    assert.ok(rel.startsWith(key+'/')&&!rel.endsWith('.map')&&!rel.includes('node_modules')&&!rel.includes('/Data/'),rel)
    if(!/^web\/media\/KaTeX_[\w-]+\.woff2$/.test(rel))files.set(rel,path)
  }
}
for(const file of ['docs/windows.md','docs/modules.md','docs/workflows.md','docs/desk.md','docs/media.md',
  'docs/science.md','docs/pdf.md','docs/plugins.md','docs/files.md','docs/cli-assets.json','examples/normalize.ts']){
  files.set(file,resolve(file))
}
const name='super-slime.zip'
const target=join(output,name)
const meta=lstatSync(target,{throwIfNoEntry:false})
const sidecar=lstatSync(target+'.sha256',{throwIfNoEntry:false})
if(meta||sidecar){
  assert.ok(meta?.isFile()&&sidecar?.isFile(),'同名文件或校验文件不完整，已保留原件')
  const previous=await readFile(target)
  assert.equal((await readFile(target+'.sha256','utf8')).trimEnd(),sha(previous)+'  '+name,
    '同名压缩包与校验文件不符，已保留原件')
  await inspectArchive(previous)
}
const zip=new yazl.ZipFile()
const manifest={}
const options={mtime:new Date(Date.UTC(2026,0,2,8)),compressionLevel:9}
let raw=0
function add(name,data){
  const bytes=Buffer.isBuffer(data)?data:Buffer.from(data,'utf8')
  zip.addBuffer(bytes,'super-slime/'+name,options)
  raw+=bytes.length
  manifest[name]=sha(bytes)
}
for(const [key,path] of [...files].sort(([a],[b])=>a<b?-1:a>b?1:0)){
  assert.ok((await lstat(path)).isFile(),'包内必须是常规文件 '+key)
  const data=await readFile(path)
  if(key.startsWith('docs/')&&key.endsWith('.md')){
    // Source links are kept as plain text when the target isn't in this package.
    add(key,data.toString('utf8').replaceAll('../THIRD_PARTY_LICENSES.md','../licenses/THIRD_PARTY_LICENSES.md')
      .replace(/\[([^\]\n]+)\]\((?:\.\.\/(?:src\/|tests\/)[^)]*|\.\.\/(?:OPEN_SOURCE_RESEARCH|TEST_REPORT)\.md|license-review\.md|android\.md)\)/g,'$1'))
  }else if(key==='web/app.css'){
    const original=data.toString('utf8')
    const rules=/@font-face\{[^{}]*font-family:KaTeX_[^{}]+\}/g
    assert.equal(original.match(rules)?.length,fonts.length,'公式字体声明已变更')
    const css=original.replace(rules,'')
    assert.ok(!css.includes('media/KaTeX_')&&css.includes('nunito.woff2'))
    add(key,css)
  }else add(key,data)
}
add('portable.flag','')
add('Start.cmd','@echo off\r\ncd /d "%~dp0"\r\nstart "" "%~dp0super-slime.exe" %*\r\n')
add('使用说明.txt','\ufeff'+[
  'super-slime','',
  '完整解压到可写目录，双击 super-slime.exe。',
  '拖入文件即可匹配工具，也可以按 Ctrl+K 搜索。','',
  '首次使用时会下载缺少的组件，校验后保存在 Data。可在「设置 → 组件」管理。',
  '程序使用系统的 WebView2、.NET Framework 4.8 和 Node.js 24 或更高版本。',
  '如未安装 Node.js，需要时会从 nodejs.org 下载到 Data，无须全局安装。','',
  '结果默认保存在「文档\\super-slime」。升级请保留 Data 和原结果。',
  '移除程序前，请关闭右键菜单集成。详细说明见 docs/windows.md，项目许可见 LICENSE，第三方声明见 licenses。',''
].join('\r\n'))
const kind='online'
add('checksums.json',JSON.stringify({version,kind,tools:tools.length,files:manifest},null,2))

const stage=join(store,randomUUID())
const stream=pipeline(zip.outputStream,createWriteStream(stage,{flags:'wx'}))
zip.end()
await stream
const bytes=await readFile(stage)
const verified=await inspectArchive(bytes)
assert.equal(verified.checks.version,version)
assert.equal(verified.raw,raw)
const sha256=sha(bytes)
const compressed=bytes.length
const builds=[{kind,path:'release/'+name,compressed,raw,sha256}]
await writeFile(stage+'.sha256',sha256+'  '+name+'\n',{flag:'wx'})
await writeFile(stage+'.json',JSON.stringify({version,tools:tools.length,builds},null,2)+'\n',{flag:'wx'})
await rename(stage,target)
await rename(stage+'.sha256',target+'.sha256')
await rename(stage+'.json','.cache/windows.json')
console.log('super-slime.zip · '+(compressed/1048576).toFixed(2)+' MiB · 解压后 '+(raw/1048576).toFixed(2)+' MiB')
