// Keep release builds offline. Refresh the small segment list only after the
// new archive length and SHA-256 have been checked against Node's release.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const path='host/runtime.json'
const spec=JSON.parse(await readFile(path,'utf8'))
const digest=b=>createHash('sha256').update(b).digest('hex')
const blockSize=1024**2
const update=process.argv.includes('--write')
const root=process.env.SUPER_SLIME_RUNTIME_ARCHIVES||'.cache/engines'
assert.match(spec.name,/^node-v\d+\.\d+\.\d+-win-x64$/)
for(const format of ['7z','zip']){
  const body=await readFile(join(root,spec.name+'.'+format))
  assert.equal(body.length,Number(spec[format+'Size']),format+' 归档长度不匹配')
  assert.equal(digest(body),spec[format],format+' 归档校验失败')
  const hashes=[]
  for(let pos=0;pos<body.length;pos+=blockSize)hashes.push(digest(body.subarray(pos,pos+blockSize)))
  const key=format+'Blocks'
  if(update)spec[key]=hashes.join(',')
  else assert.equal(spec[key],hashes.join(','),format+' 分块校验表不匹配')
  console.log(format,body.length,hashes.length+' 个 1 MiB 分块（含尾块）')
}
if(update)await writeFile(path,JSON.stringify(spec,null,2)+'\n')
