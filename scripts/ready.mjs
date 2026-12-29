// Deployment helper for a source workspace. Never walk or copy user profiles.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {lstatSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,rename,writeFile} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {buffer} from 'node:stream/consumers'
import {fileURLToPath} from 'node:url'
import {crc32} from 'node:zlib'
import yauzl from 'yauzl'
import {checkLibrary} from './check-library.mjs'

const project=fileURLToPath(new URL('../',import.meta.url))
const sha=data=>createHash('sha256').update(data).digest('hex')
const info=path=>lstatSync(path,{throwIfNoEntry:false})
const required=['super-slime.exe','main/index.mjs','main/tools.json','main/library.json','modules/library.json',
  'web/app.js','web/index.html','portable.flag','Start.cmd','使用说明.txt']
const roots=new Set([...required,'LICENSE','super-slime.exe.config','Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll','按需版.txt','checksums.json'])
function valid(name){
  const safe=name.split('/').every(p=>/^[\w\u4e00-\u9fff-][\w\u4e00-\u9fff.-]*$/.test(p)&&!p.endsWith('.')&&
    !/^(?:CON|NUL|PRN|AUX|LPT\d|COM\d)(?:\.|$)/i.test(p))
  assert.ok(safe&&(roots.has(name)||/^(docs|examples|licenses|main|modules|web)\//.test(name)),
    '清单包含非程序文件 '+name)
}
function manifest(raw){
  const value=JSON.parse(raw)
  assert.equal(value.kind,'online','无法识别安装目录')
  assert.match(value.version,/^\d+\.\d+\.\d+$/)
  const names=Object.keys(value.files)
  assert.ok(required.every(k=>names.includes(k)),'缺少必要程序文件')
  assert.equal(new Set([...names,'checksums.json'].map(n=>n.toLowerCase())).size,names.length+1,'清单名称冲突')
  for(const key of names){
    valid(key)
    assert.match(value.files[key],/^[a-f0-9]{64}$/)
  }
  assert.equal(value.files['modules/library.json'],value.files['main/library.json'])
  return value
}
async function regular(path){
  assert.ok(info(path)?.isFile(),'文件缺失或为链接 '+path)
  return readFile(path)
}
export async function readPackage(root=project){
  const {version}=JSON.parse(await regular(join(root,'package.json')))
  const record=JSON.parse(await regular(join(root,'.cache','windows.json')))
  assert.equal(record.version,version,'请先重新打包')
  assert.equal(record.builds.length,1)
  const [pkg]=record.builds
  assert.equal(pkg.path,'release/super-slime.zip')
  assert.equal(pkg.kind,'online')
  assert.ok(info(join(root,'release'))?.isDirectory(),'release 目录缺失或为链接')
  const path=join(root,pkg.path)
  const data=await regular(path)
  assert.equal(data.length,pkg.compressed)
  assert.equal(sha(data),pkg.sha256,'压缩包与构建记录不符')
  assert.equal((await regular(path+'.sha256')).toString().trimEnd(),pkg.sha256+'  super-slime.zip')
  const archive=await inspectArchive(data)
  assert.equal(archive.checks.version,version)
  assert.equal(archive.checks.tools,record.tools)
  assert.equal(archive.raw,pkg.raw)
  return archive
}
export async function inspectArchive(data){
  const zip=await yauzl.fromBufferPromise(data,{lazyEntries:true,strictFileNames:true})
  const files=new Map()
  let raw=0
  try{
    for await(const item of zip.eachEntry()){
      assert.ok(item.fileName.startsWith('super-slime/')&&!item.isEncrypted())
      const name=item.fileName.slice('super-slime/'.length)
      valid(name)
      raw+=item.uncompressedSize
      assert.ok(!files.has(name)&&raw<=32*1024*1024,'重复文件或解压体积超限 '+name)
      const bytes=await buffer(await zip.openReadStreamPromise(item))
      assert.equal(crc32(bytes),item.crc32,name)
      files.set(name,bytes)
    }
  }finally{zip.close()}
  const checks=manifest(files.get('checksums.json'))
  assert.equal(files.size,Object.keys(checks.files).length+1)
  for(const [name,digest] of Object.entries(checks.files)){
    assert.ok(files.has(name),name)
    assert.equal(sha(files.get(name)),digest,name)
  }
  checkLibrary(files,checks)
  return {files,checks,raw}
}

function inspect(home,name){
  let base=home
  for(const part of name.split('/').slice(0,-1)){
    base=join(base,part)
    const record=info(base)
    assert.ok(!record||record.isDirectory(),'目录冲突或链接 '+base)
  }
  return info(join(home,name))
}
async function put(path,data){
  await mkdir(dirname(path),{recursive:true})
  await writeFile(path,data,{flag:'wx'})
}
async function move(from,to){
  await mkdir(dirname(to),{recursive:true})
  assert.ok(!info(to),'目标已存在 '+to)
  await rename(from,to)
}

export async function deploy(root=project,{check=false}={}){
  root=resolve(root)
  assert.ok(info(root)?.isDirectory(),'工作区不存在或为目录链接')
  const {files}=await readPackage(root)
  const home=join(root,'release','super-slime')
  const existing=info(home)
  const old=[]
  if(existing){
    assert.ok(existing.isDirectory(),'安装路径冲突或为目录链接')
    const previous=await regular(join(home,'checksums.json'))
    const current=manifest(previous)
    for(const [name,digest] of Object.entries(current.files)){
      assert.ok(inspect(home,name)?.isFile(),'原程序文件缺失或为链接 '+name)
      assert.equal(sha(await readFile(join(home,name))),digest,'程序文件已修改，保留原件 '+name)
      old.push(name)
    }
    old.push('checksums.json')
    if(files.get('checksums.json').equals(previous))return {home,status:'current'}
    for(const name of files.keys())if(!old.includes(name)){
      assert.ok(!inspect(home,name),'安装位置已有其他文件，保留原件 '+name)
    }
  }
  if(check)return {home,status:existing?'upgrade':'install'}
  const artifacts=join(root,'artifacts')
  await mkdir(artifacts,{recursive:true})
  assert.ok(info(artifacts).isDirectory(),'artifacts 不能是目录链接')
  const work=await mkdtemp(join(artifacts,'deployment-'))
  const stage=join(work,'new'),backup=join(work,'previous')
  for(const [name,data] of files)await put(join(stage,name),data)
  if(!existing){
    await move(stage,home)
    return {home,status:'installed'}
  }
  // Try the executable first, so a running application blocks the update early.
  // Only paths verified against the old manifest move. Data and extras stay put.
  const undo=[]
  const transfer=async(from,to)=>{
    await move(from,to)
    undo.push(()=>move(to,from))
  }
  try{
    const exe='super-slime.exe'
    for(const name of [exe,...old.filter(n=>n!==exe)])await transfer(join(home,name),join(backup,name))
    for(const name of [...files.keys()].filter(n=>n!==exe).concat(exe))await transfer(join(stage,name),join(home,name))
  }catch(error){
    const failed=[]
    for(const rollback of undo.reverse())try{await rollback()}catch(e){failed.push(e)}
    if(failed.length)throw new AggregateError([error,...failed],'未能完全回滚，请保留现场 '+work)
    throw new Error('更新失败，旧文件已保留。请先关闭 super-slime 后重试。',{cause:error})
  }
  return {home,status:'updated',backup}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  assert.ok(process.argv.slice(2).every(a=>a==='--check'),'用法为 node scripts/ready.mjs [--check]')
  const result=await deploy(project,{check:process.argv.includes('--check')})
  const message={install:'校验通过，可以安装',upgrade:'校验通过，可以更新',current:'已是当前构建',installed:'已安装',updated:'已更新'}
  console.log(message[result.status],join(result.home,'super-slime.exe'))
  if(result.backup)console.log('旧程序备份',result.backup)
}
