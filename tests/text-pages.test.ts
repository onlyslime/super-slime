import test from 'node:test'
import assert from 'node:assert/strict'
import {previewLines,previewUnits,textPages} from '../src/shared/text-pages.js'

function check(text:string){
  const points=textPages(text)
  assert.equal(points[0],0)
  assert.ok(points.length>0)
  const parts=points.map((n,i)=>{
    if(i>0)assert.ok(n>points[i-1]&&n<text.length)
    const part=text.slice(n,points[i+1])
    assert.ok(part.length<=previewUnits)
    assert.ok((part.match(/\r\n?|\n|\u2028|\u2029/g)??[]).length<=previewLines)
    assert.ok(part.isWellFormed())
    if(i>0)assert.notEqual(text.slice(n-1,n+1),'\r\n')
    return part
  })
  assert.equal(parts.join(''),text)
  return parts
}
test('短文本保持单页，混用不同换行符逐字回读，结尾不增加空页',()=>{
  for(const s of ['','中文 🧋','a\n'.repeat(previewLines),'a'.repeat(previewUnits),'⌘\r\n'.repeat(2000)])assert.deepEqual(check(s),[s])
  const many='α\r\n乙\r丙\n丁\u2028戊\u2029'.repeat(3000)
  const p=check(many)
  assert.equal(p.length,4)
  assert.ok(p[0].endsWith('戊\u2029'))
})
test('超长一行、组合符、表情、旗帜和 CRLF 不在字符中间分页',()=>{
  const lead='a'.repeat(previewUnits-1)
  for(const t of ['🍵','e\u0301','🇨🇳','\r\n','👩‍🚒','👩🏽‍💻']){
    const p=check(lead+t+'尾')
    assert.equal(p[1],t+'尾')
  }
  const many=check('🖥️'.repeat(50000))
  assert.ok(many.every(x=>x.endsWith('🖥️')))
  assert.ok(check('a'+'\u0301'.repeat(previewUnits+20)).length>1)
})
test('20 万行保留全文，页间优先按完整行切分',()=>{
  const rows=Array.from({length:200000},(_,i)=>'报告 '+i).join('\n')
  const parts=check(rows)
  assert.equal(parts.length,50)
  assert.ok(parts[0].endsWith('报告 3999\n'))
  assert.ok(parts[49].startsWith('报告 196000\n'))
  assert.ok(parts.at(-1)?.endsWith('报告 199999'))
})
