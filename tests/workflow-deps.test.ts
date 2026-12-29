import assert from 'node:assert/strict'
import {test} from 'node:test'
import pdf from '../src/plugins/pdf/index.js'
import files from '../src/plugins/files/index.js'
import {dependencies,nextInputs,preparationOptions,phaseEnd} from '../src/shared/dependencies.js'
import {compatible} from '../src/shared/types.js'
import type {Options,Tool} from '../src/shared/plugin.js'

const tools=new Map([...pdf,...files].map(tool=>[tool.id,tool]))

function engines(inputs:string[],...steps:[string,Options?][]){
  const required=new Set<string>()
  let previous:Tool|undefined
  for(const [id,values] of steps){
    const tool=tools.get(id)
    assert.ok(tool,id)
    if(previous)assert.ok(compatible(previous,tool),previous.id+' → '+id)
    const options=preparationOptions(id,values)
    for(const name of dependencies(tool,options,inputs))required.add(name)
    inputs=nextInputs(tool,options)
    previous=tool
  }
  return [...required].sort()
}

test('文档转 Word、网页或 Markdown 后提取正文不准备 PDF 引擎',()=>{
  for(const target of ['docx','html','md']){
    assert.deepEqual(nextInputs(tools.get('document.convert')!,{target}),['output.'+target])
    assert.deepEqual(engines(['中文 文档.md'],['document.convert',{target}],['document.extract']),[])
  }
  assert.deepEqual(engines(['input.md'],['document.convert'],['document.extract']),[])
  assert.deepEqual(engines(['input.md'],['document.convert',{target:'pdf'}],['document.extract']),['canvas','pdfjs'])
  assert.deepEqual(engines(['a.md','B.PDF'],['document.convert',{target:'html'}],['document.extract']),['canvas','pdfjs'])
})

test('工作流按相邻步骤的实际输出区分图片、扫描 PDF 和识别文本',()=>{
  const png=['原稿.png']
  assert.deepEqual(engines(png,['pdf.ocr'],['document.extract']),['sharp','tesseract'])
  assert.deepEqual(engines(png,['pdf.ocr',{format:'txt'}],['document.convert',{target:'docx'}],['document.extract']),['sharp','tesseract'])
  assert.deepEqual(engines(png,['pdf.ocr',{format:'pdf'}],['document.extract']),['canvas','pdfjs','sharp','tesseract'])
  assert.deepEqual(engines(['input.md'],['document.convert',{target:'pdf'}],['pdf.ocr']),['canvas','pdfjs','tesseract'])
  assert.deepEqual(engines(['a.pdf','b.jpg'],['pdf.ocr']),['canvas','pdfjs','sharp','tesseract'])
  assert.deepEqual(engines(['a.pdf'],['pdf.toImages'],['pdf.ocr']),['canvas','pdfjs','sharp','tesseract'])
})

test('压缩模式与搜索引擎的已有按需行为保持一致',()=>{
  const run=(mode:string)=>engines(['a.pdf'],['pdf.compress',{mode}])
  assert.deepEqual(run('structure'),[])
  assert.deepEqual(run('photos'),['sharp'])
  assert.deepEqual(run('scan'),['canvas','pdfjs'])
  for(const [id,required] of [['file.search','fd'],['file.grep','rg']]){
    assert.deepEqual(engines(['目录'],[id,{engine:'cli'}]),[required])
    for(const engine of ['local','auto'])assert.deepEqual(engines(['目录'],[id,{engine}]),[])
  }
})

test('准备请求只保留特定工具的固定枚举，编号模板、路径与搜索词留在任务内',()=>{
  const input={mode:'scan',engine:'cli',target:'html',format:'pdf',query:'搜索词',path:'私有路径',language:'eng'}
  assert.deepEqual(preparationOptions('document.convert',input),{target:'html'})
  assert.deepEqual(preparationOptions('pdf.ocr',input),{format:'pdf'})
  assert.deepEqual(preparationOptions('pdf.compress',input),{mode:'scan'})
  assert.deepEqual(preparationOptions('file.grep',input),{engine:'cli'})
  assert.deepEqual(preparationOptions('pdf.number',{...input,format:'私人编号 {n}'}),{})
  assert.deepEqual(preparationOptions('file.similar',input),{})
  const invalid={target:'其他输入',format:'其他输入',mode:'其他输入',engine:'其他输入'}
  for(const id of ['document.convert','pdf.ocr','pdf.compress','file.search','file.grep']){
    assert.deepEqual(preparationOptions(id,invalid),{})
  }
})

test('Windows 目录结果不交给文件解码器，未知格式只在产生实际文件后继续',()=>{
  const select=(id:string)=>tools.get(id)!
  for(const id of ['file.classify','file.unzip']){
    assert.equal(compatible(select(id),select('pdf.ocr')),false)
    assert.equal(compatible(select(id),select('file.zip')),true)
    assert.equal(compatible(select(id),select('file.search')),true)
  }
  const long=['file.split','file.merge','document.extract','document.convert'].map(select)
  assert.equal(phaseEnd(long),2)
  assert.equal(phaseEnd(long,2),4)
  assert.equal(phaseEnd(['file.rename','pdf.ocr','document.extract'].map(select)),1)
  assert.equal(phaseEnd(['pdf.split','pdf.ocr','document.extract'].map(select)),3)
})
