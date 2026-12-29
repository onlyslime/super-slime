import {execFileSync} from 'node:child_process'
import {mkdir,mkdtemp,readFile,writeFile,rm,rename,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {readPackage} from './ready.mjs'

const live=process.argv.includes('--live')
const compact=process.argv.includes('--7z')
const {checks:{version}}=await readPackage()
const spec=JSON.parse(await readFile('host/runtime.json'))
const dir=await mkdtemp(join(tmpdir(),'super-slime 缺失环境 '))
const data=join(dir,'数据 目录')
const exe=join(dir,'super-slime','super-slime.exe')
const folder=join(data,'离线 缓存')
const sha=b=>createHash('sha256').update(b).digest('hex')
let ok=false
try{
  execFileSync('tar.exe',['-xf',resolve('release/super-slime.zip'),'-C',dir],{windowsHide:true})
  await mkdir(folder,{recursive:true})
  await writeFile(join(data,'settings.json'),JSON.stringify({engineFolder:folder,output:join(data,'本地 结果')}))
  await writeFile(join(data,'验证 文本.txt'),'slime')
  const zip=join(folder,spec.name+(compact?'.7z':'.zip'))
  if(!live)await writeFile(zip,'invalid-file')
  const label='runtime-'+(live?'live':compact?'seven':'local')+'-'+version
  for(const repeat of [false,true]){
    const args=['scripts/ui-test.mjs',exe,label+(repeat?'-reopen':''),'--bare',...(repeat?['--reopen']:[]),...(live?['--live']:[]),...(compact?['--7z']:[])]
    execFileSync(process.execPath,args,{stdio:'inherit',windowsHide:true,timeout:1050000,env:{...process.env,
      SUPER_SLIME_RUNTIME_TEST_DATA:data,NODE_PATH:'',NODE_OPTIONS:'',PATH:process.env.SystemRoot+'\\System32;'+process.env.SystemRoot}})
    for(const file of ['node.exe','LICENSE'])assert.equal(sha(await readFile(join(data,'runtime',spec.name,file))),spec[file])
    assert.deepEqual(await readdir(join(data,'runtime')),[spec.name])
    assert.deepEqual((await readdir(join(data,'runtime',spec.name))).sort(),['LICENSE','node.exe'])
    if(!live&&!repeat)await rename(zip,zip+'.offline')
  }
  ok=true
  console.log('缺失运行时的窗口启动、按需准备、校验与再次离线启动通过')
}finally{
  if(ok&&dirname(dir)===resolve(tmpdir())&&dir.startsWith(join(tmpdir(),'super-slime 缺失环境 ')))
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:600})
  else if(!ok)console.error('保留运行环境样本',dir)
}
