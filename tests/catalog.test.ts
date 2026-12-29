import assert from 'node:assert/strict'
import {test} from 'node:test'
import {acceptsFiles,byIds,catalogGroups,groupIds,groupOf,groupTools,rankFiles} from '../src/shared/catalog.js'
import type {Category,Tool} from '../src/shared/plugin.js'

const names=(list:{id:string}[])=>list.map(t=>t.id)
const item=(id:string,minFiles=1,ext:string[]=[],input:Tool['input']='files')=>({
  id,category:id.split('.')[0] as Category,input,extensions:ext,minFiles
})

test('目录按使用场景归入七类，工具只出现一次，标签与收藏分开',()=>{
  const tools=['image.gif','audio.convert','file.zip','science.unit','dev.json','document.diff','other.dates',
    'system.disks','pdf.ocr','document.convert','image.resize','image.compress','video.trim','image.newPlugin'].map(id=>item(id))
  const before=names(tools)
  const sections=catalogGroups(tools)
  assert.deepEqual(sections.map(g=>g.id),groupIds)
  assert.deepEqual(names(sections.flatMap(g=>g.tools)).sort(),[...before].sort())
  for(const g of sections)assert.deepEqual(groupTools(tools,g.id),g.tools)
  assert.deepEqual(names(sections[0].tools),['image.compress','image.resize','image.gif','image.newPlugin'])
  assert.equal(groupOf(item('document.diff')),'text')
  assert.equal(groupOf(item('document.convert')),'documents')
  assert.equal(groupOf(item('other.dates')),'data')
  assert.deepEqual(names(byIds(['file.zip','missing','dev.json','file.zip'],tools)),['file.zip','dev.json'])
  assert.deepEqual(names(tools),before)
  assert.deepEqual(catalogGroups([]),[])
})

test('拖入一份和两份 PDF 优先推荐可运行操作，通用文件工具放在后面',()=>{
  const pdf=[item('file.zip'),item('pdf.merge',2,['pdf']),item('document.convert',1,['pdf','txt']),item('pdf.split',1,['pdf'])]
  assert.deepEqual(names(rankFiles(pdf,1,'pdf')),['pdf.split','document.convert','pdf.merge','file.zip'])
  assert.deepEqual(names(rankFiles(pdf,2,'pdf')),['pdf.merge','pdf.split','document.convert','file.zip'])
  assert.equal(rankFiles(pdf,2,'pdf',['file.zip','pdf.split'])[0].id,'pdf.split')
  assert.equal(rankFiles(pdf,1,'pdf',['pdf.merge'])[0].id,'pdf.split')
  assert.equal(pdf[0].id,'file.zip')
})

test('表格与目录优先匹配专用工具，不改变标识或清单顺序',()=>{
  const csv=[item('document.encoding',1,['csv','srt']),item('science.preview',1,['csv','xlsx'])]
  assert.equal(rankFiles(csv,1,'csv')[0].id,'science.preview')
  const folder=[item('file.zip',1,[],'paths'),item('file.tree',1,[],'folder')]
  assert.equal(rankFiles(folder,1)[0].id,'file.tree')
  assert.deepEqual(rankFiles([],0),[])
  const dir={folder:true,extension:''}
  assert.equal(acceptsFiles(folder[1],[dir]),true)
  assert.equal(acceptsFiles(folder[1],[dir,dir]),false)
  assert.equal(acceptsFiles(folder[0],[dir,dir]),true)
  assert.equal(acceptsFiles(item('pdf.split',1,['pdf']),[dir]),false)
})
