/** Real browser integration. All generated JavaScript and PDF inputs live in memory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { gzipSync, inflateSync } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { PDFDocument, PDFName, PDFRawStream, degrees } from 'pdf-lib'
import sharp from 'sharp'

const scratch = resolve('.cache/mobile-pdf')
const edge = [
  process.env.SUPER_SLIME_TEST_EDGE,
  join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
  join(process.env.LOCALAPPDATA ?? '', 'Microsoft/Edge/Application/msedge.exe'),
].find(p => p && existsSync(p))
const seen = new Set(), external = [], problems = []
const ids = ['merge','split','extract','delete','rotate','fromImages','compress','number','watermark','info','metadata']
let browser, page, catalog, main, other, blank
const file = (name, data) => ({ name, base64: Buffer.from(data).toString('base64') })
const parsed = output => PDFDocument.load(output.data, { updateMetadata: false })
const widths = async output => (await parsed(output)).getPages().map(p => p.getWidth())
const imageStreams = doc => doc.context.enumerateIndirectObjects().map(([, object]) => object)
  .filter(o => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
const content = doc => doc.context.enumerateIndirectObjects().map(([, obj]) => {
  if (!(obj instanceof PDFRawStream) || obj.dict.has(PDFName.of('Subtype'))) return ''
  const data = obj.getContents()
  return (obj.dict.get(PDFName.of('Filter')) === PDFName.of('FlateDecode') ? inflateSync(data) : Buffer.from(data)).toString('latin1')
}).join('\n')

async function fixture(name, sizes, empty = false) {
  const doc = await PDFDocument.create()
  doc.setTitle('离线测试')
  doc.setAuthor('中文作者')
  const xmp = doc.context.stream('<x:xmpmeta>mobile-original-xmp</x:xmpmeta>', { Type:'Metadata', Subtype:'XML' })
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmp))
  for (const [index,width] of sizes.entries()) {
    const sheet = doc.addPage([width,490])
    sheet.setCropBox(14, 17, width - 40, 450)
    sheet.setRotation(degrees(index % 4 * 90))
    if (!empty) sheet.drawText('ARCHIVE ' + (index + 1), { x:42, y:350, size:22 })
  }
  return file(name, await doc.save({useObjectStreams:false}))
}

before(async () => {
  assert.ok(edge, 'Please install Microsoft Edge or specify SUPER_SLIME_TEST_EDGE')
  const bundle = await build({
    entryPoints: ['mobile/plugins/pdf.ts'], platform: 'browser', target: 'chrome105', format: 'esm',
    outdir: scratch, bundle: true, splitting: true, write: false, metafile: true, minify: true, charset: 'utf8',
  })
  const inputs = Object.keys(bundle.metafile.inputs)
  assert.ok(!inputs.some(path => /node_modules\/(?:@napi-rs|sharp|pdfjs-dist|@pdf-lib\/fontkit)\//.test(path)))
  const scripts = Object.fromEntries(bundle.outputFiles.map(item => [basename(item.path),item.text]))
  assert.ok(scripts['pdf.js'])
  const total = bundle.outputFiles.reduce((n,item)=>n+item.contents.length,0)
  const gzipped = bundle.outputFiles.reduce((n,item)=>n+gzipSync(item.contents).length,0)
  assert.ok(total < 600_000, 'Mobile PDF bundle is unexpectedly large')
  console.log('Mobile PDF bundle bytes', total, 'gzip',gzipped)
  browser = await chromium.launch({
    executablePath: edge, headless:true,
    args: ['--disable-background-networking','--disable-component-update','--no-first-run'],
  })
  const context = await browser.newContext({
    offline:true, locale:'zh-CN', viewport:{ width:390,height:844 }, deviceScaleFactor:2,
    isMobile:true, hasTouch:true, serviceWorkers:'block',
  })
  page = await context.newPage()
  page.on('request', req => { if (/^https?:/i.test(req.url())) external.push(req.url()) })
  page.on('pageerror', error => problems.push(String(error)))
  catalog = await page.evaluate(async scripts => {
    const urls = new Map()
    function moduleUrl(path) {
      if (!urls.has(path)) {
        const text = scripts[path].replace(/(["'])\.\/([A-Za-z0-9_-]+\.js)\1/g, (_,q,id)=>q+moduleUrl(id)+q)
        urls.set(path, URL.createObjectURL(new Blob([text], { type:'text/javascript' })))
      }
      return urls.get(path)
    }
    const tools = (await import(moduleUrl('pdf.js'))).default
    window.executeMobilePdf = async ({ id, files, options, abort, fallback }) => {
      const controller = new AbortController()
      const steps = []
      const original = window.OffscreenCanvas
      if (fallback) window.OffscreenCanvas = undefined
      try {
        if (abort === 'before') controller.abort()
        const tool = tools.find(tool => tool.id === 'pdf.'+id)
        const defaults = Object.fromEntries((tool.fields??[]).filter(f=>f.default!==undefined).map(f=>[f.key,f.default]))
        const input = files.map(f => {
          const raw = f.sizeMiB
            ? Array(f.sizeMiB).fill(new Blob([new Uint8Array(1024**2)]))
            : [Uint8Array.from(atob(f.base64), c => c.charCodeAt(0))]
          return new File(raw, f.name, { type:'application/octet-stream', lastModified:1234567890 })
        })
        const reply = await tool.run({
          files: input, text:'', options:{...defaults,...options}, signal:controller.signal,
          progress: (fraction, message) => {
            steps.push(fraction)
            if (abort === 'during' && fraction > 0 && fraction < 1) controller.abort()
          },
        })
        const outputs = []
        for (const {name,blob} of reply.outputs??[]) {
          const base64 = await new Promise((resolve,reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.onerror = reject
            reader.readAsDataURL(blob)
          })
          outputs.push({ name, type:blob.type, size:blob.size, base64 })
        }
        return { summary:reply.summary,table:reply.table,outputs,steps }
      } catch (error) { return {error:error.message,steps} }
      finally { if (fallback) window.OffscreenCanvas = original }
    }
    return { ids:tools.map(t=>t.id), offline:navigator.onLine===false, width:innerWidth, ua:navigator.userAgent }
  }, scripts)
  main=await fixture('第一份 档案.pdf',[341,342,343,344])
  other=await fixture('对照 资料.PDF',[401,402])
  blank=await fixture('旋转 文档.pdf',[340,340,340,340],true)
})

after(async () => {
  await browser?.close()
  assert.deepEqual(external,[])
  assert.deepEqual(problems,[])
})

async function run(id, files = [main], options = {}, extra = {}) {
  const response = await page.evaluate(req => window.executeMobilePdf(req),{id,files,options,...extra})
  if (response.error) throw new Error(response.error)
  assert.ok(response.summary?.length)
  assert.ok(response.steps.every((v,i,a) => v>=0 && v<=1 && (!i || v>=a[i-1])))
  assert.equal(response.steps.at(-1),1)
  for (const output of response.outputs) {
    assert.match(output.name, /\.pdf$/)
    assert.ok(files.every(input => input.name.toLowerCase()!==output.name.toLowerCase()))
    assert.equal(output.type,'application/pdf')
    output.data=Buffer.from(output.base64,'base64')
    assert.equal(output.data.length,output.size)
    assert.equal(output.data.subarray(0,5).toString(),'%PDF-')
    assert.ok((await parsed(output)).getPageCount()>0)
  }
  assert.equal(response.outputs.length,new Set(response.outputs.map(o=>o.name.toLowerCase())).size)
  seen.add(id)
  return response
}
async function first(id,files,options,extra) {
  const {outputs} = await run(id,files,options,extra)
  assert.equal(outputs.length,1)
  return outputs[0]
}

test('Edge loads the PDF catalogue and all lazy dependencies offline', () => {
  assert.equal(catalog.offline,true)
  assert.deepEqual(catalog.ids.sort(), [...ids,'toImages','text','compare','visual','images'].map(id=>'pdf.'+id).sort())
  assert.ok(catalog.ua.includes('Edg/'))
})

test('missing PDF.js affects only the reader tools', async () => {
  for (const id of ['toImages','text','compare','visual','images']) await assert.rejects(run(id,[main,other]),/组件/)
  assert.ok((await run('info',[other])).table.rows.some(row=>row.includes('中文作者')))
})

test('pdf.merge and pdf.split preserve input order, batches, custom groups and distinct output names', async () => {
  const combined=await first('merge',[other,main])
  assert.deepEqual(await widths(combined),[401,402,341,342,343,344])
  const split=await run('split',[main,other],{size:3})
  assert.deepEqual(await Promise.all(split.outputs.map(widths)),[[341,342,343],[344],[401,402]])
  const custom=await run('split',[main],{mode:'ranges',groups:'1,3；末页-２'})
  assert.deepEqual(await Promise.all(custom.outputs.map(widths)),[[341,343],[344,343,342]])
  const twins = await run('split',[other,other],{size:1})
  assert.equal(twins.outputs.length,4)
  assert.ok(twins.outputs[2].name.includes(' (2)'))
  await assert.rejects(run('merge',[main]),/两份/)
  await assert.rejects(run('split',[main],{size:0}),/整数/)
  await assert.rejects(run('split',[main],{mode:'ranges',groups:'1;5'}),/范围/)
})

test('pdf.extract, pdf.delete and pdf.rotate keep crop boxes and support descending, duplicate and odd/even pages', async () => {
  const extracted=await first('extract',[main],{pages:'末页，1,1,3至2'})
  assert.deepEqual(await widths(extracted),[344,341,341,343,342])
  assert.deepEqual(await widths(await first('delete',[main],{pages:'偶数页'})),[341,343])
  const rotated=await run('rotate',[main,other],{angle:'270',pages:'1,2,2'})
  const primary=await parsed(rotated.outputs[0])
  assert.deepEqual(primary.getPages().map(p=>p.getRotation().angle),[270,0,180,270])
  assert.equal(primary.getPage(0).getCropBox().x,14)
  await assert.rejects(run('extract',[main],{pages:''}),/填写/)
  await assert.rejects(run('extract',[main],{pages:'0'}),/范围/)
  await assert.rejects(run('delete',[main],{pages:'1-末页'}),/保留/)
  await assert.rejects(run('rotate',[other],{angle:'45'}),/选择/)
})

test('pdf.info and pdf.metadata read, edit and remove document-level Info and XMP without touching the original', async () => {
  const report=await run('info',[main,other])
  assert.equal(report.table.rows.filter(row=>row[1]==='作者'&&row[2]==='中文作者').length,2)
  assert.equal(report.table.rows.find(row=>row[1]==='页数')?.[2],'4')
  const changed=await first('metadata',[main],{title:'会议纪要',keywords:'离线，报告'})
  const doc=await parsed(changed)
  assert.equal(doc.getTitle(),'会议纪要')
  assert.equal(doc.getAuthor(),'中文作者')
  assert.ok(doc.getKeywords().includes('离线'))
  const cleaned=await first('metadata',[changed],{mode:'clear'})
  const copy=await parsed(cleaned)
  assert.equal(copy.getTitle(),undefined)
  assert.equal(copy.getAuthor(),undefined)
  assert.equal(copy.catalog.has(PDFName.of('Metadata')),false)
  assert.ok(!cleaned.data.includes('mobile-original-xmp'))
  const original=await PDFDocument.load(Buffer.from(main.base64,'base64'),{updateMetadata:false})
  assert.equal(original.getTitle(),'离线测试')
  await assert.rejects(run('metadata',[main],{title:'  '}),/填写/)
})

test('pdf.compress deflates raw streams, preserves text and can keep a byte-identical original if larger', async () => {
  const doc=await PDFDocument.create()
  const sheet=doc.addPage([300,400])
  const commands='0 0 20 20 re S\n'.repeat(6000)
  const stream=doc.context.stream(commands)
  sheet.node.addContentStream(doc.context.register(stream))
  sheet.drawText('Keep text',{x:40,y:40,size:14})
  const input=file('未压缩 图形.pdf',await doc.save({useObjectStreams:false}))
  const reduced=await first('compress',[input])
  assert.ok(reduced.data.length<Buffer.from(input.base64,'base64').length/10)
  const parsedDoc=await parsed(reduced)
  assert.ok(content(parsedDoc).includes(commands))
  assert.ok(content(parsedDoc).includes(Buffer.from('Keep text').toString('hex').toUpperCase()))
  const second=await first('compress',[reduced])
  if(second.name.includes('原样副本')) assert.deepEqual(second.data,reduced.data)
  else assert.ok(second.size<reduced.size)
})

const poppler = (() => {
  try { execFileSync('pdftoppm',['-v'],{ stdio:'ignore',windowsHide:true }); return true }
  catch { return false }
})()
async function raster(output, number, name) {
  const png = execFileSync('pdftoppm', [
    '-singlefile','-cropbox','-png','-f',String(number),'-l',String(number),'-r','72','-',
  ], { input: output.data, windowsHide:true, maxBuffer:4*1024**2, stdio:['pipe','pipe','pipe'] })
  if (process.env.SUPER_SLIME_MOBILE_PDF_SHOTS === '1') {
    await mkdir(scratch,{recursive:true})
    await writeFile(join(scratch, name + '-' + number + '.png'),png)
  }
  return sharp(png).greyscale().raw().toBuffer({resolveWithObject:true})
}

test('pdf.number places searchable ASCII numbers and transparent Chinese labels on rotated crop boxes', async () => {
  const output=await first('number',[blank],{pages:'2,4',start:9,format:'#{n}-{page}/{total}',position:'top-right'})
  const data=content(await parsed(output))
  for (const label of ['#9-2/4','#10-4/4']) assert.ok(data.includes(Buffer.from(label).toString('hex').toUpperCase()))
  assert.ok(!data.includes(Buffer.from('#8-1/4').toString('hex').toUpperCase()))
  const chinese=await first('number',[blank],{format:'第 {n} 页',position:'bottom-center',size:16})
  const images=imageStreams(await parsed(chinese))
  assert.equal(images.filter(i=>i.dict.has(PDFName.of('SMask'))).length,4)
  if (poppler) {
    for (let n = 1; n <= 4; n++) {
      const {info,data}=await raster(chinese,n,'number')
      let ink=0
      for(let i=0;i<data.length;i++) if (data[i]<200) {
        ink++
        assert.ok(i%info.width > info.width * 0.30 && i%info.width < info.width * 0.70)
        assert.ok(i/info.width > info.height*0.77)
      }
      assert.ok(ink>40)
    }
  }
  await assert.rejects(run('number',[blank],{format:'\n'}),/单行/)
})

test('pdf.watermark renders Chinese at six visible positions on each rotation, supports fallback Canvas and ASCII', async () => {
  const output=await first('watermark',[blank],{watermark:'内部资料',layout:'grid',opacity:42,tilt:32})
  const doc=await parsed(output)
  assert.equal(imageStreams(doc).filter(s=>s.dict.has(PDFName.of('SMask'))).length,1)
  assert.equal((content(doc).match(/ Do\b/g)??[]).length,24)
  if (poppler) {
    for (let n=1;n<=4;n++) {
      const {info,data}=await raster(output,n,'watermark')
      const [nx,ny]=n%2?[2,3]:[3,2]
      assert.deepEqual([info.width,info.height],[150*nx,150*ny])
      for (let y=0;y<ny;y++) for (let x=0;x<nx;x++) {
        let count=0
        for(let v=0;v<150;v++) for(let u=0;u<150;u++) {
          if(data[(150*y+v)*info.width+150*x+u]<230){
            count++
            assert.ok(v>4&&u>4&&v<146&&u<146)
          }
        }
        assert.ok(count>70)
      }
    }
  }
  const fallback=await first('watermark',[main],{watermark:'中文示例',pages:'1',layout:'dense'}, {fallback:true})
  assert.equal((content(await parsed(fallback)).match(/ Do\b/g)??[]).length,15)
  const english=await first('watermark',[main],{watermark:'Internal',pages:'2'})
  assert.ok(content(await parsed(english)).includes(Buffer.from('Internal').toString('hex').toUpperCase()))
  await assert.rejects(run('watermark',[main],{watermark:'   '}),/单行/)
  await assert.rejects(run('watermark',[main],{watermark:'a',color:'red'}),/颜色/)
})

test('pdf.fromImages converts actual PNG, EXIF-rotated JPEG and both WebP encodings, limits size and flattens alpha', async () => {
  const create = (width,height,background) => sharp({create:{width,height,channels:4,background}})
  const png=file('透明 背景.png',await create(200,140,'#12345600').png().toBuffer())
  const jpeg=file('横图 方向.jpg',await create(120,80,'#239607').jpeg().withMetadata({orientation:6}).toBuffer())
  const webp=file('照片.webp',await create(1680,560,'#264ea0').webp().toBuffer())
  const lossless=file('无损.WEBP',await create(64,64,'#42aa99').webp({lossless:true}).toBuffer())
  const result=await first('fromImages',[png,jpeg,webp,lossless],{paper:'fit',quality:88,longEdge:'1280'})
  const pdf=await parsed(result)
  assert.deepEqual(pdf.getPages().map(p=>[p.getWidth(),p.getHeight()]),[[150,105],[60,90],[960,320.25],[48,48]])
  const jpegs=imageStreams(pdf).filter(s=>s.dict.get(PDFName.of('Filter'))===PDFName.of('DCTDecode'))
  assert.equal(jpegs.length,4)
  const alpha=await sharp(jpegs[0].getContents()).raw().toBuffer()
  assert.ok(alpha.every(channel=>channel>=250))
  const stats=await sharp(jpegs[1].getContents()).stats()
  assert.ok(stats.channels[1].mean>135 && stats.channels[0].mean<50)
  const fit=await first('fromImages',[png,jpeg],{paper:'a4'},{fallback:true})
  assert.deepEqual(await widths(fit),[841.89,595.28])
  const letter=await first('fromImages',[jpeg],{paper:'letter'})
  assert.deepEqual(await widths(letter),[612])
  await assert.rejects(run('fromImages',[file('损坏 照片.jpg','bad')]),/尺寸|解码/)
  const large=Buffer.from(png.base64,'base64')
  large.writeUInt32BE(12000,16)
  large.writeUInt32BE(12000,20)
  await assert.rejects(run('fromImages',[file('尺寸过大.png',large)]),/2400/)
})

test('mobile PDF errors reject invalid inputs, excessive workloads and cancellation without exporting partial results', async () => {
  await assert.rejects(run('info',[]),/选择/)
  await assert.rejects(run('info',[file('无内容.pdf','')]),/空文件/)
  await assert.rejects(run('info',[file('损坏.pdf','Not a valid PDF')]),/无法读取/)
  await assert.rejects(run('info',[file('错误后缀.txt','123')]),/类型/)
  await assert.rejects(run('info',[{name:'大文档.pdf',sizeMiB:25}]),/24 MiB/)
  await assert.rejects(run('merge',[{name:'A.pdf',sizeMiB:21},{name:'B.pdf',sizeMiB:20}]),/40 MiB/)
  await assert.rejects(run('fromImages',[{name:'大图.jpeg',sizeMiB:13}]),/12 MiB/)
  await assert.rejects(run('merge',Array(33).fill(main)),/最多选择/)
  await assert.rejects(run('split',[main],{mode:'ranges',groups:Array(81).fill('1').join(';')}),/80/)
  await assert.rejects(run('extract',[main],{pages:Array(401).fill('1').join(',')}),/400/)
  const tooMany=await fixture('页数过多.pdf',Array(401).fill(340),true)
  await assert.rejects(run('info',[tooMany]),/400/)
  await assert.rejects(run('info',[main],{}, {abort:'before'}), /取消/)
  await assert.rejects(run('split',[main],{size:1}, {abort:'during'}), /取消/)
  await assert.rejects(run('merge',[main,other],{}, {abort:'during'}), /取消/)
  assert.deepEqual(await widths(await first('rotate',[main],{angle:'90'})),[341,342,343,344])
})

test('all eleven editor tools completed and no page requested an external resource', () => {
  assert.deepEqual([...seen].sort(), [...ids].sort())
  assert.deepEqual(external,[])
  console.log('Offscreen diagnostics', {poppler,tools:seen.size,networkRequests:external.length})
})
