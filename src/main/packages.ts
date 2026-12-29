import { basename, join } from 'node:path'
import subjectModel from '../shared/subject-model.json'
import npm from './npm-packs.json'
import cli from '../../docs/cli-assets.json'

export interface Asset {
  url:string
  fallback?:string
  size:number
  sha256?:string
  sha512?:string
  module?:string
}
export interface Bundle {
  version:string
  assets:Asset[]
  entry:string
  select?:string[]
  base?:string
}
const single=(version:string,url:string,size:number,sha256:string,entry:string,extra?:Partial<Bundle>):Bundle=>({version,assets:[{url,size,sha256}],entry,...extra})
const cliBundle=(id:keyof typeof cli,entry:string)=> {
  const d=cli[id]
  const bundle=single(d.version,d.url,d.bytes,d.sha256,entry,{select:[...Object.values(d.entries),...d.notices]})
  bundle.assets[0].fallback='https://api.github.com/repos/'+d.repository+'/releases/assets/'+d.assetId
  return bundle
}
function library(names:(keyof typeof npm)[],entry:string):Bundle {
  return {version:npm[names[0]].version,entry:'node_modules/'+entry,assets:names.map(name=>({...npm[name],module:name}))}
}
export const packages:Record<string,Bundle>={
  u2netp:subjectModel,
  sharp:library(['sharp','@img/colour','semver','detect-libc','@img/sharp-win32-x64'],'@img/sharp-win32-x64/lib/sharp-win32-x64-'+npm.sharp.version+'.node'),
  canvas:library(['@napi-rs/canvas','@napi-rs/canvas-win32-x64-msvc'],'@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node'),
  pdfjs:library(['pdfjs-dist'],'pdfjs-dist/legacy/build/pdf.mjs'),
  fd:cliBundle('fd',cli.fd.entries.fd),
  rg:cliBundle('rg',cli.rg.entries.rg),
  ffmpeg:cliBundle('ffmpeg',cli.ffmpeg.entries.ffmpeg),
  ffprobe:{...cliBundle('ffmpeg',cli.ffmpeg.entries.ffprobe),base:'ffmpeg'},
  pandoc:single('3.15','https://github.com/jgm/pandoc/releases/download/3.15/pandoc-3.15-windows-x86_64.zip',46261717,'e2a4ef90759932b574f4e4afcf624b7f8b9b14cbba8744e86266a9096d351247','pandoc-3.15/pandoc.exe'),
  whisper:single('1.9.6','https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',9168428,'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b','Release/whisper-cli.exe',{select:['Release/whisper-cli.exe','Release/ggml*.dll','Release/whisper.dll']}),
  'whisper-model':single('tiny','https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin',77691713,'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21','ggml-tiny.bin'),
  tesseract:{
    version:'5.5.3',entry:'tesseract.exe',
    assets:[
      {url:'https://github.com/tesseract-ocr/tesseract/releases/download/5.5.3/tesseract-ocr-w64-setup-5.5.3.20260724.exe',size:26573224,sha256:'bee9e3434bd94fd65387d9be28cd467a41f61b1275383b55b0f59a1331270ae4'},
      {url:'https://github.com/ip7z/7zip/releases/download/26.02/7z2602-x64.exe',size:1657896,sha256:'6745fa76dc2ea031596d8678f6f6b99c3c1b435b4164a63485adbbc7b8d82ef0'},
      {url:'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/chi_sim.traineddata',size:2469156,sha256:'a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730'},
      {url:'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/eng.traineddata',size:4113088,sha256:'7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2'},
    ]
  }
}
export function dirFor(root:string,id:string) {
  if (!Object.hasOwn(packages,id)) throw new Error('不支持此组件')
  return join(root,packages[id].base??id)
}
export function packageSize(id:string) {return packages[id].assets.reduce((sum,a)=>sum+a.size,0)}
export const archiveName=(asset:Asset)=>basename(new URL(asset.url).pathname)
