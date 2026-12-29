import assert from 'node:assert/strict'
import {test} from 'node:test'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {runInNewContext} from 'node:vm'
import {build} from 'esbuild'
import {zipSync} from 'fflate'
import {PDFDocument} from 'pdf-lib'
import {chromium} from 'playwright-core'
import {vendors} from '../scripts/vendor-mobile.mjs'
import {readVendor} from '../scripts/mobile-assets.mjs'

const pins=await vendors()
const edge=[process.env.SUPER_SLIME_TEST_EDGE,
  ...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean)
    .map(dir=>join(dir,'Microsoft/Edge/Application/msedge.exe')),
].find(path=>path&&existsSync(path))

// Use the installed, pinned provider files. Only the virtual modules normally
// emitted by build-mobile are supplied here. No app build or network required.
async function compile(contents,assets=pins){
  const result=await build({
    stdin:{contents,resolveDir:process.cwd()},platform:'browser',target:'chrome120',
    format:'iife',globalName:'Fixture',jsx:'automatic',bundle:true,write:false,minify:true,
    plugins:[{name:'local-catalog',setup(b){
      b.onResolve({filter:/^super-slime:mobile-|^jsqr$/},a=>({path:a.path,namespace:'local'}))
      b.onLoad({filter:/.*/,namespace:'local'},a=>({contents:a.path==='jsqr'
        ?'module.exports=globalThis.__slimeVendor("jsqr")'
        :a.path.endsWith('-tools')?'export const icons={},tokens={}; export default []'
        :'export const builtinReader=null,version="test",assets='+JSON.stringify(assets)}))
    }}],
  })
  return result.outputFiles[0].text
}
const cache=await compile('export * from "./mobile/cache.ts"')
const {requiredAssets}=runInNewContext(cache+';Fixture',{window:{}})
function ids(files,...steps){
  const plan=steps.map(s=>typeof s==='string'?{id:s,options:{}}:s)
  return Array.from(requiredAssets(plan,files.map(name=>({name}))),p=>p.id).sort()
}
const ocr=['ocr-core','ocr-eng','ocr-wasm']
const reader=['pdfjs-main','pdfjs-worker']
const english={id:'pdf.ocr',options:{language:'eng'}}
test('文本生成文件、重命名和分片合并保留后续步骤所需的类型',()=>{
  assert.deepEqual(ids([],'image.qrcode','file.rename',english),ocr)
  assert.deepEqual(ids([],'image.qrcode','image.cutout'),['ort-js','ort-wasm','u2netp'])
  assert.deepEqual(ids([],'file.rename','image.cutout'),[])
  assert.deepEqual(ids(['照片 1.png'],'file.rename',english),ocr)
  assert.deepEqual(ids(['照片.png','报告.PDF'],'file.rename',english),[...ocr,...reader])
  assert.deepEqual(ids(['扫描件.PDF'],'file.split','file.merge',english),[...ocr,...reader])
  assert.deepEqual(ids(['文档.PDF.part0002of0002','文档.PDF.part0001of0002'],'file.merge',english),[...ocr,...reader])
  const book=['文档.PDF.001','文档.PDF.002']
  assert.deepEqual(ids(book,'file.rename','file.merge',english),ocr)
  assert.deepEqual(ids(book,{id:'file.rename',options:{keep:true}},'file.merge',english),[...ocr,...reader])
  const parts=['图.png.001','图.png.002']
  assert.deepEqual(ids(parts,'file.merge',english),ocr)
  assert.deepEqual(ids(parts,{id:'file.merge',options:{name:'结果.PDF'}},english),[...ocr,...reader])
  assert.deepEqual(ids(['视频.mp4'],'video.audio','file.rename','audio.transcribe'),['whisper-js','whisper-model','whisper-wasm'])
})
test('转换目标、重复组件与暂时无法确定的解压结果',()=>{
  const convert=target=>({id:'document.convert',options:{target}})
  assert.deepEqual(ids(['文档.md'],convert('docx'),'document.extract'),[])
  assert.deepEqual(ids(['文档.md'],convert('pdf'),'file.rename',english),[...ocr,'pdf-lib',...reader])
  assert.deepEqual(ids(['书.pdf'],'pdf.toImages','file.rename',english),[...ocr,...reader])
  assert.deepEqual(ids(['书.pdf'],'pdf.split','pdf.rotate','file.rename',english),[...ocr,'pdf-lib',...reader])
  assert.deepEqual(ids(['待处理.zip'],'file.unzip','file.rename',english),[])
  assert.deepEqual(ids(['图片.png'],'file.rename','pdf.ocr'),['ocr-chi','ocr-core','ocr-wasm'])
})

const entry=`
  export * from './mobile/cache.ts'
  export {flowTool} from './mobile/flows.tsx'
  export {enqueue} from './mobile/model.ts'
  import files from './mobile/plugins/files.ts'
  import ocr from './mobile/plugins/ocr.ts'
  import {codes} from './mobile/plugins/images/qr.ts'
  export const tools=[...files,...ocr,...codes]
`
const origin='https://appassets.androidplatform.net/'
async function fixture(t,local=false){
  const browser=await chromium.launch({executablePath:edge,headless:true,args:['--disable-background-networking']})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const hits=[]
  const inventory=local?Object.fromEntries(ocr.map(id=>[id,{...pins[id],reference:pins[id].url,url:''}])):pins
  const js=await compile(entry,inventory)
  await page.route('**/*',async route=>{
    const url=route.request().url()
    if(url===origin)return route.fulfill({contentType:'text/html',body:'<!doctype html><input type=file multiple>'})
    const asset=Object.values(inventory).find(p=>p.url===url)
    hits.push(asset?.id??url)
    if(!asset)return route.abort()
    await route.fulfill({body:await readVendor(asset),headers:{'access-control-allow-origin':'*'}})
  })
  const open=async()=>{await page.goto(origin);await page.addScriptTag({content:js})}
  await open()
  return {page,hits,open}
}
async function run(page,steps,file,cancel=false){
  return page.evaluate(async({steps,file,cancel})=>{
    const f=window.Fixture
    const abort=new AbortController()
    let guarded=false
    // Exercise the real tool while checking that cleanup cannot steal its files.
    const tools=f.tools.map(t=>t.id!=='pdf.ocr'?t:{...t,async run(ctx){
      try{await f.purge(f.units.find(a=>a.id==='ocr-core'))}
      catch(e){guarded=e.message.includes('正在使用')}
      if(cancel)abort.abort()
      ctx.signal.throwIfAborted()
      return t.run(ctx)
    }})
    const flow=f.flowTool({id:'sample',name:'验证',steps:steps.map(s=>typeof s==='string'?{id:s,options:{}}:s)},tools)
    const files=file?[new File([Uint8Array.from(atob(file.data),s=>s.charCodeAt(0))],file.name)]:[]
    return new Promise(resolve=>f.enqueue({id:'job',status:'queued',tool:flow,options:{},files,
      text:'LOCAL TEST 2026',time:Date.now(),progress:0,message:'',abort},j=>{
        if(!['running','queued'].includes(j.status))resolve({status:j.status,text:j.result?.text,error:j.error,guarded})
      }))
  },{steps,file,cancel})
}
async function samples(page){
  const png=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=1000;canvas.height=200
    const g=canvas.getContext('2d')
    g.fillStyle='#fff';g.fillRect(0,0,1000,200)
    g.fillStyle='#111';g.font='bold 70px Arial';g.fillText('LOCAL TEST 2026',40,125)
    return canvas.toDataURL().split(',')[1]
  }),'base64')
  const pdf=await PDFDocument.create()
  pdf.addPage([500,100]).drawImage(await pdf.embedPng(png),{width:500,height:100})
  const bytes=await pdf.save()
  const archive=(name,content)=>({name:'本机 文件.zip',data:Buffer.from(zipSync({[name]:content})).toString('base64')})
  return {image:archive('图 片.png',png),book:archive('页 面.PDF',bytes),
    direct:{name:'文档.PDF',data:Buffer.from(bytes).toString('base64')},bad:archive('假文件.pdf',png)}
}
function recognized(job){
  assert.equal(job.status,'done',job.error)
  assert.equal(job.guarded,true)
  assert.match(job.text,/LOCAL TEST 2026/)
}
const browserOptions={skip:!edge&&'需要本机 Edge',timeout:90000}
test('真实二维码回读，ZIP 展开后按需 OCR，取消、清理和重开复用',browserOptions,async t=>{
  const {page,hits,open}=await fixture(t)
  const {image,book,direct,bad}=await samples(page)
  const limits=await page.evaluate(()=>{
    const chain=id=>Fixture.flowTool({id:'limits',name:'限制',
      steps:['file.rename','file.rename',id].map(id=>({id,options:{}}))},Fixture.tools)
    const tool=chain('pdf.ocr')
    return [chain('file.merge').minFiles,chain('file.split').maxFiles,tool.maxFiles,
      tool.maxFileBytes,tool.maxBatchBytes,tool.extensions.includes('pdf'),tool.extensions.includes('zip')]
  })
  assert.deepEqual(limits,[1,1,6,12*1024**2,32*1024**2,true,false])
  assert.equal((await run(page,['image.qrcode','image.scan'])).text,'LOCAL TEST 2026')
  assert.deepEqual(hits,['jsqr'])
  hits.length=0
  await assert.rejects(run(page,[{id:'image.qrcode',options:{format:'svg'}},english]),/无法接收/)
  const flow=['file.unzip','file.rename',english]
  assert.equal((await run(page,flow,bad)).status,'error')
  assert.deepEqual(hits,[])
  recognized(await run(page,flow,image))
  assert.deepEqual(hits.sort(),ocr)
  hits.length=0
  recognized(await run(page,flow,book))
  assert.deepEqual(hits.sort(),reader)
  hits.length=0
  await open()
  recognized(await run(page,['file.rename',english],direct))
  assert.equal((await run(page,flow,image,true)).status,'cancelled')
  await page.evaluate(()=>Fixture.purge(Fixture.units.find(a=>a.id==='ocr-core')))
  assert.deepEqual(hits,[])
  recognized(await run(page,flow,image))
  assert.deepEqual(hits,['ocr-core'])
})

test('未知产物离线补充组件，提示可导入文件，导入并重开后不联网',browserOptions,async t=>{
  const {page,hits,open}=await fixture(t,true)
  const {image}=await samples(page)
  const flow=['file.unzip',english]
  const failure=await run(page,flow,image)
  assert.match(failure.error,/从文件导入.*eng\.traineddata\.gz.*重试/)
  await page.setInputFiles('input',await Promise.all(ocr.map(async id=>({
    name:pins[id].url.split('/').pop(),buffer:await readVendor(pins[id]),mimeType:'application/octet-stream',
  }))))
  await page.evaluate(async()=>{for(const file of document.querySelector('input').files)await Fixture.importAsset(file)})
  await open()
  recognized(await run(page,flow,image))
  assert.deepEqual(hits,[])
})
