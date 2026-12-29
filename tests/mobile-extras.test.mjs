import {test,before,after} from 'node:test'
import {strict as assert} from 'node:assert'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

let browser,page
const requests=[],errors=[]
before(async()=>{
  const edge=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
    .filter(Boolean).map(root=>join(root,'Microsoft/Edge/Application/msedge.exe'))].find(f=>f&&existsSync(f))
  assert.ok(edge,'需要 Edge 或 SUPER_SLIME_TEST_EDGE')
  const {outputFiles}=await build({
    entryPoints:['mobile/plugins/extras.ts'],platform:'browser',bundle:true,minify:true,format:'iife',globalName:'Extras',write:false
  })
  browser=await chromium.launch({executablePath:edge,headless:true})
  page=await browser.newPage({isMobile:true,hasTouch:true,locale:'zh-CN',offline:true,timezoneId:'America/New_York'})
  page.on('request',request=>requests.push(request.url()))
  page.on('pageerror',error=>errors.push(error.message))
  await page.addScriptTag({content:outputFiles[0].text})
})
after(async()=>{
  await browser?.close()
  assert.deepEqual(errors,[])
  assert.deepEqual(requests,[])
})
const run=(id,options={},text='')=>page.evaluate(({id,options,text})=>{
  const tool=Extras.default.find(t=>t.id===id)
  const initial=Object.fromEntries(tool.fields.map(f=>[f.key,f.default]))
  return tool.run({options:{...initial,...options},text})
},{id,options,text})

test('other.draw · 手机抽签保留唯一名单，分组均衡，打乱也可保留重复，处理 100000 行',async()=>{
  const members=['南 山','小鱼','Sun','豆豆','☀️','豆豆']
  const lines=members.join('\r\n')+'\n   '
  const group=await run('other.draw',{mode:'group',groups:3},lines)
  const lists=group.text.split('\n\n').map(g=>g.split('\n').slice(1))
  assert.deepEqual(lists.map(g=>g.length),[2,2,1])
  assert.deepEqual(lists.flat().sort(),[...new Set(members)].sort())
  const all=await run('other.draw',{mode:'shuffle',unique:false},lines)
  assert.deepEqual(all.text.split('\n').sort(),[...members].sort())
  const long=Array.from({length:100000},(_,i)=>'成员 '+i).join('\n')
  const drawn=(await run('other.draw',{mode:'draw',count:1200},long)).text.split('\n')
  assert.equal(new Set(drawn).size,1200)
  assert.ok(drawn.every(name=>/^成员 \d{1,5}$/.test(name)))
  await assert.rejects(run('other.draw',{mode:'draw',count:6},lines),/数量/)
  await assert.rejects(run('other.draw',{},long+'\n多出一行'),/100000/)
})
test('other.dates · 手机日期计算跨闰日和夏令时，周末、逆序、无效日期与范围限制',async()=>{
  const from=(start,days)=>run('other.dates',{mode:'shift',start,days})
  assert.match((await from('2024-02-28',1)).summary,/2024-02-29  周四/)
  assert.match((await from('2024-03-11',-1)).summary,/2024-03-10  周日 · 向前/)
  for(const [start,end] of [['2024-03-08','2024-03-12'],['2024-03-12','2024-03-08']]){
    const days=await run('other.dates',{mode:'diff',start,end})
    assert.deepEqual(days.table.rows.slice(2).map(r=>r[1]),[4,2,2])
  }
  await assert.rejects(from('2023-02-29',1),/不存在/)
  await assert.rejects(from('9999-12-31',1),/超出/)
  await assert.rejects(from('1000-01-01',-1),/超出/)
})
