import {copyFile,mkdir,mkdtemp,readFile,stat,rm,readdir,writeFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {checkDocs} from './check-docs.mjs'
import {deploy,readPackage} from './ready.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
process.chdir(root)
const {files,checks}=await readPackage()
const sha=data=>createHash('sha256').update(data).digest('hex')
assert.ok(!files.has('按需版.txt')&&!files.has('模块仓库.txt'))
const library=JSON.parse(files.get('main/library.json'))
const remote=Object.values(library.parts).filter(p=>p.remote)
assert.ok(remote.length>0)
for(const part of remote)assert.ok(!files.has('modules/'+part.key+'.ssm'))
assert.deepEqual(Object.keys(library.initial).sort(),JSON.parse(files.get('main/tools.json')).tools.map(t=>t.id).sort())
const dir=await mkdtemp(join(tmpdir(),'super-slime 解压验收 '))
console.log('隔离目录',dir)

async function exerciseDeployment(){
  // Prepare an independent workspace. Never write to the installed copy.
  const work=join(dir,'模拟 升级')
  for(const name of ['package.json','.cache/windows.json','release/super-slime.zip','release/super-slime.zip.sha256']){
    const target=join(work,name)
    await mkdir(dirname(target),{recursive:true})
    await copyFile(resolve(name),target)
  }
  const {home,status}=await deploy(work,{check:true})
  assert.equal(status,'install')
  assert.ok(!existsSync(home))
  assert.equal((await deploy(work)).status,'installed')
  assert.equal((await deploy(work)).status,'current')
  const profile=join(home,'Data','settings.json'),extra=join(home,'web','个人 笔记.txt')
  await mkdir(dirname(profile))
  await writeFile(profile,'{"theme":"dark"}',{flag:'wx'})
  await writeFile(extra,'保留',{flag:'wx'})
  const inode=async path=>(await stat(path,{bigint:true})).ino
  const before=await Promise.all([profile,extra].map(inode))
  const checksum=join(home,'checksums.json')
  const legacy='按需版.txt'
  const old=structuredClone(checks)
  await writeFile(join(home,legacy),'旧说明',{flag:'wx'})
  await writeFile(join(home,'使用说明.txt'),'旧正文')
  old.files[legacy]=sha('旧说明')
  old.files['使用说明.txt']=sha('旧正文')
  await writeFile(checksum,JSON.stringify(old))
  assert.equal((await deploy(work,{check:true})).status,'upgrade')
  const upgrade=await deploy(work)
  assert.equal(upgrade.status,'updated')
  assert.equal((await deploy(work)).status,'current')
  assert.equal(await readFile(join(upgrade.backup,'使用说明.txt'),'utf8'),'旧正文')
  assert.equal(await readFile(join(upgrade.backup,legacy),'utf8'),'旧说明')
  assert.ok(!existsSync(join(home,legacy)))
  assert.ok(!existsSync(join(upgrade.backup,'Data')))
  assert.ok(!existsSync(join(upgrade.backup,'web','个人 笔记.txt')))
  assert.equal(await readFile(profile,'utf8'),'{"theme":"dark"}')
  assert.equal(await readFile(extra,'utf8'),'保留')
  assert.deepEqual(await Promise.all([profile,extra].map(inode)),before)
  const conflicting=structuredClone(checks)
  delete conflicting.files['docs/windows.md']
  await writeFile(checksum,JSON.stringify(conflicting))
  await assert.rejects(deploy(work),/已有其他文件/)
  conflicting.files['Data/settings.json']=sha(await readFile(profile))
  await writeFile(checksum,JSON.stringify(conflicting))
  await assert.rejects(deploy(work),/非程序文件/)
  await writeFile(checksum,files.get('checksums.json'))
  await writeFile(join(home,'使用说明.txt'),'自行修改过的文件')
  await assert.rejects(deploy(work),/程序文件已修改/)
  assert.equal(await readFile(join(home,'使用说明.txt'),'utf8'),'自行修改过的文件')
  console.log('首次安装、重复运行、升级备份、保留 Data 与额外文件、拒绝覆盖冲突通过')
}

let ok=false
try{
  execFileSync('tar.exe',['-xf',resolve('release/super-slime.zip'),'-C',dir],{windowsHide:true})
  const home=join(dir,'super-slime')
  const all=await readdir(home,{recursive:true,withFileTypes:true})
  assert.ok(!all.some(e=>e.isSymbolicLink()))
  assert.equal(all.filter(e=>e.isFile()).length,files.size)
  for(const [name,bytes] of files)assert.equal(sha(await readFile(join(home,name))),sha(bytes),name)
  await checkDocs(home,true)
  console.log('super-slime.zip · '+files.size+' 个文件哈希通过 · '+remote.length+' 个远程组件未预装')
  await exerciseDeployment()
  if(!process.argv.includes('--verify-only')){
    const full=process.argv.includes('--full')
    const env={...process.env,NODE_PATH:'',NODE_OPTIONS:''}
    const opts={windowsHide:true,env,stdio:'inherit',timeout:360000}
    execFileSync(process.execPath,['scripts/ui-test.mjs',join(home,'super-slime.exe'),'package-'+checks.version,
      '--science','--preparation',...(full?['--full']:[])],opts)
    if(full)execFileSync(process.execPath,['scripts/service-test.mjs',home],{...opts,timeout:600000})
  }
  ok=true
}finally{
  if(ok&&dirname(resolve(dir))===resolve(tmpdir())&&dir.startsWith(join(tmpdir(),'super-slime 解压验收 '))){
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:500})
  }
  if(!ok)console.error('已保留失败环境',dir)
}
