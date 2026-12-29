import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {buffer} from 'node:stream/consumers'
import yazl from 'yazl'
import {input,packedFile,checkOutputs,validateApk,checkProjectLicense} from '../scripts/delivery.mjs'

const sum=b=>createHash('sha256').update(b).digest('hex')
async function fixture(t){
  const base=resolve(tmpdir())
  const dir=await mkdtemp(join(base,'super-slime 交付自测-'))
  t.after(async()=>{
    const fs=await import('node:fs/promises')
    assert.equal(resolve(dir,'..'),base)
    assert((await fs.lstat(dir)).isDirectory())
    assert(dir.startsWith(join(base,'super-slime 交付自测-')))
    await fs.rm(dir,{recursive:true})
  })
  return dir
}
test('交付只使用摘要和长度一致的原始文件，打包内清单不可缺失或重复',async t=>{
  const dir=await fixture(t)
  const data=Buffer.from('测试')
  const z=new yazl.ZipFile()
  for(const k of ['once','twice','twice'])z.addBuffer(data,k)
  z.end()
  const b=await buffer(z.outputStream)
  const path=join(dir,'input.zip')
  await writeFile(path,b)
  await writeFile(path+'.sha256',sum(b)+'  input.zip\n')
  assert.deepEqual(await input(path,sum(b),b.length),b)
  await assert.rejects(input(path,sum(data)))
  await assert.rejects(input(path,sum(b),b.length+2))
  assert.deepEqual(await packedFile(b,'once'),data)
  await assert.rejects(packedFile(b,'missing'),/不存在/)
  await assert.rejects(packedFile(b,'twice'),/重复/)
  await assert.rejects(packedFile(b,'once',1),/超限/)
  await writeFile(path+'.sha256',sum(b)+'  other.zip\n')
  await assert.rejects(input(path),/摘要/)
})
test('交付目录仅包含单个 Windows ZIP、APK、源码和摘要，不读取本地工作目录',async t=>{
  const out=await fixture(t)
  await mkdir(join(out,'源码'))
  for(const path of ['super-slime.zip','super-slime.apk','源码/super-slime-source.zip']){
    const target=join(out,path)
    await writeFile(target,'内容')
    await writeFile(target+'.sha256',sum('内容')+'  '+path.split('/').at(-1)+'\n')
  }
  const source=join(out,'源码','super-slime-source.zip')
  assert.equal(await checkOutputs(out),source)
  const data=join(out,'super-slime','Data')
  await mkdir(data,{recursive:true})
  await writeFile(join(data,'settings.json'),'private')
  assert.equal(await checkOutputs(out),source)
  await writeFile(join(out,'old.zip'),'unknown')
  await assert.rejects(checkOutputs(out),/多余/)
  assert.equal(await readFile(join(out,'old.zip'),'utf8'),'unknown')
  assert.equal(await readFile(join(data,'settings.json'),'utf8'),'private')
})
test('Android 包名、权限、入口、组件来源和签名方案一致',()=>{
  const urls=['https://example.org/a','https://example.org/b']
  const expected={file:'super-slime.apk',applicationId:'app.superslime.toolbox.shell',versionName:'9.8.7',crcVerified:true,cspScripts:1,
    permissions:['android.permission.INTERNET'],verifiedSignatures:['v1','v2','v3'],signerCertificateSha256:'f'.repeat(64),entrySha256:'e'.repeat(64),apkSha256:'d'.repeat(64),allowedPackUrls:urls}
  validateApk(expected,'9.8.7',[...urls].reverse())
  for(const patch of [{applicationId:'other'},{file:'other.apk'},{verifiedSignatures:['v1']},{permissions:[]},
    {versionName:'unknown'},{crcVerified:false},{cspScripts:2},{entrySha256:''},{allowedPackUrls:['a']}])
    assert.throws(()=>validateApk({...expected,...patch},'9.8.7',urls))
})

test('三个归档必须保留项目许可原文，Android 可从许可页查看全文',async()=>{
  const original=await readFile(new URL('../LICENSE',import.meta.url))
  const escaped=original.toString().replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const page=Buffer.from('<div hidden id="notices">'+escaped+'</div>')
  checkProjectLicense(original,original,page,original)
  const cut=original.subarray(0,60)
  assert.throws(()=>checkProjectLicense(original,cut,page,original),/Windows/)
  assert.throws(()=>checkProjectLicense(original,original,page,cut),/源码包/)
  assert.throws(()=>checkProjectLicense(original,original,original,original),/Android/)
  assert.throws(()=>checkProjectLicense(original,original,Buffer.from('<div hidden id="notices">'+cut+'</div>'),original),/Android/)
})
