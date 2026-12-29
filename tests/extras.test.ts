import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execute} from './harness.js'
import tools from '../src/plugins/extras/index.js'
import type {Options} from '../src/shared/plugin.js'
import {sampler} from '../src/main/resources.js'

async function tool(id:string,options:Options={},text=''){
  const dir=await mkdtemp(join(tmpdir(),'super-slime 小工具 '))
  try{return await execute(tools.find(t=>t.id===id)!,{dir,text,options})}
  finally{await rm(dir,{force:true,recursive:true})}
}

test('资源占用实测在合法范围，内存和处理器快照可复核',async()=>{
  const read=sampler()
  const res=await tool('system.monitor')
  assert.equal(res.table!.rows.length,2)
  for(const row of res.table!.rows)assert.match(String(row[1]),/^(?:100|\d{1,2})%$/)
  const {total,free,cpu,cores}=read()
  assert.ok(total>=free&&free>0&&cpu>=0&&cpu<=100&&cores>=1)
})
test('剪贴板只整理显式输入，不访问系统内容',async()=>{
  const clean=async(mode:string,text:string)=>(await tool('system.clipboard',{mode},text)).text
  assert.equal(await clean('plain','  🧊\t字 '),'  🧊\t字 ')
  assert.equal(await clean('clean',' 你\t好 \n test  ok  '),'你 好\ntest ok')
  assert.equal(await clean('quote','one\r\ntwo'),'> one\n> two')
  assert.equal(await clean('join','中文\n示例\n\nhello\nworld'),'中文示例\n\nhello world')
  assert.equal(await clean('upper','SaMple 文字'),'SAMPLE 文字')
  assert.equal(await clean('lower','SaMple 文字'),'sample 文字')
  await assert.rejects(clean('plain','1'.repeat(2000001)),/200 万/)
})
test('抽签、打乱和分组保留有效名单，无意外重复',async()=>{
  const text='甲\n乙\n丙\n丁\n丁\n戊\n'
  const draw=async(options:Options)=>(await tool('other.draw',options,text)).text!
  const chosen=await draw({count:5})
  assert.equal(new Set(chosen.split('\n')).size,5)
  assert.equal((await draw({mode:'shuffle',unique:false})).split('\n').length,6)
  const groups=(await draw({mode:'group',groups:2})).split('\n\n')
  assert.deepEqual(groups.map(group=>group.split('\n').length-1),[3,2])
  await assert.rejects(draw({count:6}),/数量/)
  await assert.rejects(draw({groups:0,mode:'group'}),/分组数量/)
})
test('日期计算跨闰年、跨周末、逆向与异常输入',async()=>{
  const start='2024-02-28'
  const diff=async(end:string)=>(await tool('other.dates',{mode:'diff',start,end})).table!.rows
  assert.deepEqual((await diff('2024-03-06')).slice(2).map(r=>r[1]),[7,5,2])
  assert.deepEqual((await diff('2024-02-25')).slice(2).map(r=>r[1]),[3,2,1])
  assert.match((await tool('other.dates',{start,days:1})).summary!,/^2024-02-29/)
  assert.match((await tool('other.dates',{start,days:-1})).summary!,/^2024-02-27/)
  await assert.rejects(diff('2023-02-29'),/不存在/)
  await assert.rejects(diff('Invalid'),/格式/)
})
