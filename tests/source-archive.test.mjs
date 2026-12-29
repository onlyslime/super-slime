// Synthetic text and in-memory ZIPs only. These tests require no Git repository or signing files.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {buffer} from 'node:stream/consumers'
import yazl from 'yazl'
import {checkScreenshot,sourcePath,verifyArchive} from '../scripts/source-archive.mjs'

const commit = 'a'.repeat(40)
const version = '0.10.0'
const leaf = 'docs/licenses/example/LICENSE'
const digest = (alg,data) => createHash(alg).update(data).digest('hex')
async function example({edit,link=false,wrongVersion=false,wrongLicense=false,missing=false} = {}) {
  const zip = new yazl.ZipFile()
  const stream = buffer(zip.outputStream)
  const files = new Map()
  const pkg = JSON.stringify({name:'super-slime',version:wrongVersion ? '0.0.0' : version})
  const notice = 'Example\n'
  const sources = {'example/LICENSE':{bytes:notice.length,sha256:digest('sha256',wrongLicense?'other':notice)}}
  for (const dir of ['', 'docs/','docs/licenses/','docs/licenses/example/']) zip.addEmptyDirectory('super-slime/'+dir)
  for (const [name,text] of Object.entries({
    'package.json':pkg,'package-lock.json':pkg,'Build.cmd':'echo ok\n','docs/中文 说明.md':'测试',
    'docs/licenses/SOURCES.json':JSON.stringify(sources), [leaf]:notice
  })) {
    const data = Buffer.from(text)
    const oid = createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')
    files.set(sourcePath(name),{size:data.length,oid})
    if (missing && name === leaf) continue
    const value = name === 'Build.cmd' ? text.replaceAll('\n','\r\n') : text
    const body = Buffer.from(name === leaf && edit ? edit : value)
    zip.addBuffer(body,'super-slime/'+name,link && name === leaf ? {mode:0o120777} : {})
  }
  zip.end({comment:commit})
  return [await stream, commit, files, version]
}

test('源码路径允许上游声明与实现文件，拒绝私有文件、运行目录和 Windows 异常路径', () => {
  for (const p of ['.npmrc','scripts/build.mjs','android/tools/SignTool.java','src/main/tasks.ts',
    'docs/licenses/.gitattributes','docs/screenshots/windows.png','docs/screenshots/android.png','docs/licenses/pdf/LICENSE_BROTLI','docs/中文 说明.md']) assert.equal(sourcePath(p),p)
  for (const p of ['../a.ts','src/./a.ts','src/a//b.ts','src/../x.ts','/src/x.ts','src/a.txt:stream','src/a\\x.ts',
    'src/NUL.ts','docs/LPT1.txt','docs/a./t.txt','src/hidden /x.ts','docs/\0x.txt','src/.env.test','docs/.cache/a.md',
    'artifacts/a.md','src/DATA/settings.json','src/history.json','docs/keys/r.txt','android/signing/pass.txt',
    'docs/signing.properties','docs/private-key.txt','docs/n.jks','android/key.p12','host/n.pem','release/a.zip',
    'assets/test.apk','docs/screenshot.png','docs/screenshots/tmp.png','scripts/node_modules/a/file.js','src/a.log','docs/r.log.txt','docs/a.crash','tests/tool.exe']) {
    assert.throws(()=>sourcePath(p),Error,p)
  }
})
test('逐个核验标签对象，允许命令脚本使用 Git 声明的 CRLF', async () => {
  assert.equal(await verifyArchive(...await example()),1)
})
test('拒绝漏项、链接、版本漂移、对象变化和上游声明摘要变化', async () => {
  for (const [options,pattern] of [
    [{missing:true},/条目数/],[{link:true},/链接/],[{wrongVersion:true},/版本清单/],
    [{edit:'Changed\n'},/版本标签不同/],[{wrongLicense:true},/许可原文/]
  ]) await assert.rejects(verifyArchive(...await example(options)),pattern)
})
test('拒绝本地文件头与 ZIP 目录不一致和错误的提交记录', async () => {
  const args = await example()
  const pos = args[0].indexOf(Buffer.from('super-slime/package.json'))
  assert(pos>0)
  args[0][pos] ^= 1
  await assert.rejects(verifyArchive(...args),/文件头/)
  const wrong = await example()
  wrong[1]='b'.repeat(40)
  await assert.rejects(verifyArchive(...wrong),/提交/)
})

test('只接收审核路径和无附加信息的应用截图，拒绝拼接数据和截断',async()=>{
  const {readFile}=await import('node:fs/promises')
  for(const platform of ['windows','android'].flatMap(id=>['','-dark','-tools','-files'].map(tag=>id+tag))){
    assert.equal(sourcePath('docs/screenshots/'+platform+'.png'),'docs/screenshots/'+platform+'.png')
    const pic=await readFile(new URL('../docs/screenshots/'+platform+'.png',import.meta.url))
    checkScreenshot(pic)
    for(const damaged of [pic.subarray(1),pic.subarray(0,-12),Buffer.concat([pic,Buffer.from('trailing')])]){
      assert.throws(()=>checkScreenshot(damaged),/PNG/)
    }
  }
})
