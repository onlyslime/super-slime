import {build} from 'esbuild'
import assert from 'node:assert/strict'

// Keep the mobile entry a single document. Include the inline worker in the
// license scanner's dependency graph even though the host sees only HTML.
export async function mobileWorker(write=false){
  const bundle=await build({
    entryPoints:['mobile/plugins/text/long.worker.ts'],platform:'browser',target:'chrome120',format:'iife',
    bundle:true,write:false,minify:true,metafile:true,legalComments:'eof',charset:'utf8',
    outfile:'dist/mobile-raw/text.worker.js',supported:{'inline-script':true},
  })
  assert.equal(bundle.outputFiles.length,1)
  const file=bundle.outputFiles[0]
  const source=file.text
  assert(source.length>0&&!/\beval\(|new Function\(|\bimport\(/.test(source))
  if(write){
    const {mkdir,writeFile}=await import('node:fs/promises')
    await mkdir('dist/mobile-raw',{recursive:true})
    await writeFile(file.path,file.contents)
  }
  return {
    define:{__SLIME_TEXT_WORKER__:JSON.stringify(source)},
    audit(meta){
      for(const key of ['inputs','outputs'])meta[key]={...bundle.metafile[key],...meta[key]}
    }
  }
}
