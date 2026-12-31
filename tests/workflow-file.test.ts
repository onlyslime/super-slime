import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {decodeWorkflow,encodeWorkflow,readWorkflow,reviewNote} from '../src/shared/workflow-file.js'
import {defaults} from '../src/shared/fields.js'
import type {Tool} from '../src/shared/plugin.js'
import {compatible,outputExtension,type Workflow} from '../src/shared/types.js'

async function catalogue(mobile:boolean){
  const src=resolve(mobile?'mobile/plugins':'src/plugins')
  const paths=readdirSync(src,{withFileTypes:true}).map(d=>mobile&&d.isFile()&&/^[a-z0-9-]+\.ts$/.test(d.name)?
    join(src,d.name):!mobile&&d.isDirectory()?join(src,d.name,'index.ts'):'').filter(path=>!!path&&existsSync(path))
  return (await Promise.all(paths.map(async path=>(await import(pathToFileURL(path).href)).default))).flat() as Tool[]
}
const windows=await catalogue(false),android=await catalogue(true)
function flow(tools:Tool[],...ids:string[]):Workflow{
  return {id:'private-local-id',name:'每周整理 方案',steps:ids.map(id=>({id,options:defaults(tools.find(t=>t.id===id)!)}))}
}

test('工作流以所选格式核对步骤，导入和导出均拒绝把 Word 传给 PDF 页码工具',()=>{
  const saved=flow(windows,'document.convert','pdf.number')
  const first=windows.find(t=>t.id==='document.convert')!
  const next=windows.find(t=>t.id==='pdf.number')!
  assert.equal(compatible(first,next),true)
  assert.equal(compatible(first,next,{}),false)
  assert.throws(()=>encodeWorkflow(saved,windows,'windows'),/第 2 步.*PDF/)
  saved.steps[0].options.target='pdf'
  const text=encodeWorkflow(saved,windows,'windows')
  assert.equal(decodeWorkflow(text,windows,'windows').steps[0].options.target,'pdf')
  const invalid=JSON.parse(text)
  invalid.steps[0].options={target:'docx'}
  assert.throws(()=>decodeWorkflow(JSON.stringify(invalid),windows,'windows'),/第 2 步.*PDF/)
})

test('工作流正确区分输出格式、跟随输入、页码文字和生成 PDF 的中间编码',()=>{
  const find=(id:string)=>windows.find(t=>t.id===id)!
  assert.equal(outputExtension(find('pdf.fromImages'),{format:'jpeg'}),'pdf')
  assert.equal(outputExtension(find('pdf.number'),{format:'png'}),'pdf')
  assert.equal(outputExtension(find('image.resize'),{format:'same'}),undefined)
  assert.equal(compatible(find('image.resize'),find('pdf.fromImages'),{format:'same'}),true)
  assert.equal(compatible(find('image.qrcode'),find('image.svg'),{format:'png'}),false)
  assert.equal(compatible(find('image.qrcode'),find('image.svg'),{format:'svg'}),true)
  assert.equal(compatible(find('pdf.ocr'),find('pdf.number'),{format:'txt'}),false)
  assert.equal(compatible(find('pdf.ocr'),find('pdf.number'),{format:'pdf'}),true)
})

test('Windows ↔ Android · 以两端实际工具和常用默认参数互相传递',async()=>{
  for(const ids of [['dev.json','dev.base64'],['pdf.merge','pdf.number'],['image.resize','image.compress'],['pdf.split','pdf.ocr']]){
    const saved=flow(windows,...ids)
    const file=encodeWorkflow(saved,windows,'windows')
    assert.ok(!file.includes('private-local-id'))
    const mobile=await readWorkflow(new File(['\ufeff',file],'中文 工作流.json'),android,'android',[saved])
    assert.match(mobile.name,/副本/)
    assert.match(reviewNote(mobile),/Windows/)
    assert.deepEqual(mobile.steps.map(s=>s.id),ids)
    assert.notEqual(saved.id,mobile.id)
    const transferred=encodeWorkflow(mobile,android,'android')
    const copy=decodeWorkflow(transferred,windows,'windows',[mobile,saved])
    assert.notEqual(copy.id,mobile.id)
    assert.deepEqual(copy.steps.map(s=>s.id),ids)
    if(ids[0]==='image.resize')assert.equal(copy.steps[1].options.maxSide,0)
  }
  const phone=flow(android,'image.resize','image.convert','image.compress','image.watermark')
  phone.steps[3].options.text='专用 汉字'
  const desktop=decodeWorkflow(encodeWorkflow(phone,android,'android'),windows,'windows')
  assert.equal(desktop.steps[2].options.maxSide,1920)
  assert.equal(desktop.steps[3].options.text,'专用 汉字')
  assert.equal(desktop.steps[1].options.format,'png')
})
test('视频和语音工作流保留 WAV 中间格式、采样率、字幕格式并明确设备差异',()=>{
  const win=flow(windows,'video.audio','audio.transcribe')
  Object.assign(win.steps[0].options,{format:'wav',sampleRate:'16000',mono:true})
  win.steps[1].options.format='srt'
  const phone=decodeWorkflow(encodeWorkflow(win,windows,'windows'),android,'android')
  assert.equal(phone.steps[0].options.sampleRate,'16000')
  assert.equal(phone.steps[1].options.format,'srt')
  assert.match(reviewNote(phone),/管理识别线程/)
  const copy=decodeWorkflow(encodeWorkflow(phone,android,'android'),windows,'windows')
  assert.equal(copy.steps[0].options.format,'wav')
  assert.equal(copy.steps[1].options.format,'srt')
})
test('禁用、缺失、越界、未知字段、非工作流或不兼容组合，拒绝保存或静默转换',()=>{
  const allowed=flow(windows,'image.resize','image.compress')
  const source=encodeWorkflow(allowed,windows,'windows')
  const invalid=(change:(obj:any)=>void,rule:RegExp)=>{
    const value=JSON.parse(source)
    change(value)
    assert.throws(()=>decodeWorkflow(JSON.stringify(value),android,'android'),rule)
  }
  invalid(v=>v.version=2,/版本/)
  invalid(v=>v.from={toString:'windows'},/格式/)
  invalid(v=>v.from=['windows'],/格式/)
  invalid(v=>v.name=' ',/名称/)
  invalid(v=>v.name='伪装\u202eexe',/名称/)
  invalid(v=>v.steps[1].version='3.0.0',/第 2 步/)
  invalid(v=>v.steps[1].options.quality=900,/第 2 步/)
  invalid(v=>v.steps[1].options.format='avif',/第 2 步/)
  invalid(v=>v.steps[0].options.width=1.5,/第 1 步/)
  invalid(v=>v.steps[0].options.width={},/第 1 步/)
  invalid(v=>v.steps[1].id='science.doi',/第 2 步/)
  invalid(v=>v.steps[0].id='system.info',/第 1 步/)
  invalid(v=>v.steps[1].id='dev.json',/第 2 步/)
  invalid(v=>v.steps[1].options.secretPath='C:\\hidden',/第 2 步/)
  invalid(v=>v.steps[0].files=['个人文件'],/第 1 步/)
  invalid(v=>v.steps=Array(9).fill(v.steps[1]),/8 个步骤/)
  assert.throws(()=>decodeWorkflow(source,android.filter(t=>t.id!=='image.resize'),'android'),/停用/)
  assert.throws(()=>decodeWorkflow(source.replace('"options": {','"options": {"__proto__":{},'),android,'android'),/字段/)
  assert.throws(()=>decodeWorkflow('not json',windows,'windows'),/JSON/)
  const local=flow(windows,'file.similar','dev.json')
  Object.assign(local.steps[0].options,{mode:'text',reference:'D:\\个人文件\\资料 A.txt'})
  assert.throws(()=>encodeWorkflow(local,windows,'windows'),/第 1 步 · 不能交换本机文件或目录路径/)
  assert.throws(()=>encodeWorkflow({name:'含路径',id:'x',steps:[{id:'video.subtitle-add',options:{path:'C:\\sub.srt'}},...allowed.steps]},windows,'windows'),/第 1 步/)
})
test('导出仅保留可见参数，不含任务、历史或输入路径。UTF-8、体积和扩展名检查',async()=>{
  const saved=flow(windows,'image.convert','image.compress')
  saved.steps[0].options.format='png'
  const payload=encodeWorkflow(Object.assign(saved,{files:['private.txt'],data:'never transmitted'}),windows,'windows')
  assert.ok(!payload.includes('private')&&!payload.includes('never transmitted'))
  assert.equal(JSON.parse(payload).steps[0].options.quality,undefined)
  for(const file of [new File([payload],'file.txt'),new File([new Uint8Array([0xff,0x80])],'文件.json'),
    new File(['x'.repeat(128*1024+1)],'配置.json'),new File([],'empty.json')]){
    await assert.rejects(readWorkflow(file,windows,'windows',[]))
  }
})
