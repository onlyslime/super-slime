import {checkMobileFontNotices} from './mobile-fonts.mjs'
// Check the single distribution in place, never copy a working installation
// (which may already contain a personal profile or generated results).
import {readPackage} from './ready.mjs'
import {readFile,readdir,lstat} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join,basename,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {buffer} from 'node:stream/consumers'
import {crc32} from 'node:zlib'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import yauzl from 'yauzl'

const root=fileURLToPath(new URL('../',import.meta.url))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const small=async path=>JSON.parse(await readFile(path,'utf8'))
const plain=async (path,folder=false)=>{
  const meta=await lstat(path)
  assert(!meta.isSymbolicLink()&&(folder?meta.isDirectory():meta.isFile()),'仅处理普通文件及目录 '+basename(path))
}
export async function input(path,expected,size){
  await plain(path)
  const source=await readFile(path)
  const sha=hash(source)
  if(size!=null)assert.equal(source.length,size,basename(path))
  if(expected!=null)assert.equal(sha,expected,'内容与构建清单不符 '+basename(path))
  await plain(path+'.sha256')
  assert.equal((await readFile(path+'.sha256','utf8')).replace(/\r?\n$/,''),sha+'  '+basename(path),'独立摘要不匹配 '+basename(path))
  return source
}
export async function packedFile(data,name,max=12*1024*1024){
  const z=await yauzl.fromBufferPromise(data,{lazyEntries:true,strictFileNames:true})
  let value
  try{
    for await(const item of z.eachEntry()){
      if(item.fileName!==name)continue
      assert(value===undefined&&!item.isEncrypted()&&item.uncompressedSize<=max,'不应有重复、加密或超限条目 '+name)
      value=await buffer(await z.openReadStreamPromise(item))
      assert.equal(crc32(value),item.crc32,name)
    }
    assert(value,name+' 不存在')
    return value
  }finally{z.close()}
}
export function checkProjectLicense(license,windows,html,source){
  const original=license.toString('utf8')
  assert.ok(original.startsWith('MIT + No Capture License (MITNC-1.1)\nSPDX-License-Identifier: LicenseRef-MITNC-1.1\n'))
  assert.ok(original.includes('Copyright (c) 2026 onlyslime'))
  assert.deepEqual(windows,license,'Windows 包中的许可与原文不符')
  assert.deepEqual(source,license,'源码包中的许可与原文不符')
  const notices=/<div hidden id="notices">([\s\S]*?)<\/div>/.exec(html.toString('utf8'))
  const escaped=original.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  assert.ok(notices?.[1].includes(escaped),'Android 查看许可页面中的原文不完整')
}
export function validateApk(report,version,urls){
  assert.equal(report.applicationId,'app.superslime.toolbox.shell')
  assert.equal(report.versionName,version)
  assert.equal(report.file,'super-slime.apk')
  assert.equal(report.crcVerified,true)
  assert.equal(report.cspScripts,1)
  assert.match(report.signerCertificateSha256,/^[a-f0-9]{64}$/)
  assert.deepEqual(report.verifiedSignatures,['v1','v2','v3'])
  assert.deepEqual(report.permissions,['android.permission.INTERNET'])
  assert.ok(urls.length&&new Set(urls).size===urls.length)
  assert.deepEqual([...report.allowedPackUrls].sort(),[...urls].sort())
  assert.match(report.apkSha256,/^[a-f0-9]{64}$/)
  assert.match(report.entrySha256,/^[a-f0-9]{64}$/)
}
export async function checkOutputs(out){
  await plain(out,true)
  const source=join(out,'源码')
  await plain(source,true)
  const packages=['super-slime.apk','super-slime.zip']
  for(const name of packages)await plain(join(out,name))
  const tree=await readdir(out)
  const expected=['源码',...packages,...packages.map(n=>n+'.sha256')]
  if(tree.includes('super-slime')){
    await plain(join(out,'super-slime'),true)
    expected.push('super-slime')
  }
  assert.deepEqual(tree.sort(),expected.sort(),'交付目录中有多余或缺失的构建。请先检查并保留原有文件。')
  const archive='super-slime-source.zip'
  assert.deepEqual((await readdir(source)).sort(),[archive,archive+'.sha256'])
  return join(source,archive)
}
async function main(){
  process.chdir(root)
  assert(process.argv.slice(2).every(x=>x==='--check'))
  const {version}=await small('package.json')
  assert.match(version,/^\d+\.\d+\.\d+$/)
  const run=(...args)=>execFileSync(process.execPath,args,{windowsHide:true,stdio:'inherit'})
  const source=await checkOutputs(resolve('release'))
  run('scripts/source-archive.mjs','--tag',version,'--check')
  run('scripts/licenses.mjs','--check')
  run('scripts/licenses.mjs','--mobile','--check')
  const {files,checks}=await readPackage()
  assert.equal(checks.version,version)
  const mobile=await small('.cache/build-mobile.json')
  const report=await small('.cache/android/report.json')
  validateApk(report,version,mobile.vendors.map(v=>v.url))
  assert.equal(report.entrySha256,mobile.entrySha256)
  const apk=await input(join('release',report.file),report.apkSha256,report.apkBytes)
  const html=await packedFile(apk,'assets/index.html')
  assert.equal(hash(html),report.entrySha256)
  assert.equal(html.length,report.entryBytes)
  checkMobileFontNotices(html)
  const zip=await input('release/super-slime.zip')
  const code=await input(source)
  checkProjectLicense(await readFile('LICENSE'),files.get('LICENSE'),html,await packedFile(code,'super-slime/LICENSE'))
  console.log('super-slime · Windows '+files.size+' 个包内文件 · Android 签名清单及入口 · 源码标签与许可核验通过')
  for(const [name,body] of [['super-slime.zip',zip],['super-slime.apk',apk],['源码/super-slime-source.zip',code]]){
    console.log(hash(body)+'  '+name)
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{console.error(e);process.exitCode=1})
}
