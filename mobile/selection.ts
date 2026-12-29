import {selectionProblem} from './file-limits.js'
import {extension} from './io.js'
import {headerMismatch} from '../src/shared/signatures.js'
import type {MobileTool} from './plugin.js'
import {imageInfo} from './plugins/images/canvas.js'
import {countCutoutPixels} from './plugins/cutout/limits.js'
import {checkPdfImage} from './plugins/pdf/image-input.js'
import {speechSource} from './plugins/speech/source.js'
import {parse as parseSubtitle,subtitlePair} from './plugins/subtitles/parse.js'
import {inspect} from './plugins/av.js'

// Only local checks here. The same processing engines still validate fully when
// the job runs. Caching a successful preflight never retains the File itself.
interface Checked {pixels?:number; seconds?:number}
const checked=new WeakMap<File,Map<string,Checked>>()
export function selectionLimits(tool:MobileTool,files:File[]){
  const problem=selectionProblem(tool,files)
  if(problem)throw Error(problem)
}
export async function checkSelection(tool:MobileTool,files:File[],signal:AbortSignal){
  signal.throwIfAborted()
  selectionLimits(tool,files)
  // Renames preserve both the bytes and extension, unlike actual conversions.
  const id=tool.flow?.steps.find(step=>step.id!=='file.rename')?.id??tool.id
  const image=['image.scan','image.exif','image.cutout','pdf.ocr'].includes(id)
  const speech=id==='audio.transcribe'||id==='video.transcribe'
  if(!image&&!speech&&id!=='audio.denoise'&&!id.startsWith('pdf.')&&!id.startsWith('video.'))return
  // Let the first half be added independently. Reject two videos or two subtitle
  // files as soon as both are present, before requesting the video engine.
  if(id==='video.subtitle-add'&&files.length>=2)subtitlePair(files)
  let pixels=0,seconds=0
  for(const file of files){
    signal.throwIfAborted()
    const accepted=checked.get(file)??new Map<string,Checked>()
    let meta=accepted.get(id)
    if(!meta){
      if(!file.size)throw Error('文件为空 · '+file.name)
      const ext=extension(file.name)
      meta={}
      if(id==='pdf.fromImages'){
        await checkPdfImage(file)
      }else if(image&&ext!=='pdf'){
        const info=await imageInfo(file)
        if(id==='pdf.ocr'&&info.format==='gif')throw Error('文字识别暂不支持 GIF')
        meta.pixels=info.width*info.height
      }else if(speech){
        await speechSource(file,id==='video.transcribe'?'video':'audio',signal)
      }else if(id==='audio.denoise'){
        meta.seconds=(await inspect(file,'audio',signal,60)).seconds
      }else if(id==='video.subtitle-add'&&ext!=='webm'){
        await parseSubtitle(file)
      }else{
        const first=new Uint8Array(await file.slice(0,1024).arrayBuffer())
        const error=headerMismatch(ext,first)
        if(error)throw Error(error+' · '+file.name)
      }
      signal.throwIfAborted()
      accepted.set(id,meta)
      checked.set(file,accepted)
    }
    // Totals depend on the current list even when every member was checked before.
    if(id==='image.cutout')pixels=countCutoutPixels(pixels,meta.pixels??0)
    if(id==='audio.denoise'&&(seconds+=meta.seconds??0)>120.05)throw Error('整批录音最多 120 秒，请分批处理')
  }
}
