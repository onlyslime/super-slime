import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, sep } from 'node:path'
import plugins from '../src/plugins/files/index.js'
import { safeComponent } from '../src/plugins/files/common.js'
import { executeStep } from '../src/main/execution.js'
import { execute } from './harness.js'
import type { Options } from '../src/shared/plugin.js'

const dir = await mkdtemp(join(tmpdir(),'super-slime 文件测试 '))
const input = join(dir,'中文 测试')
const sub = join(input,'层级 1')
const alpha = join(input,'计划 01.txt'), beta = join(sub,'计划 02.txt'), other = join(sub,'数据.csv')
const content = '第一行\nsuper-slime 中文文件\n结束\n'
const payload = Buffer.alloc(2*1024*1024 + 4321,0x71)
const binary = join(dir,'大 数据.bin')
const which = (name:string)=>(process.env.PATH ?? '').split(delimiter).map(d=>join(d,name+'.exe')).find(existsSync)
const fd = which('fd'), rg = which('rg')
const get = (key:string)=>{
  const plugin = plugins.find(p=>p.id==='file.'+key)
  if (!plugin) throw new Error('缺少插件 file.' + key)
  return plugin
}
async function run(key:string, files:string[], options:Options={}, engines:Record<string,string>={}) {
  const out = await mkdtemp(join(dir,'输出 '))
  return execute(get(key), {files,options,engines,dir:out})
}

before(async()=>{
  await mkdir(sub,{recursive:true})
  await writeFile(alpha,content)
  await writeFile(beta,content)
  await writeFile(other,'a,b,c\r\n3,4,5')
  await writeFile(binary,payload)
})
after(async()=>{
  try {
    assert.equal(await readFile(alpha,'utf8'),content)
    assert.equal(await readFile(beta,'utf8'),content)
    assert.deepEqual(await readFile(binary),payload)
  } finally {
    if (dirname(dir) === tmpdir() && basename(dir).startsWith('super-slime 文件测试 ')) {
      await rm(dir,{recursive:true,force:true,maxRetries:5})
    }
  }
})

test('文件 · 查找、全文搜索与无引擎降级',async()=>{
  const names = await run('search',[input],{query:'计划'})
  assert.equal(names.table?.rows.length,2)
  assert.match(names.summary!,/内置/)
  assert.equal((await run('search',[input],{query:'计划',depth:1})).table?.rows.length,1)
  assert.equal((await run('search',[input],{query:'不存在'})).table?.rows.length,0)
  const result = await run('grep',[input],{query:'super-slime'})
  assert.equal(result.table?.rows.length,2)
  assert.equal(result.table?.rows[0][1],2)
  assert.equal(result.table?.rows[0][2],'super-slime 中文文件')
  assert.equal((await run('grep',[input],{query:'SUPER-SLIME',matchCase:true})).table?.rows.length,0)
  assert.equal((await run('grep',[input],{query:'super-slime',matchCase:true})).table?.rows.length,2)
  assert.equal((await run('grep',[input],{query:'中文文件',limit:1})).table?.rows.length,1)
  await assert.rejects(run('grep',[input],{query:'super',engine:'cli'}),/缺少组件/)
  await assert.rejects(run('search',[input],{query:'super',engine:'cli'}),/缺少组件/)
  await assert.rejects(run('search',[input],{query:'\n'}),/关键词/)
  const encoding = join(dir,'编码')
  await mkdir(encoding)
  await writeFile(join(encoding,'UTF16.txt'),Buffer.from('\ufeff测试 UTF16','utf16le'))
  await writeFile(join(encoding,'二进制.bin'),Buffer.from('\0测试'))
  assert.equal((await run('grep',[encoding],{query:'测试'})).table?.rows.length,1)
})

test('文件 · 使用真实 fd 按文件名加速搜索',{skip:!fd},async()=>{
  const result = await run('search',[input],{query:'计划',engine:'cli'},{fd:fd!})
  assert.equal(result.table?.rows.length,2)
  assert.match(result.summary!,/fd/)
  assert.equal((await run('search',[input],{query:'计划',limit:1},{fd:fd!})).table?.rows.length,1)
})
test('文件 · 使用真实 ripgrep 查找中文与无匹配退出码',{skip:!rg},async()=>{
  const result = await run('grep',[input],{query:'中文文件',engine:'cli'},{rg:rg!})
  assert.equal(result.table?.rows.length,2)
  assert.equal(result.table?.rows[0][1],2)
  assert.equal((await run('grep',[input],{query:'中文文件',limit:1},{rg:rg!})).table?.rows.length,1)
  assert.equal((await run('grep',[input],{query:'确实不存在'},{rg:rg!})).table?.rows.length,0)
})

test('文件 · 模糊匹配、目录树、大小排名与空间汇总',async()=>{
  const a = await run('similar',[input],{query:'计划 01.txt'})
  assert.equal(a.table?.rows[0][0],basename(alpha))
  assert.equal(a.table?.rows[0][1],'100%')
  const tree = (await run('tree',[input],{sizes:true})).text!
  assert.match(tree,/层级 1\//)
  assert.match(tree,/计划 02\.txt\s+\(\d+ B\)/)
  const folders = (await run('tree',[input],{folders:true})).text!
  assert.ok(!folders.includes('.txt') && folders.includes('层级 1'))
  const big = await run('large',[input])
  assert.equal(big.table?.rows.length,3)
  assert.equal(big.table?.rows[0][2],Buffer.byteLength(content))
  assert.equal((await run('large',[input],{minMiB:1})).table?.rows.length,0)
  const space = await run('space',[input])
  assert.equal(space.table?.rows.length,2)
  assert.equal(space.table?.rows[0][0],'层级 1'+sep)
  assert.equal(space.table?.rows[0][1],2)
  assert.equal(space.table?.rows[0][3],Buffer.byteLength(content)+(await stat(other)).size)
})

test('文件 · 参考短文本按词语重合度查找相近版本',async()=>{
  const area = join(dir,'文本相似')
  await mkdir(area)
  const ref = join(area,'原稿.txt')
  const body = '项目今天完成本地运行测试，明天整理中文文档并验证安装包。'
  await writeFile(ref,body)
  await writeFile(join(area,'先前版本.txt'),body.replace('今天','昨天'))
  await writeFile(join(area,'重命名.txt'),body)
  await writeFile(join(area,'无关.txt'),'群山与海洋')
  const result = await run('similar',[area],{mode:'text',reference:ref})
  assert.equal(result.table?.rows.length,2)
  assert.equal(result.table?.rows[0][0],'重命名.txt')
  assert.equal(result.table?.rows[0][1],'100.0%')
  assert.equal(result.table?.rows[1][0],'先前版本.txt')
  await assert.rejects(run('similar',[area],{mode:'text',reference:binary}),/64 KiB/)
})

test('文件 · 递归扫描不进入目录链接',{skip:process.platform!=='win32'},async()=>{
  const area = join(dir,'只读扫描')
  await mkdir(area)
  await symlink(input,join(area,'外部目录'),'junction')
  const found = await run('tree',[area])
  assert.ok(!found.text?.includes('计划'))
  assert.match(found.summary!,/跳过 1/)
  await assert.rejects(run('search',[join(area,'外部目录')],{query:'计划'}),/链接/)
  await assert.rejects(run('zip',[area]),/链接/)
  if (fd) assert.equal((await run('search',[area],{query:'计划'},{fd})).table?.rows.length,0)
  if (rg) assert.equal((await run('grep',[area],{query:'super-slime'},{rg})).table?.rows.length,0)
})

test('文件 · 重复文件与摘要对照',async()=>{
  const h = createHash('sha256').update(content).digest('hex')
  const d = await run('duplicates',[input])
  assert.equal(d.table?.rows.length,2)
  assert.equal(d.table?.rows[0][4],h)
  const result = await run('hash',[alpha,beta],{expected:h+'\n'+'a'.repeat(64)})
  assert.equal(result.table?.rows[0][3],'一致')
  assert.equal(result.table?.rows[1][3],'不一致')
  for(const algorithm of ['sha512','md5']) {
    const actual = await run('hash',[alpha],{algorithm})
    assert.equal(actual.table?.rows[0][2],createHash(algorithm).update(content).digest('hex'))
  }
  await assert.rejects(run('hash',[alpha],{expected:'123'}),/摘要/)
})

test('文件 · 预览和批量改名均不改动原件，自动解决重名',async()=>{
  const preview = await run('rename',[alpha,beta],{pattern:'{n}_{name}',find:'计划',replace:'方案',start:8,preview:true})
  assert.equal(preview.table?.rows[1][1],'009_方案 02.txt')
  assert.ok(!preview.files?.length)
  const copy = await run('rename',[alpha,beta],{pattern:'同名'})
  assert.deepEqual(copy.files?.map(f=>basename(f)),['同名.txt','同名 (2).txt'])
  assert.equal(await readFile(copy.files![1],'utf8'),content)
  await assert.rejects(run('rename',[alpha],{pattern:'../错误'}),/文件名/)
  await assert.rejects(run('rename',[alpha],{pattern:'nul'}),/文件名/)
  await assert.rejects(run('rename',[alpha],{pattern:'{wrong}'}),/模板/)
  for (const name of ['..','../f','x\\y','C:abc','LPT1.txt','nul','file.','x:y','a/../b','']) {
    assert.throws(()=>safeComponent(name),/文件名/)
  }
})

test('文件 · 副本分类和同名源文件',async()=>{
  const same = join(dir,basename(alpha))
  await writeFile(same,'另一个内容')
  const result = await run('classify',[alpha,beta,other,same])
  const folder = join(result.files![0],'文档')
  assert.equal((await readdir(folder)).length,4)
  assert.equal(await readFile(join(folder,'计划 01 (2).txt'),'utf8'),'另一个内容')
  const byExt = await run('classify',[alpha,other],{mode:'extension',preview:true})
  assert.equal(byExt.table?.rows[1][1],'格式_csv')
  const byMonth = await run('classify',[alpha],{mode:'month',preview:true})
  assert.match(String(byMonth.table?.rows[0][1]),/^\d{4}-\d{2}$/)
})

test('文件 · 分片乱序还原、缺片校验与按序拼接',async()=>{
  const split = (await run('split',[binary],{partMiB:1})).files!
  assert.equal(split.length,3)
  assert.equal((await stat(split[2])).size,4321)
  const rebuilt = (await run('merge',split.slice().reverse())).files![0]
  assert.equal(basename(rebuilt),basename(binary))
  assert.deepEqual(await readFile(rebuilt),payload)
  await assert.rejects(run('merge',split.slice(1)),/缺失/)
  await assert.rejects(run('merge',split.slice(0,-1)),/缺失/)
  const old=[join(dir,'手机 内容.txt.001'),join(dir,'手机 内容.txt.002')]
  await writeFile(old[0],'中文')
  await writeFile(old[1],' 资料')
  const restored=await run('merge',old.slice().reverse())
  assert.equal(await readFile(restored.files![0],'utf8'),'中文 资料')
  assert.match(restored.summary!,/未记录总数/)
  await assert.rejects(run('merge',[old[0],alpha]),/混入/)
  const broken=join(dir,basename(split[1]))
  await writeFile(broken,'变短的中间片')
  await assert.rejects(run('merge',[split[0],broken,split[2]]),/大小异常/)
  await assert.rejects(run('merge',[split[0],split[1],split[1]]),/重复/)
  await assert.rejects(run('split',[binary],{partMiB:1.5}),/整数/)
  const joinFiles = await run('merge',[other,alpha],{mode:'raw',name:'合并.txt'})
  assert.equal(await readFile(joinFiles.files![0],'utf8'),(await readFile(other,'utf8'))+content)
})

test('文件 · ZIP 目录往返、内容校验、限额及损坏输入',async()=>{
  const result = await run('zip',[input,binary])
  assert.equal(result.files?.length,1)
  const zip = result.files![0]
  const root = (await run('unzip',[zip])).files![0]
  assert.equal(await readFile(join(root,basename(input),'层级 1',basename(beta)),'utf8'),content)
  assert.deepEqual(await readFile(join(root,basename(binary))),payload)
  await assert.rejects(run('unzip',[zip],{maxMiB:1}),/体积/)
  const stored = (await run('zip',[alpha],{level:'0'})).files![0]
  const damaged = join(dir,'损坏 压缩包.zip')
  const b = await readFile(stored)
  const offset = b.indexOf(Buffer.from(content))
  assert.ok(offset>=0)
  b[offset] ^= 1
  await writeFile(damaged,b)
  await assert.rejects(run('unzip',[damaged]),/校验失败/)
  await writeFile(damaged,'invalid zip')
  await assert.rejects(run('unzip',[damaged]),/ZIP/)
  await assert.rejects(run('unzip',[alpha]),/不支持/)
})

test('文件 · 已取消任务拒绝执行、源文件和错误目录检查',async()=>{
  const c = new AbortController()
  c.abort()
  await assert.rejects(execute(get('hash'),{files:[binary],dir},c.signal),/abort/i)
  await assert.rejects(run('tree',[binary]),/文件夹/)
  await assert.rejects(run('hash',[join(dir,'不存在')]),/找不到/)
})

test('文件 · 流式处理中途取消后释放句柄和未完成副本',async()=>{
  for (const key of ['hash','merge','zip']) {
    const abort = new AbortController()
    const out = await mkdtemp(join(dir,'中途停止 '))
    const files = key==='merge' ? [binary,alpha] : [binary]
    await assert.rejects(executeStep(get(key),{files},out,out,{
      signal:abort.signal,log(){},progress(){abort.abort()}
    }),/abort|取消/i)
    assert.deepEqual(await readdir(out),[],'不应遗留已取消的输出文件')
  }
})

test('文件 · 批量解压与多层空文件夹完整保留',async()=>{
  const root = join(dir,'空目录归档')
  await mkdir(join(root,'目录层','无文件'),{recursive:true})
  await writeFile(join(root,'空白.txt'),'')
  const first = (await run('zip',[root])).files![0]
  const second = (await run('zip',[beta])).files![0]
  const dirs = (await run('unzip',[first,second])).files!
  assert.equal(dirs.length,2)
  assert.ok((await stat(join(dirs[0],basename(root),'目录层','无文件'))).isDirectory())
  assert.equal((await stat(join(dirs[0],basename(root),'空白.txt'))).size,0)
  assert.equal(await readFile(join(dirs[1],basename(beta)),'utf8'),content)
})
