/** Real module workers in file:// and Android app-assets origins. No HTTP service. */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { degrees, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, rgb, StandardFonts } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import sharp from 'sharp'

const root = resolve('.cache/mobile-pdfjs')
const host = join(root, '阅读 验收-' + randomUUID() + '.html')
const origin = 'https://appassets.androidplatform.net/index.html'
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(p=>p && existsSync(p))
const remote = [], errors = [], envs = []
const file = (name, input) => ({ name, base64:Buffer.from(input).toString('base64') })
let browser, markup, assets, beforeVersion, afterVersion, scanned, huge, font, local, android
let written = false

// Use an installed editable Chinese face only for the temporary in-memory fixture.
async function localFont() {
  const path = join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'Deng.ttf')
  if (!existsSync(path)) return
  const data = await readFile(path)
  for (let i = 12; i < 12 + 16 * data.readUInt16BE(4); i+=16) {
    if (data.toString('ascii',i,i+4) === 'OS/2' && [0,8].includes(data.readUInt16BE(data.readUInt32BE(i+8)+8))) return data
  }
}

async function fixture(label, widths = [350,355]) {
  const pdf = await PDFDocument.create()
  const face = await pdf.embedFont(StandardFonts.Helvetica)
  pdf.registerFontkit(fontkit)
  const chinese = font && label && await pdf.embedFont(font,{subset:true})
  const red = await pdf.embedPng(await sharp({create:{width:25,height:25,channels:3,background:'#ff0000'}}).png().toBuffer())
  for (const [i, width] of widths.entries()) {
    const page = pdf.addPage([width,490])
    page.setRotation(degrees(i*90))
    if (label) {
      page.drawText(i === 0 ? label : 'SAME SECOND PAGE', { x:45, y:380, font:face, size:21 })
      if (chinese) page.drawText('中文离线测试', { x:45, y:320, font:chinese, size:24 })
    }
    page.drawImage(red,{ x:45, y:180, width:36, height:36 })
    page.drawRectangle({ x:90, y:180, width:60, height:36, color:rgb(0,0,1) })
  }
  return file('资料 版本.PDF', await pdf.save())
}

async function unusual(kind) {
  const pdf = await PDFDocument.load(Buffer.from(beforeVersion.base64,'base64'))
  let changed = false
  for (const [,o] of pdf.context.enumerateIndirectObjects()) {
    const dict = o instanceof PDFRawStream ? o.dict : o instanceof PDFDict ? o : undefined
    if (!dict) continue
    const type = dict.get(PDFName.of('Subtype'))
    if (kind==='map' && type===PDFName.of('Type0')) {
      dict.set(PDFName.of('Encoding'),PDFName.of('UniGB-UCS2-H'))
      changed = true
    }
    if (kind!=='map' && type===PDFName.of('Image')) {
      if (kind==='oversized') {
        dict.set(PDFName.of('Width'),PDFNumber.of(5000))
        dict.set(PDFName.of('Height'),PDFNumber.of(5000))
      } else dict.set(PDFName.of('Filter'),PDFName.of('JPXDecode'))
      changed = true
    }
  }
  assert.ok(changed)
  return file('特殊格式.pdf',await pdf.save())
}

async function open(isAndroid) {
  const context = await browser.newContext({
    locale:'zh-CN', offline:true, serviceWorkers:'block', viewport:{width:390,height:844},
    isMobile:true, hasTouch:true, deviceScaleFactor:2,
  })
  const page = await context.newPage()
  const state = {page, launched:0, closed:0}
  envs.push(state)
  if (isAndroid) await page.route(origin, route=>route.fulfill({body:markup,contentType:'text/html; charset=utf-8'}))
  page.on('pageerror', error=>errors.push(error.message))
  page.on('console', msg=>{ if (msg.type() === 'error') errors.push(msg.text()) })
  page.on('worker', worker=>{
    state.launched++
    worker.on('close', ()=>state.closed++)
  })
  page.on('request', req=>{
    if (/^https?:/i.test(req.url()) && !(req.isNavigationRequest() && req.url()===origin && isAndroid)) remote.push(req.url())
  })
  await page.goto(isAndroid ? origin : pathToFileURL(host).href)
  const status = await page.evaluate(({assets, isAndroid})=>{
    const main = new Blob([assets.main])
    const worker = new Blob([assets.worker])
    const blocked = []
    document.addEventListener('securitypolicyviolation', e=>blocked.push(e.effectiveDirective))
    const stats = window.readerStats = { blocked, editor:0, opened:0, created:0, released:0 }
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => { stats.created++; return create(blob) }
    URL.revokeObjectURL = url => { stats.released++; revoke(url) }
    window.__slimeVendor = ()=>{ stats.editor++; throw new Error('Unexpected editor dependency') }
    if (isAndroid) {
      // Simulate absence of several newer APIs without replacing the engine version.
      delete Promise.try
      delete Uint8Array.fromBase64
      delete Uint8Array.prototype.toBase64
      delete Map.prototype.getOrInsertComputed
      delete Math.sumPrecise
    }
    const tools = window.MobilePdf.default
    window.readPdf = async ({ id, files, options, mode })=>{
      const abort = new AbortController(), steps = []
      const tool = tools.find(t=>t.id==='pdf.'+id)
      window.__slimePdfJs = async ()=>{
        stats.opened++
        if (mode==='missing') return {}
        if (mode==='badMain') return {main:new Blob(['export const bad=true']),worker}
        if (mode==='badWorker') return {main,worker:new Blob(['throw new Error("unusable")'])}
        if (mode==='pauseLoad') {
          setTimeout(()=>abort.abort(),2)
          return new Promise(()=>{})
        }
        return {main,worker}
      }
      const defaults = Object.fromEntries((tool.fields??[]).filter(f=>f.default!==undefined).map(f=>[f.key,f.default]))
      const original = HTMLCanvasElement.prototype.getContext
      if (mode==='render') {
        HTMLCanvasElement.prototype.getContext = function(...args) {
          if (this.width===1050 && this.height===1470) queueMicrotask(()=>abort.abort())
          return original.apply(this,args)
        }
      }
      try {
        if (mode==='before') abort.abort()
        const input = files.map(f=>new File([Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0))], f.name, {type:'application/pdf'}))
        const result = await tool.run({
          files:input, options:{...defaults,...options}, text:'', signal:abort.signal,
          progress:(n,message)=>{
            steps.push(n)
            if (mode==='second' && message?.includes('第 2 页')) abort.abort()
          }
        })
        const outputs = []
        for (const {name,blob} of result.outputs??[]) {
          const base64 = await new Promise((resolve,reject)=>{
            const reader = new FileReader()
            reader.onload = ()=>resolve(reader.result.split(',')[1])
            reader.onerror = reject
            reader.readAsDataURL(blob)
          })
          outputs.push({name,base64,type:blob.type,size:blob.size})
        }
        return {...result,steps,outputs}
      } catch (error) { return {error:error.message,steps} }
      finally { if (mode==='render') HTMLCanvasElement.prototype.getContext = original }
    }
    return {offline:!navigator.onLine, count:tools.length, origin:location.origin}
  },{assets,isAndroid})
  assert.equal(status.count,16)
  assert.ok(status.offline)
  if (isAndroid) assert.equal(status.origin,new URL(origin).origin)
  return page
}

before(async ()=>{
  assert.ok(edge, 'Install Microsoft Edge or set SUPER_SLIME_TEST_EDGE')
  const bundle = await build({
    entryPoints:['mobile/plugins/pdf.ts'], format:'iife', globalName:'MobilePdf', platform:'browser', target:'chrome120',
    bundle:true, write:false, minify:true, charset:'utf8', metafile:true,
    plugins:[{ name:'shell', setup(b){
      b.onResolve({filter:/^pdf-lib$/},()=>({path:'pdf-lib',namespace:'vendor'}))
      b.onLoad({filter:/.*/,namespace:'vendor'},()=>({contents:'module.exports = globalThis.__slimeVendor("pdf-lib");',loader:'js'}))
    }}]
  })
  assert.ok(!Object.keys(bundle.metafile.inputs).some(path=>/node_modules\/(?:pdf-lib|pdfjs-dist|sharp|@pdf-lib\/fontkit)\//.test(path)))
  const js = bundle.outputFiles[0].text.replaceAll('\r\n','\n').replace(/<\/script/gi,'<\\/script')
  const hash = createHash('sha256').update(js).digest('base64')
  const policy = `default-src 'none';script-src 'sha256-${hash}' blob:;script-src-attr 'none';worker-src blob:;connect-src 'none';img-src data: blob:;font-src data:;style-src 'unsafe-inline'`
  markup = `<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width"><script>${js}</script>`
  await mkdir(root,{recursive:true})
  await writeFile(host,markup,{flag:'wx'})
  written = true
  const path = 'node_modules/pdfjs-dist/legacy/build/'
  assets = {main:await readFile(path+'pdf.min.mjs','utf8'),worker:await readFile(path+'pdf.worker.min.mjs','utf8')}
  browser = await chromium.launch({
    executablePath:edge, headless:true,
    args:['--disable-background-networking','--disable-component-update','--no-first-run'],
  })
  font = await localFont()
  beforeVersion = await fixture('FIRST REVISION')
  afterVersion = await fixture('SECOND REVISION')
  scanned = await fixture(null,[350])
  huge = await fixture(null,[14000])
  local = await open(false)
  android = await open(true)
})

after(async ()=>{
  try {
    for (const state of envs) {
      const {page} = state
      await Promise.all(page.workers().map(w=>w.waitForEvent('close',{timeout:5000})))
      assert.deepEqual(page.workers(),[])
      assert.equal(state.closed,state.launched)
      const stats = await page.evaluate(()=>window.readerStats)
      assert.deepEqual(stats.blocked,[])
      assert.equal(stats.created,stats.released)
      assert.equal(stats.editor,0)
      assert.ok(stats.opened > 0 && state.launched > 0)
      console.log({origin:page.url().split(':')[0],cjk:!!font,workers:state.launched,closed:state.closed,urls:stats.released})
    }
    assert.deepEqual(remote,[])
    assert.deepEqual(errors,[])
  } finally {
    await browser?.close()
    if (written) await unlink(host)
  }
})

async function run(id, files=[beforeVersion], options={}, {page=local, mode}={}) {
  const result = await page.evaluate(req=>window.readPdf(req),{id,files,options,mode})
  if (result.error) throw new Error(result.error)
  assert.ok(result.summary)
  assert.equal(result.steps.at(-1),1)
  assert.ok(result.steps.every((step,i,a)=>step>=0 && step<=1 && (i===0 || step>=a[i-1])))
  assert.equal(result.outputs.length,new Set(result.outputs.map(o=>o.name.toLowerCase())).size)
  for (const output of result.outputs) {
    output.data = Buffer.from(output.base64,'base64')
    assert.equal(output.data.length,output.size)
    assert.ok(output.data.length>0)
  }
  return result
}

test('reader loader errors and cancellation do not poison later attempts', async ()=>{
  await assert.rejects(run('text',undefined,{},{mode:'before'}),/取消/)
  await assert.rejects(run('text',undefined,{},{mode:'pauseLoad'}),/取消/)
  await assert.rejects(run('text',undefined,{},{mode:'missing'}),/组件/)
  await assert.rejects(run('text',undefined,{},{mode:'badMain'}),/WebView/)
  await assert.rejects(run('text',undefined,{},{mode:'badWorker'}),/WebView/)
  const result = await run('text')
  assert.match(result.text,/FIRST REVISION/)
})

test('pdf.text extracts ordered UTF-8 pages, form feeds, duplicates and independent batch files', async ()=>{
  const single = await run('text',[beforeVersion],{pages:'末页，１，末页',pageBreak:true})
  assert.equal(single.outputs[0].name,'资料 版本_文字.txt')
  assert.equal(single.outputs[0].type,'text/plain;charset=utf-8')
  assert.equal(single.outputs[0].data.toString('utf8'),single.text)
  const pages = single.text.split('\n\f\n')
  assert.equal(pages.length,3)
  assert.match(pages[0],/SAME SECOND PAGE/)
  assert.match(pages[1],/FIRST REVISION/)
  assert.equal(pages[0],pages[2].trimEnd())
  if (font) assert.ok(pages.every(value=>value.includes('中文离线测试')))
  const batch = await run('text',[beforeVersion,afterVersion],{pages:'奇数页'})
  assert.equal(batch.outputs.length,2)
  assert.equal(batch.text,undefined)
  assert.match(batch.outputs[0].data.toString(),/FIRST REVISION/)
  assert.match(batch.outputs[1].data.toString(),/SECOND REVISION/)
  assert.match(batch.outputs[1].name,/\(2\)/)
})

test('pdf.compare reports added and removed lines and honors selected original page numbers', async ()=>{
  const result = await run('compare',[beforeVersion,afterVersion])
  assert.match(result.summary,/增加 1 行，删除 1 行/)
  assert.ok(result.diff.some(part=>part.kind==='remove'&&part.value.includes('FIRST REVISION')))
  assert.ok(result.diff.some(part=>part.kind==='add'&&part.value.includes('SECOND REVISION')))
  assert.ok(result.diff.some(part=>part.kind==='same'&&part.value.includes('SAME SECOND PAGE')))
  const same = await run('compare',[beforeVersion,afterVersion],{pages:'末页',ignoreWhitespace:false})
  assert.equal(same.summary,'可提取的文字一致')
  assert.equal(same.diff.length,1)
  assert.equal(same.diff[0].kind,'same')
  assert.match(same.diff[0].value,/第 2 页/)
})

async function verifyImage(output, expected, width, height) {
  const image = sharp(output.data)
  assert.equal((await image.metadata()).format,expected)
  assert.equal(output.type,'image/'+expected)
  const {data,info} = await image.removeAlpha().raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([info.width,info.height],[width,height])
  let red=0, blue=0, ink=0
  for (let i=0;i<data.length;i+=3) {
    const [r,g,b]=[data[i],data[i+1],data[i+2]]
    if (r>200&&g<55&&b<55) red++
    if (b>200&&r<55&&g<55) blue++
    if (r<120&&g<120&&b<120) ink++
  }
  assert.ok(red>=1000 && blue>=1600 && ink>=300,JSON.stringify({red,blue,ink}))
  assert.ok(data.subarray(0,3).every(channel=>channel>245))
}

test('pdf.toImages preserves page rotation, resolution, embedded pixels, shapes and text in PNG/JPEG/WebP', async ()=>{
  const set = await run('toImages',[beforeVersion],{pages:'2,1,1',dpi:72})
  assert.equal(set.outputs.length,3)
  await verifyImage(set.outputs[0],'png',490,355)
  await verifyImage(set.outputs[1],'png',350,490)
  assert.match(set.outputs[2].name,/第001页 \(2\)\.png$/)
  for (const format of ['jpg','webp']) {
    const output = (await run('toImages',[beforeVersion],{format,quality:88,dpi:144,pages:'2'})).outputs[0]
    await verifyImage(output,format==='jpg'?'jpeg':format,980,710)
  }
})

test('reader rejects image-only text, malformed input, wrong counts, invalid page ranges and excessive canvases', async ()=>{
  await assert.rejects(run('text',[scanned]),/文字层.*OCR/)
  await assert.rejects(run('compare',[beforeVersion,scanned]),/文字层.*OCR/)
  await assert.rejects(run('compare',[beforeVersion]),/两份/)
  await assert.rejects(run('text',[file('无效 文档.pdf','wrong type')]),/无法读取/)
  await assert.rejects(run('text',[file('残缺.pdf','%PDF-1.5\nmalformed\n%%EOF')]),/无法读取/)
  await assert.rejects(run('text',[beforeVersion],{pages:'1-3'}),/范围/)
  await assert.rejects(run('toImages',[huge]),/像素/)
  await assert.rejects(run('toImages',[beforeVersion],{dpi:300}),/整数/)
  await assert.rejects(run('toImages',[beforeVersion],{format:'pdf'}),/处理方式/)
  await assert.rejects(run('toImages',[beforeVersion],{pages:Array(81).fill('1').join(',')}),/80/)
})

test('unsupported image codecs, oversized image resources and missing CMaps stop incomplete exports', async ()=>{
  await assert.rejects(run('toImages',[await unusual('oversized')]),/1600 万像素/)
  await assert.rejects(run('toImages',[await unusual('codec')]),/解码/)
  if (font) await assert.rejects(run('text',[await unusual('map')]),/字符映射/)
  await verifyImage((await run('toImages',[beforeVersion],{dpi:72,pages:'1'})).outputs[0],'png',350,490)
})

test('large text exports suppress previews, and oversized comparison and document lengths fail clearly', async ()=>{
  const doc = await PDFDocument.create()
  const page = doc.addPage([6000,400])
  page.drawText('7'.repeat(16_000),{x:15,y:200,size:0.45})
  const large = file('大段 文字.pdf',await doc.save())
  const result = await run('text',[large],{pages:'1,1,1'})
  assert.equal(result.text,undefined)
  assert.equal(result.outputs[0].data.toString().replace(/\s/g,'').length,48_000)
  await assert.rejects(run('compare',[large,large],{pages:Array(26).fill('1').join(',')}),/文字内容过多/)
  for (let i=0;i<400;i++) doc.addPage([100,100])
  await assert.rejects(run('text',[file('超长 文档.pdf',await doc.save())]),/400 页/)
})

test('interrupted exports release their worker and subsequent reads succeed', async ()=>{
  await assert.rejects(run('toImages',[beforeVersion],{dpi:216},{mode:'render'}),/取消/)
  for (const id of ['toImages','text']) await assert.rejects(run(id,undefined,{},{mode:'second'}),/取消/)
  assert.match((await run('text')).text,/FIRST REVISION/)
})

test('Android app-assets origin also works offline with strict CSP and several modern APIs removed', async ()=>{
  const env = {page:android}
  const result = await run('text',[beforeVersion],{},env)
  assert.match(result.text,/FIRST REVISION/)
  if (font) assert.match(result.text,/中文离线测试/)
  const diff = await run('compare',[beforeVersion,afterVersion],{pages:'1'},env)
  assert.match(diff.summary,/增加 1 行/)
  await verifyImage((await run('toImages',[beforeVersion],{dpi:72,pages:'1'},env)).outputs[0],'png',350,490)
})


async function visualFixture(revised) {
  const pdf = await PDFDocument.create()
  const block = await pdf.embedPng(await sharp({create:{width:40,height:30,channels:3,background:'#000000'}}).png().toBuffer())
  const first = pdf.addPage([200,220])
  first.drawImage(block, {x:revised?90:20,y:30,width:40,height:30})
  pdf.addPage([revised?250:200,180])
  if (revised) pdf.addPage([160,210]).setRotation(degrees(90))
  return file('文件 甲.pdf',await pdf.save())
}

async function pixels(output) {
  assert.equal(output.type,'image/png')
  assert.match(output.name,/\.png$/)
  const image = sharp(output.data)
  assert.equal((await image.metadata()).format,'png')
  const {data,info} = await image.ensureAlpha().raw().toBuffer({resolveWithObject:true})
  return {width:info.width,height:info.height,at(x,y) {
    const i=(info.width*y+x)*4
    return [...data.subarray(i,i+4)]
  }}
}

test('pdf.visual renders actual scan changes and independent PNG reports for missing and resized pages', async ()=>{
  const left=await visualFixture(false), right=await visualFixture(true)
  const result=await run('visual',[left,right],{threshold:0})
  assert.equal(result.outputs.length,3)
  assert.match(result.summary,/发现 3 页差异/)
  const rows=result.table.rows
  assert.deepEqual(rows.map(r=>r[1]),['画面变化','尺寸变化','仅新版'])
  assert.equal(rows[0][2],2400)
  assert.equal(rows[1][2],0)
  const one=await pixels(result.outputs[0])
  assert.deepEqual([one.width,one.height],[200,220])
  assert.deepEqual(one.at(40,170),[220,45,74,255])
  assert.deepEqual(one.at(100,170),[7,135,150,255])
  assert.deepEqual(one.at(180,170),[255,255,255,255])
  const two=await pixels(result.outputs[1]), three=await pixels(result.outputs[2])
  assert.deepEqual([two.width,two.height],[250,180])
  assert.deepEqual([three.width,three.height],[210,160])
  const old=await run('visual',[right,left],{pages:'末页'})
  assert.equal(old.table.rows[0][1],'仅原版')
})

test('pdf.visual compares identical files, side-by-side pages, arbitrary orders and duplicate names offline', async ()=>{
  const left=await visualFixture(false), right=await visualFixture(true)
  const identical=await run('visual',[beforeVersion,beforeVersion],{dpi:72,threshold:0})
  assert.match(identical.summary,/发现 0 页差异/)
  assert.ok(identical.table.rows.every(row=>row[2]===0))
  const side=await run('visual',[left,right],{pages:'2，1，1',layout:'side',dpi:72},{page:android})
  assert.equal(side.outputs.length,3)
  assert.match(side.outputs[2].name,/\(2\)/)
  const image=await pixels(side.outputs[1])
  assert.deepEqual([image.width,image.height],[600,220])
  assert.deepEqual(image.at(40,170),[0,0,0,255])
  assert.deepEqual(image.at(240,170),[255,255,255,255])
  assert.deepEqual(image.at(300,170),[0,0,0,255])
  assert.deepEqual(image.at(440,170),[220,45,74,255])
})

async function imageFixture() {
  const pdf=await PDFDocument.create()
  const png=await pdf.embedPng(await sharp({create:{width:42,height:36,channels:3,background:'#118899'}}).png().toBuffer())
  const transparent=await pdf.embedPng(await sharp({create:{width:48,height:30,channels:4,background:'#12345667'}}).png().toBuffer())
  const jpg=await pdf.embedJpg(await sharp({create:{width:35,height:50,channels:3,background:'#00ff00'}}).jpeg({quality:97}).toBuffer())
  const a=pdf.addPage([450,550])
  a.drawImage(png,{x:10,y:60,width:210,height:180})
  a.drawImage(png,{x:120,y:120,width:100,height:70})
  a.drawImage(transparent,{x:10,y:290,width:200,height:130})
  a.drawImage(jpg,{x:260,y:20,width:100,height:250})
  const bitmap=pdf.context.register(pdf.context.stream(Uint8Array.from([0xaa,0x80,0x55,0]),{
    Type:'XObject',Subtype:'Image',Width:9,Height:2,BitsPerComponent:1,ColorSpace:'DeviceGray',
  }))
  const name=a.node.newXObject('Mono',bitmap)
  a.node.addContentStream(pdf.context.register(pdf.context.stream('q 90 0 0 20 5 5 cm '+name+' Do Q\n')))
  const b=pdf.addPage([280,300])
  b.drawImage(png,{x:2,y:20,width:280,height:240})
  const inline=Buffer.concat([Buffer.from('q 10 0 0 20 2 4 cm BI /W 2 /H 1 /CS /RGB /BPC 8 ID '),
    Buffer.from([0,0,255,230,10,65]),Buffer.from('\nEI Q\n')])
  b.node.addContentStream(pdf.context.register(pdf.context.stream(inline)))
  return file('图片 归档.PDF',await pdf.save())
}

test('pdf.images recovers RGB, alpha, JPEG, 1-bit rows and inline image samples without scaling duplicate references',async()=>{
  const pdf=await imageFixture()
  const result=await run('images',[pdf])
  assert.equal(result.outputs.length,6)
  const pics=await Promise.all(result.outputs.map(pixels))
  assert.deepEqual(pics.map(p=>[p.width,p.height]),[[42,36],[48,30],[35,50],[9,2],[42,36],[2,1]])
  assert.deepEqual(pics[0].at(4,5),[17,136,153,255])
  assert.deepEqual(pics[1].at(3,1),[18,52,86,103])
  assert.ok(pics[2].at(12,8)[1]>245)
  assert.deepEqual(pics[3].at(0,0),[255,255,255,255])
  assert.deepEqual(pics[3].at(8,0),[255,255,255,255])
  assert.deepEqual(pics[3].at(0,1),[0,0,0,255])
  assert.deepEqual(pics[4].at(4,5),[17,136,153,255])
  assert.deepEqual(pics[5].at(1,0),[230,10,65,255])
  const batch=await run('images',[pdf,pdf],{pages:'末页',minSize:30},{page:android})
  assert.equal(batch.outputs.length,2)
  assert.match(batch.outputs[1].name,/\(2\)/)
})

test('image extraction and visual diff refuse invalid, unsupported or excessive work and can be cancelled',async()=>{
  const blank=await PDFDocument.create()
  blank.addPage([230,330])
  await assert.rejects(run('images',[file('无图.pdf',await blank.save())]),/内嵌位图/)
  await assert.rejects(run('images',[scanned],{minSize:50}),/内嵌位图/)
  await assert.rejects(run('images',[scanned],{pages:Array(81).fill('1').join(',')}),/80 页/)
  await assert.rejects(run('images',[await unusual('oversized')]),/600 万像素/)
  await assert.rejects(run('images',[await unusual('codec')]),/解码|读取/)
  await assert.rejects(run('visual',[beforeVersion]),/两份/)
  await assert.rejects(run('visual',[beforeVersion,huge]),/页面过大/)
  await assert.rejects(run('visual',[beforeVersion,scanned],{pages:Array(33).fill('1').join(',')}),/32 页/)
  await assert.rejects(run('visual',[beforeVersion,scanned],{threshold:90}),/整数/)
  await assert.rejects(run('visual',[beforeVersion,afterVersion],{},{mode:'second'}),/取消/)
  await assert.rejects(run('images',[beforeVersion],{},{mode:'second'}),/取消/)
  assert.equal((await run('images',[scanned])).outputs.length,1)
})


async function largeBilevel(width, height, copies, pages) {
  const pdf=await PDFDocument.create()
  const refs=[]
  for(let i=0;i<copies;i++){
    const raw=new Uint8Array(Math.ceil(width/8)*height).fill(i%2?0x55:0xaa)
    refs.push(pdf.context.register(pdf.context.flateStream(raw,{
      Type:'XObject',Subtype:'Image',Width:width,Height:height,BitsPerComponent:1,ColorSpace:'DeviceGray',
    })))
  }
  for(let i=0;i<pages;i++){
    const page=pdf.addPage([220,340])
    for(const [index,id] of refs.entries()) {
      const name=page.node.newXObject('Scan',id)
      page.node.addContentStream(pdf.context.register(pdf.context.stream('q 85 0 0 120 '+(5+index*5)+' 35 cm '+name+' Do Q\n')))
    }
  }
  return file('高清 扫描件.pdf',await pdf.save())
}

test('large shared scan resources are released page by page and aggregate decode limits prevent incomplete exports',async()=>{
  const scan=await largeBilevel(1024,1024,1,3)
  const pages=await run('images',[scan])
  assert.equal(pages.outputs.length,3)
  for (const output of pages.outputs) {
    const picture=await pixels(output)
    assert.deepEqual([picture.width,picture.height],[1024,1024])
    assert.deepEqual(picture.at(1,8),[0,0,0,255])
    assert.deepEqual(picture.at(2,8),[255,255,255,255])
  }
  const comparison=await run('visual',[scan,scan],{threshold:0})
  assert.ok(comparison.table.rows.every(row=>row[1]==='相同'&&row[2]===0))
  const excessive=await largeBilevel(2100,2000,3,1)
  await assert.rejects(run('images',[excessive]),/1200 万像素/)
  const retry=await run('images',[scan],{pages:'末页'})
  assert.equal(retry.outputs.length,1)
})
