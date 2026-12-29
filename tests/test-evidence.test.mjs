import assert from 'node:assert/strict'
import {test} from 'node:test'
import {matchCases,passedTests} from '../scripts/test-evidence.mjs'

const titles=['按页回读','两个分片还原完整原件']
const fixture=['✔ 按页回读 (10.11ms)','✔ 两个分片还原完整原件 (0.3ms)','ℹ tests 2','ℹ pass 2','ℹ fail 0','ℹ cancelled 0','ℹ skipped 0','ℹ todo 0'].join('\r\n')
const source=async()=>titles.map(t=>"test('"+t+"',()=>{})").join('\n')
const tools=[{id:'paper.read'},{id:'parts.join'}]
const rows=tools.map(({id},i)=>({ids:[id],titles:[titles[i]],file:'tests/example.test.ts',scope:'测试样本'}))
test('证据索引要求本轮输出完整，拒绝跳过、失败、重复标题和旧记录拼接',()=>{
  assert.deepEqual([...passedTests(fixture)],titles)
  for(const change of ['fail','cancelled','skipped','todo']){
    assert.throws(()=>passedTests(fixture.replace(change+' 0',change+' 1')))
  }
  assert.throws(()=>passedTests(fixture.split('\n').slice(1).join('\n')))
  assert.throws(()=>passedTests(fixture+'\n'+fixture))
  assert.throws(()=>passedTests(fixture.replace(titles[1],titles[0])))
})
test('证据索引拒绝孤立工具、重复 ID、跨平台误配、标题缺失和非通过项',async()=>{
  const check=(map,log=fixture)=>matchCases(tools,map,'windows',passedTests(log),source)
  assert.equal((await check(rows)).size,2)
  await assert.rejects(check(rows.slice(1)))
  await assert.rejects(check([rows[0],rows[0]]))
  await assert.rejects(check([{...rows[0],file:'tests/mobile-files.test.mjs'},rows[1]]))
  await assert.rejects(check([{...rows[0],titles:['未实际测试']},rows[1]]))
  await assert.rejects(check(rows,fixture.replace(titles[0],'其他测试')))
})
