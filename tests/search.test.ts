import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeToolSearch} from '../src/shared/search.js'

const tools=[
  {id:'image.resize',name:'图片缩放',keywords:['resize'],description:'图片压缩前可调整宽高',extensions:['png','jpg']},
  {id:'video.compress',name:'视频压缩',keywords:['compress'],description:'编码和体积',extensions:['mp4']},
  {id:'image.compress',name:'图片压缩',keywords:['compress','瘦身'],description:'压缩率',extensions:['png','jpg']},
  {id:'pdf.merge',name:'PDF 合并',keywords:['combine'],description:'从一组文档生成副本',extensions:['pdf']},
  {id:'dev.json',name:'JSON 格式化',keywords:['pretty','json'],description:'压缩'},
  {id:'image.clean',name:'清除图片元数据',description:'只保留像素'},
  {id:'dev.convert',name:'数据格式转换',keywords:['csv','xml','json'],description:'转换'}
]
const index=makeToolSearch(tools,{
  'image.compress':['tupianyasuo','tpys'],'image.resize':['tupiansuofang','tpsf'],
  'image.clean':['qingchutupianyuanshuju','qctpysj'],'video.compress':['shipinyasuo','spys'],'pdf.merge':['pdfhebing','pdfhb']
})
const ids=(q:string)=>index(q).map(t=>t.id)
test('搜索中英文、拼音和缩写时精确结果不混入模糊项或说明文字',()=>{
  for(const query of ['tupianyasuo','TPYS','图片 压缩','图片压缩','瘦身','image.compress','Image Compress','compress image','压缩 图片']){
    assert.deepEqual(ids(query),['image.compress'],query)
  }
  assert.deepEqual(ids('ＰＤＦ　合并'),['pdf.merge'])
  assert.deepEqual(ids('JSON'),['dev.json','dev.convert'])
  assert.deepEqual(ids('压缩'),['video.compress','image.compress'])
  assert.deepEqual(ids('.PNG'),['image.resize','image.compress'])
  assert.deepEqual(ids('.noFormat'),[])
  assert.deepEqual(ids('.JSON'),['dev.json','dev.convert'])
  assert.equal(index('  '),tools)
})
test('搜索保留说明文字和容错回退，陌生输入无结果',()=>{
  assert.equal(ids('tupianyasou')[0],'image.compress')
  assert.deepEqual(ids('一组文档'),['pdf.merge'])
  assert.deepEqual(ids('xyz未知功能741852'),[])
  assert.deepEqual(ids('x'.repeat(8192)),[])
  assert.deepEqual(makeToolSearch([],{})('zzzz'),[])
})
