import type { Options, Tool } from './plugin.js'

/** Only engine choices and fixed output selectors belong in a preparation request. */
export function preparationOptions(id:string,options:Options={}):Options {
  const pick=(key:string,allowed:string[]):Options=>{
    const value=options[key]
    return typeof value==='string'&&allowed.includes(value)?{[key]:value}:{}
  }
  switch(id){
    case 'document.convert': return pick('target',['docx','html','pdf','md'])
    case 'pdf.ocr': return pick('format',['txt','pdf'])
    case 'pdf.compress': return pick('mode',['structure','photos','scan'])
    case 'file.search':
    case 'file.grep': return pick('engine',['auto','local','cli'])
    default: return {}
  }
}

/** The workflow catalog lists possible extensions. A selected output has just one. */
export function nextInputs(tool:Tool,options:Options={}):string[] {
  const key=tool.id==='document.convert'?'target':tool.id==='pdf.ocr'?'format':undefined
  if(key){
    const selected=options[key]??tool.fields?.find(field=>field.key===key)?.default
    if(typeof selected==='string'&&tool.produces?.includes(selected))return ['output.'+selected]
  }
  return tool.produces?.map(ext=>'output.'+ext)??[]
}

// A rename or binary merge has no fixed output type. Delay the next file
// decoder until the preceding step has returned a real file with a known header.
// This also keeps an invalid combination from activating large optional engines.
export function phaseEnd(tools:Tool[],start=0) {
  for(let i=start+1;i<tools.length;i++){
    const previous=tools[i-1],next=tools[i]
    if(previous.output==='files'&&!previous.produces?.length&&!previous.producesDirectories&&
      next.input==='files'&&['pdf','document','image','video','audio'].includes(next.category))return i
  }
  return tools.length
}

/** Some PDF and document tools only need the renderer for specific inputs or modes. */
export function dependencies(tool:Tool,options:Options={},files:string[]=[]):string[] {
  const required=new Set(tool.engines??[])
  if(tool.category==='image'&&tool.id!=='image.qrcode') required.add('sharp')
  if(tool.id==='image.watermark')required.add('canvas')
  if(tool.id==='pdf.fromImages')required.add('sharp')
  if(tool.id==='pdf.compress'&&options.mode==='photos')required.add('sharp')
  if(options.engine==='cli'&&tool.id==='file.search')required.add('fd')
  if(options.engine==='cli'&&tool.id==='file.grep')required.add('rg')
  const hasPDF=files.some(file=>/\.pdf$/i.test(file))
  if(['pdf.toImages','pdf.text','pdf.compare','pdf.images','pdf.visual'].includes(tool.id)
    ||(tool.id==='pdf.compress'&&options.mode==='scan')
    ||(hasPDF&&['document.convert','document.extract','pdf.ocr'].includes(tool.id))){
    required.add('pdfjs')
    required.add('canvas')
  }
  if(tool.id==='pdf.ocr'&&files.some(file=>!/\.pdf$/i.test(file)))required.add('sharp')
  return [...required]
}
