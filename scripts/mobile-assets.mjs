// Optional test fixtures. Release builds never need the WASM/weight files.
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {vendors} from './vendor-mobile.mjs'
import {requestVendor} from './mobile-source.mjs'
import pins from './mobile-assets.json' with {type:'json'}

const ids=new Set(pins.map(a=>a.id))
const root=process.env.SUPER_SLIME_MOBILE_ASSETS||'.cache/mobile-assets'
const pathFor=a=>ids.has(a.id)?join(root,a.url.split('/').pop()):
  join('node_modules',a.package||a.id,a.url.split('@'+a.version+'/')[1])
function verify(a,buffer){
  if(buffer.length!==a.size||createHash('sha256').update(buffer).digest('hex')!==a.hash)throw Error('本地校验失败 '+a.id)
  return buffer
}
export async function readVendor(a){
  try{return verify(a,await readFile(pathFor(a)))}
  catch(e){
    if(e.code!=='ENOENT'||!ids.has(a.id))throw e
    throw Error('缺少 '+a.id+' 测试原件。可执行 node scripts/mobile-assets.mjs --prepare')
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const prepare=process.argv.includes('--prepare')
  const inventory=await vendors()
  if(prepare)await mkdir(root,{recursive:true})
  for(const id of ids) {
    const a=inventory[id]
    try{await readVendor(a)}
    catch(error){
      if(!prepare)throw error
      const r=await requestVendor(a)
      const bytes=[]
      let total=0
      for await(const data of r.body){
        total+=data.length
        if(total>a.size)throw Error('接收超出限制 '+id)
        bytes.push(data)
      }
      await writeFile(pathFor(a),verify(a,Buffer.concat(bytes)),{flag:'wx'})
    }
    console.log(id,a.size,'verified')
  }
}
