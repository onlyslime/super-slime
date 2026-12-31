import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeToolSearch,searchOptions} from '../src/shared/search.js'
import type {Field} from '../src/shared/plugin.js'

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

test('按日常语序查找操作，名称中的动作排在次要关键词前',()=>{
  const find=makeToolSearch([
    {id:'dev.json',name:'JSON 格式化',description:'',keywords:['压缩']},
    ...tools,
    {id:'document.diff',name:'文本差异比较',description:''},
    {id:'image.qrcode',name:'二维码生成',description:''}
  ],{})
  for(const [query,id] of [
    ['压缩图片','image.compress'],['压缩 照片','image.compress'],['图像压缩','image.compress'],
    ['合并ＰＤＦ','pdf.merge'],['比较文本','document.diff'],['生成二维码','image.qrcode']
  ])assert.deepEqual(find(query).map(t=>t.id),[id],query)
  assert.deepEqual(find('压缩').map(t=>t.id),['video.compress','image.compress','dev.json'])
  assert.deepEqual(ids('照片变小'),['image.compress','image.resize'])
  assert.deepEqual(ids('缩小图片'),['image.resize','image.compress'])
  assert.deepEqual(ids('减小图片体积'),['image.compress'])
})

test('名称省略对象时仍能按类别和动作搜索，区分转换和输出格式',()=>{
  const find=makeToolSearch([
    {id:'image.cutout',name:'智能抠图',keywords:['去背景'],description:''},
    {id:'file.rename',name:'批量重命名',description:''},
    {id:'document.encoding',name:'文本编码转换',description:''},
    {id:'document.convert',name:'文档格式转换',description:''},
    {id:'video.gif',name:'视频转 GIF',description:''},
    {id:'video.convert',name:'视频格式转换',description:''},
    {id:'pdf.compare',name:'PDF 文字对比',description:''},
    {id:'document.diff',name:'文本差异比较',keywords:['文本对比'],description:''}
  ],{})
  for(const [query,id] of [
    ['图片去背景','image.cutout'],['照片抠图','image.cutout'],['重命名文件','file.rename'],
    ['转换文档','document.convert'],['视频转换','video.convert'],['文字对比','document.diff']
  ])assert.equal(find(query)[0]?.id,id,query)
})

test('转换搜索按平台输入和输出格式匹配，单次预选只使用表单已有的选项',()=>{
  const select=(key:string,...values:string[]):Field=>({key,type:'select',label:key,choices:values.map(value=>({value,label:value}))})
  const convert={id:'image.convert',name:'图片格式转换',description:'',extensions:['jpg','png','webp'],produces:['jpg','png','webp'],fields:[select('format','jpg','png','webp')]}
  const toPDF={id:'pdf.fromImages',name:'图片转 PDF',description:'',extensions:['jpg','png'],produces:['pdf'],fields:[select('format','jpg','png')]}
  const word={id:'document.convert',name:'文档格式转换',description:'',extensions:['docx','html'],produces:['pdf','html'],fields:[select('target','pdf','html')]}
  const audio={id:'video.audio',name:'视频提取音频',description:'',extensions:['mp4'],produces:['wav']}
  const data={id:'dev.convert',name:'数据格式转换',description:'',fields:[select('from','json','yaml'),select('to','json','yaml')]}
  const find=makeToolSearch([convert,{...convert,id:'image.resize',name:'图片缩放'},toPDF,word,audio,data],{})
  for(const q of ['.JPG 转 PNG','jpeg→PNG','jpg to png','ＪＰＧ转成ＰＮＧ']){
    assert.deepEqual(find(q),[convert])
    assert.deepEqual(searchOptions(convert,q),{format:'png'})
  }
  assert.deepEqual(find('jpg转pdf'),[toPDF])
  assert.deepEqual(find('图片转PDF'),[toPDF])
  assert.deepEqual(searchOptions(toPDF,'jpg转pdf'),{})
  assert.deepEqual(find('pdf转jpg'),[])
  assert.deepEqual(find('word 转 PDF'),[word])
  assert.deepEqual(searchOptions(word,'word 转 PDF'),{target:'pdf'})
  assert.deepEqual(find('mp4转mp3'),[])
  assert.deepEqual(find('mp4转wav'),[audio])
  assert.deepEqual(find('JSON 转 YML'),[data])
  assert.deepEqual(searchOptions(data,'JSON 转 YML'),{from:'json',to:'yaml'})
  assert.deepEqual(searchOptions(data,'json转yaml',{from:'yaml',to:'json'}),{from:'yaml',to:'json'})
  assert.deepEqual(searchOptions(convert,'图片格式转换'),{})
  assert.deepEqual(searchOptions(convert,'jpg转xyz'),{})
  assert.deepEqual(find('转PDF'),[toPDF,word])
  assert.deepEqual(searchOptions(word,'转为PDF'),{target:'pdf'})
  assert.deepEqual(searchOptions(data,'转YAML',{from:'json'}),{from:'json',to:'yaml'})
  assert.deepEqual(find('视频转音频'),[audio])
})
