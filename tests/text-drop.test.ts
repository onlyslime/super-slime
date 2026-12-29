import {test} from 'node:test'
import assert from 'node:assert/strict'
import {editorTools,readDraft} from '../src/shared/text-drop.js'
import {rankFiles} from '../src/shared/catalog.js'
const file=(name:string,size=1024)=>({name,size})
const item=(id:string,input:'text'|'files',extensions?:string[])=>({id,input,extensions})
const cases=[
  ['配置 甲.JSON','dev.json'],['数据.yaml','dev.convert'],['测试 SQL.sql','dev.sql'],
  ['日志内容.log','dev.lines'],['报告.TXT','document.count'],['说明.md','document.markdown'],
  ['文献.BIB','science.bibtex'],['公式.tex','science.latex']
] as const

test('单一文本优先匹配编辑器，表格仍可先预览，配对才提供比较',()=>{
  for(const [name,id] of cases)assert.equal(editorTools([file(name)])[0],id)
  const csv=[item('dev.table','text'),item('file.zip','files'),item('science.preview','files',['csv','json'])]
  assert.equal(rankFiles(csv,1,'csv',[],editorTools([file('报表.csv')]))[0].id,'science.preview')
  const json=[item('dev.json','text'),item('science.preview','files',['csv','json'])]
  assert.equal(rankFiles(json,1,'json',[],editorTools([file('报表.json')]))[0].id,'dev.json')
  assert.deepEqual(editorTools([file('甲.html'),file('乙.xml')]),['document.diff'])
  assert.deepEqual(editorTools([file('1.txt',1_200_000),file('2.md',1_200_000)],2_000_000),[])
  for(const bad of [[],[file('txt')],[file('file.__proto__')],[file('1.txt',0)],[file('big.sql',2**21+1)],
    [{...file('folder.json'),folder:true}],[file('图.png'),file('文.md')],[file('1.md'),file('2.md'),file('3.md')]])
    assert.deepEqual(editorTools(bad),[])
})

test('文本草稿按选择顺序填入两栏，无需把文件交给任务或保存到默认参数',async()=>{
  const files=[file('甲.txt'),file('乙.md')]
  const draft=await readDraft('document.diff',files,async f=>'\ufeff'+f.name)
  assert.deepEqual(draft,{text:'甲.txt',options:{other:'乙.md'}})
  for(const [ext,from] of [['yml','yaml'],['ndjson','jsonl'],['json','json'],['xml','xml'],['csv','csv'],['tsv','csv']]){
    const {options}=await readDraft('dev.convert',[file('信息.'+ext)],async()=>'文字')
    assert.equal(options.from,from)
    assert.notEqual(options.to,from)
    if(from==='csv')assert.equal(options.separator,ext==='tsv'?'\t':',')
  }
})

test('打开文本前检查输入，读取失败、二进制、超长文本均不产生半份草稿',async()=>{
  const f=file('原件.json')
  let reads=0
  await assert.rejects(readDraft('dev.sql',[f],async()=>{reads++;return ''}),/请选择/)
  assert.equal(reads,0)
  await assert.rejects(readDraft('dev.json',[f],async()=>{throw new Error('编码错误')}),/UTF-8/)
  await assert.rejects(readDraft('dev.json',[f],async()=>'\0binary'),/二进制/)
  await assert.rejects(readDraft('document.diff',[f,f],async()=>'a'.repeat(1_000_001)),/200 万/)
})
