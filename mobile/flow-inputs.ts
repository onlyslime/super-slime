import {partName,partSource} from '../src/shared/file-parts.js'
import type {Step} from '../src/shared/types.js'

// Only names matter to the preflight. A null result defers the rest of the
// workflow until the preceding tool has produced and validated actual files.
type Names=readonly Pick<File,'name'>[]
const output=(name:string):Names=>[{name}]
const nonPdf=new Set(['pdf.images','pdf.toImages','pdf.visual','pdf.text','pdf.ocr'])

export function nextInputs({id,options={}}:Step,files:Names):Names|null {
  if(id==='image.qrcode')return output(options.format==='svg'?'code.svg':'code.png')
  if(id==='file.unzip')return null
  if(!files.length)return files
  // Without "keep", a renamed book.pdf.001 only retains .001. A following
  // merge cannot infer .pdf from the discarded portion of the filename.
  if(id==='file.rename')return options.keep?files:files.map(f=>({name:'copy'+(f.name.match(/\.[^.]+$/)?.[0]??'')}))
  if(id==='file.split')return output(partName(files[0].name,1,1))
  if(id==='file.merge')return output(String(options.name??'').trim()||partSource(files[0].name))
  const pdf=id==='document.convert'?options.target==='pdf':id.startsWith('pdf.')&&!nonPdf.has(id)
  return output(pdf?'output.pdf':'output')
}
