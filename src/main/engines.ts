import { join, isAbsolute, resolve, delimiter, basename, dirname } from 'node:path'
import { existsSync, statSync, readFileSync, lstatSync } from 'node:fs'
import { createRequire } from 'node:module'
import { packages, packageSize, dirFor } from './packages.js'
import { stat, readdir } from 'node:fs/promises'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import type { Engine } from '../shared/types.js'

const run=promisify(execFile)
interface Descriptor extends Engine { exe:string; flags?:string[]; model?:boolean }
export const catalogue:Descriptor[]=[
  {id:'sharp',name:'Sharp · 图像处理',repo:'lovell/sharp',url:'https://github.com/lovell/sharp',license:'Apache-2.0，原生库含 LGPL-3.0+',description:'图片转换、编辑、压缩与取色',exe:'sharp',library:true},
  {id:'canvas',name:'Canvas · 图形渲染',repo:'Brooooooklyn/canvas',url:'https://github.com/Brooooooklyn/canvas',license:'MIT 及 Skia 第三方许可',description:'PDF 页面渲染与图片中文水印',exe:'@napi-rs/canvas',library:true},
  {id:'pdfjs',name:'PDF.js',repo:'mozilla/pdf.js',url:'https://github.com/mozilla/pdf.js',license:'Apache-2.0 及字体、编解码许可',description:'PDF 阅读、文字提取与页面对比',exe:'pdfjs-dist',library:true},
  {id:'ffmpeg',name:'FFmpeg',repo:'FFmpeg/FFmpeg',url:'https://ffmpeg.org/download.html',license:'LGPL / GPL，依构建而定',description:'视频与音频处理',exe:'ffmpeg.exe',flags:['-version']},
  {id:'ffprobe',name:'FFprobe',repo:'FFmpeg/FFmpeg',url:'https://ffmpeg.org/download.html',license:'同 FFmpeg 构建',description:'读取媒体流、编码与时长',exe:'ffprobe.exe',flags:['-version']},
  {id:'tesseract',name:'Tesseract OCR',repo:'tesseract-ocr/tesseract',url:'https://github.com/tesseract-ocr/tesseract/releases',license:'Apache-2.0',description:'本地文字识别，需要对应语言包',exe:'tesseract.exe'},
  {id:'pandoc',name:'Pandoc',repo:'jgm/pandoc',url:'https://github.com/jgm/pandoc/releases',license:'GPL-2.0-or-later',description:'扩展文档格式转换',exe:'pandoc.exe'},
  {id:'whisper',name:'whisper.cpp',repo:'ggml-org/whisper.cpp',url:'https://github.com/ggml-org/whisper.cpp/releases',license:'MIT',description:'本地语音转文字，需另选模型',exe:'whisper-cli.exe'},
  {id:'whisper-model',name:'Whisper 语音模型',repo:'ggml-org/whisper.cpp',url:'https://huggingface.co/ggerganov/whisper.cpp',license:'MIT',description:'多语言 GGML 模型，建议先使用 tiny',exe:'ggml-tiny.bin',model:true},
  {id:'u2netp',name:'U²-NetP · 智能抠图',repo:'xuebinqin/U-2-Net',url:'https://github.com/xuebinqin/U-2-Net',license:'原模型 Apache-2.0，ONNX 转换与数据集条款另核',description:'Xuebin Qin 等 · Windows ML 本地主体分割',exe:'u2netp.onnx',model:true,library:true},
  {id:'fd',name:'fd',repo:'sharkdp/fd',url:'https://github.com/sharkdp/fd/releases',license:'MIT / Apache-2.0',description:'快速搜索文件名',exe:'fd.exe'},
  {id:'rg',name:'ripgrep',repo:'BurntSushi/ripgrep',url:'https://github.com/BurntSushi/ripgrep/releases',license:'MIT / Unlicense',description:'目录全文搜索',exe:'rg.exe'}
]
export function candidateDirs() {
  return [...new Set([
    ...(process.env.PATH??'').split(delimiter).map(p=>p.replaceAll('"','')),
    join(process.env.ProgramFiles??'C:\\Program Files','Tesseract-OCR'),
    join(process.env.ProgramFiles??'C:\\Program Files','Pandoc'),
    join(process.env.LOCALAPPDATA??'', 'Pandoc'),
    join(process.env.LOCALAPPDATA??'','Microsoft','WinGet','Links')
  ].filter(p=>isAbsolute(p)&&!p.startsWith('\\\\')&&resolve(p)!==process.cwd()))]
}
const isFile=(p:string)=>{try{return isAbsolute(p)&&statSync(p).isFile()}catch{return false}}
async function measure(path:string):Promise<number> {
  const items=await readdir(path,{withFileTypes:true})
  let total=0
  for(const item of items) {
    const full=join(path,item.name)
    if(item.isFile()) total+=(await stat(full)).size
    else if(item.isDirectory()&&!item.isSymbolicLink()) total+=await measure(full)
  }
  return total
}
export class Engines {
  root:string
  paths:()=>Record<string,string>
  detected:Engine[]=[]
  development:boolean
  constructor(root:string,paths:()=>Record<string,string>,development=false){this.root=join(root,'engines');this.paths=paths;this.development=development;this.scan()}
  managed(id:string) {return dirFor(this.root,id)}
  modulePath(){return catalogue.filter(e=>e.library&&!e.model).map(e=>join(this.managed(e.id),'node_modules')).join(delimiter)}
  scan() {
    const dirs=candidateDirs(), custom=this.paths()
    const previous=this.detected
    this.detected=catalogue.map(spec=>{
      const {exe,flags,model,...meta}=spec
      const pkg=packages[spec.id]
      const entry:Engine={...meta,packageId:pkg.base??spec.id,packageSize:packageSize(spec.id),available:pkg.version,sources:pkg.assets.map(a=>a.url)}
      const parent=this.managed(spec.id)
      const managed=join(parent,pkg.entry)
      if(isFile(managed)){
        try{
          const info=JSON.parse(readFileSync(join(parent,'super-slime-component.json'),'utf8'))
          if(info.id===entry.packageId&&info.owner==='super-slime'&&!lstatSync(parent).isSymbolicLink()) {
            entry.managed=true;entry.packageVersion=info.version;entry.hasUpdate=info.version!==pkg.version
          }
        }catch{}
      }
      const chosen=custom[spec.id]
      if(chosen&&!spec.library) {
        if(!isFile(chosen)) return {...entry,error:'指定路径已失效，请重新选择'}
        return {...entry,path:chosen,source:'custom'}
      }
      if(entry.managed) return {...entry,path:managed,source:'managed',version:entry.packageVersion}
      if(spec.library) {
        if(this.development&&!spec.model){
          try{return {...entry,path:createRequire(import.meta.url).resolve(exe),source:'development',version:pkg.version}}catch{}
        }
        return entry
      }
      const pair=spec.id==='ffprobe'?custom.ffmpeg:spec.id==='ffmpeg'?custom.ffprobe:undefined
      const path=model?undefined:[...(pair?[dirname(pair)]:[]),...dirs].map(dir=>join(dir,exe)).find(isFile)
      return path?{...entry,path,source:'system'}:entry
    })
    // A filesystem scan cannot prove a previously failed executable now
    // runs. Keep that finding until a fresh probe or a change of path.
    for(const item of this.detected){
      if(!item.path)continue
      const prior=previous.find(old=>old.id===item.id&&old.path===item.path&&old.source===item.source&&old.packageVersion===item.packageVersion)
      if(prior?.error)item.error=prior.error
      else if(prior){
        if(prior.size!==undefined)item.size=prior.size
        if(prior.version)item.version=prior.version
      }
    }
    return this.detected
  }
  resolve():Record<string,string>{return Object.fromEntries(this.detected.filter(e=>e.path&&!e.error).map(e=>[e.id,e.path!]))}
  async probe(only?:ReadonlySet<string>,signal?:AbortSignal) {
    const list=this.scan()
    await Promise.all(list.map(async item=>{
      if(!item.path||only&&!only.has(item.id)) return
      try {
        delete item.error
        if(item.source==='custom'||item.source==='system')delete item.version
        delete item.size
        const spec=catalogue.find(x=>x.id===item.id)!
        if(item.source==='custom')this.validate(item.id,item.path)
        item.size=item.source==='managed'?await measure(this.managed(item.id)):(await stat(item.path)).size
        if(spec.library)return
        if(spec.model){item.version=basename(item.path);return}
        signal?.throwIfAborted()
        const {stdout,stderr}=await run(item.path,spec.flags??['--version'],{signal,timeout:6000,windowsHide:true,maxBuffer:1024*1024,cwd:dirname(item.path)})
        const line=(stdout||stderr).trim().split(/\r?\n/)[0]
        item.version=line?.match(/\d+(?:\.\d+)+(?:[-.][a-z0-9]+)*/i)?.[0]??'可用'
      } catch {if(!signal?.aborted)item.error='无法运行，请确认版本或重新选择'}
    }))
    return list
  }
  validate(id:string,path:string) {
    const item=catalogue.find(x=>x.id===id)
    if(!item || item.library || !isFile(path) || path.startsWith('\\\\') || !(item.model?/\.bin$/i.test(path):basename(path).toLowerCase()===item.exe)) throw new Error('请选择本地 '+(item?.model?'GGML .bin 模型':item?.exe??'组件文件'))
  }
}
