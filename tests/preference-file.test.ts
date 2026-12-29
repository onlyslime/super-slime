import assert from 'node:assert/strict'
import test from 'node:test'
import {exportPreferences,readPreferences,reviewPreferences,type TransferState} from '../src/shared/preference-file.js'

const tools=['dev.json','pdf.toImages','system.env','pdf.merge','dev.sql'].map(id=>({id,name:id.toUpperCase()}))
const state:TransferState={
  theme:'dark',palette:'ink',favorites:['dev.json','pdf.merge','system.env','dev.json','legacy.unknown','pdf.toImages'],hidden:['pdf.merge']
}
const sample={kind:'super-slime/preferences',version:1,platform:'windows',theme:'dark',palette:'ink',favorites:['dev.json','system.env','pdf.toImages']}
const file=(value:unknown,name='测试 偏好.json')=>new File([JSON.stringify(value)],name)
test('偏好导出只写指定字段，跳过已隐藏、重复和未安装的工具',async()=>{
  const source={...state,output:'D:\\工作 目录',paths:{fd:'D:\\其他'},config:{'dev.json':{body:'私人内容'}},workflows:[{name:'信息'}],history:['公司文档'],tray:true,hotkey:true}
  const text=exportPreferences(source,tools,'windows')
  assert.deepEqual(JSON.parse(text),sample)
  assert.deepEqual(source.favorites,state.favorites)
  const data=await readPreferences(new File(['\ufeff'+text],'褐色 主题.JSON'))
  assert.deepEqual(data,{platform:'windows',theme:'dark',palette:'ink',favorites:sample.favorites})
})
test('偏好导入只追加可用收藏，保留原有顺序，外观可单独应用',async()=>{
  const data=await readPreferences(file({...sample,favorites:[...sample.favorites,'pdf.merge']}))
  const before:TransferState={theme:'light',palette:'classic',favorites:['dev.sql','dev.json'],hidden:['pdf.merge']}
  const dest=tools.filter(t=>t.id!=='system.env')
  const review=reviewPreferences(data,before,dest)
  assert.deepEqual(review.added,[tools[1]])
  assert.equal(review.kept,1)
  assert.equal(review.skipped,2)
  assert.deepEqual(review.merge(false,false),{})
  assert.deepEqual(review.merge(true,false),{favorites:['dev.sql','dev.json','pdf.toImages']})
  assert.deepEqual(review.merge(false,true),{theme:'dark',palette:'ink'})
  const after={...before,...review.merge(true,true)}
  assert.deepEqual(reviewPreferences(data,after,dest).merge(true,true),{})
  assert.deepEqual(before.favorites,['dev.sql','dev.json'])
  const back=await readPreferences(new File([exportPreferences(after,dest,'android')],'移动端.json'))
  assert.equal(back.platform,'android')
  assert.deepEqual(back.favorites,['dev.sql','dev.json','pdf.toImages'])
})
test('偏好文件拒绝额外字段、无效类型、重复项、错误版本和异常文本',async()=>{
  for(const change of [
    {paths:{}},{hidden:[]},{defaults:{}},{platform:'phone'},{theme:'red'},{palette:'blonde'},
    {kind:'super-slime/workflow'},{version:'1'},{version:2},{favorites:null},{favorites:1},{favorites:['a']},
    {favorites:['dev.json','dev.json']},{favorites:['dev.file\n私密']},{favorites:['dev.x','../data/path']},
    {favorites:[true]},{favorites:['x.'+'a'.repeat(79)]},{favorites:[{id:'dev.sql'}]},
    {favorites:Array.from({length:513},(_,i)=>'tool.'+i)},{['__proto__']:{}}
  ])await assert.rejects(readPreferences(file({...sample,...change})))
  for(const bad of [
    file(null),file([]),file(sample,'测试.txt'),new File([],'empty.json'),new File(['{'],'x.json'),
    new File([new Uint8Array([0xff,0x01])],'x.json'),new File([' '.repeat(32769)],'x.json')
  ])await assert.rejects(readPreferences(bad))
})
test('超长的偏好在读盘前取消，不触发 File.arrayBuffer',async()=>{
  let read=false
  await assert.rejects(readPreferences({name:'大 文件.json',size:32769,arrayBuffer:async()=>{read=true}} as unknown as File),/32 KiB/)
  assert.equal(read,false)
})
