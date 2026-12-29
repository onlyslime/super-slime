import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {modelURL,requestVendor} from './mobile-source.mjs'
import external from './mobile-assets.json' with {type:'json'}
import fonts from './katex-fonts.json' with {type:'json'}

// Use official prebuilt browser entries from npm. Versions and bytes are taken from
// the verified local lockfile installation, never from a downloaded manifest.
const list=[
  ['pdf-lib','dist/pdf-lib.min.js','PDFLib',['merge','split','extract','delete','rotate','fromImages','compress','number','watermark','info','metadata'].map(v=>'pdf.'+v)],
  ['pdfjs-main','legacy/build/pdf.min.mjs','',['pdf.text','pdf.compare','pdf.toImages','pdf.visual','pdf.images'],'pdfjs-dist'],
  ['pdfjs-worker','legacy/build/pdf.worker.min.mjs','',['pdf.text','pdf.compare','pdf.toImages','pdf.visual','pdf.images'],'pdfjs-dist'],
  ['mediabunny','dist/bundles/mediabunny.min.mjs','',['video.convert','video.compress','video.trim','video.resize','video.crop','video.merge','video.speed','video.subtitle-add','video.subtitle-extract']],
  ['rnnoise','dist/rnnoise-sync.js','',['audio.denoise'],'@jitsi/rnnoise-wasm'],
  ['ocr-core','tesseract-core-simd-lstm.js','',['pdf.ocr'],'tesseract.js-core'],
  ['ocr-wasm','tesseract-core-simd-lstm.wasm','',['pdf.ocr'],'tesseract.js-core'],
  ['ocr-chi','4.0.0_best_int/chi_sim.traineddata.gz','',['pdf.ocr'],'@tesseract.js-data/chi_sim'],
  ['ocr-eng','4.0.0_best_int/eng.traineddata.gz','',['pdf.ocr'],'@tesseract.js-data/eng'],
  ['jsqr','dist/jsQR.js','jsQR',['image.scan']],
  ['exifr','dist/full.umd.js','exifr',['image.exif']],
  ['katex','dist/katex.min.js','katex',['science.latex']],
  ['sql-formatter','dist/sql-formatter.min.js','sqlFormatter',['dev.sql']],
  ['echarts','dist/echarts.min.js','echarts',['science.chart','science.plot']]
]
export async function vendors(){
  const result={}
  const lock=JSON.parse(await readFile('package-lock.json','utf8'))
  for(const [id,path,global,uses,source=id] of list){
    const version=lock.packages['node_modules/'+source].version
    const file='node_modules/'+source+'/'+path
    const bytes=await readFile(file)
    const hash=createHash('sha256').update(bytes).digest('hex')
    const url='https://cdn.jsdelivr.net/npm/'+source+'@'+version+'/'+path
    result[id]={id,global,uses,version,hash,url,size:bytes.length,...(source!==id?{package:source,format:id==='rnnoise'?'noise':id.startsWith('ocr-')?'ocr':'module'}:id==='mediabunny'?{format:'esm'}:{})}
  }
  // External ML weights and runtimes are deliberately absent from the build
  // dependency tree. Only these pinned references enter the shell.
  for(const {file,...a} of external){
    if(a.id==='whisper-model'){
      const url='https://huggingface.co/'+a.package+'/resolve/'+a.version+'/'+file
      if(url!==modelURL||a.format!=='speech'||a.size!==32152673||!/^[a-f0-9]{64}$/.test(a.hash)||result[a.id])throw Error('语音模型版本不匹配')
      result[a.id]={...a,global:'',url}
      continue
    }
    if(result[a.id]||!/^([a-z0-9]+-)*[a-z0-9]+$/.test(a.id)||!/^([\w.-]+\/)*[\w.-]+$/.test(file)||file.includes('..')||
      !/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(a.package)||!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(a.version)||
      !Number.isSafeInteger(a.size)||a.size<=0||a.size>64*1024**2||!/^([a-f0-9]{64})$/.test(a.hash))throw Error('移动端组件清单无效')
    result[a.id]={...a,global:'',url:'https://cdn.jsdelivr.net/npm/'+a.package+'@'+a.version+'/'+file}
  }
  const {version}=result.katex
  for(const {file,family,weight,style,sha256:hash} of fonts){
    const path='dist/fonts/'+file
    const b=await readFile('node_modules/katex/'+path)
    if(createHash('sha256').update(b).digest('hex')!==hash)throw Error('请核对 KaTeX 字体 '+file)
    const id=file.slice(0,-6)
    const url='https://cdn.jsdelivr.net/npm/katex@'+version+'/'+path
    result[id]={id,global:'',uses:['science.latex'],version,hash,url,size:b.length,package:'katex',format:'font',font:{family,weight,style}}
  }
  return result
}
if(process.argv.includes('--check-cdn')){
  const v=await vendors()
  const items=Object.values(v)
  const check=async(unit,attempt=1)=>{
    try{
      const r=await requestVendor(unit)
      const b=await r.arrayBuffer()
      const hash=createHash('sha256').update(Buffer.from(b)).digest('hex')
      console.log(unit.id,r.status,b.byteLength,hash===unit.hash?'verified':'digest mismatch')
      if(!r.ok||hash!==unit.hash)process.exitCode=1
    }catch(error){
      if(attempt<3){console.log(unit.id,'retry',attempt);return check(unit,attempt+1)}
      console.log(unit.id,error.cause?.message||error.message);process.exitCode=1
    }
  }
  for(let i=0;i<items.length;i+=5)await Promise.all(items.slice(i,i+5).map(check))
}
