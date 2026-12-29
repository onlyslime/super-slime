// Verify the actual Windows archive, including the bodies of its local chunks.
// A component must have exactly one source, local or on demand.
import assert from 'node:assert/strict'
import {brotliDecompressSync} from 'node:zlib'
import {sha} from './modules.mjs'

const digest=/^[a-f0-9]{64}$/
const cdn=/^https:\/\/cdn\.jsdelivr\.net\/npm\/(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:[-+][\w.-]+)?\/(?:[\w.-]+\/)*[\w.-]+\.(?:js|cjs|woff2)$/

export function checkLibrary(files,checks){
  const read=name=>JSON.parse(files.get(name))
  const {tools,version,development}=read('main/tools.json')
  const lib=read('main/library.json')
  assert.deepEqual(read('modules/library.json'),lib)
  assert.equal(lib.platform,'windows')
  assert.equal(version,checks.version)
  assert.equal(lib.version,version)
  assert.equal(lib.repository,'','发行包不应携带自定义模块地址')
  assert.equal(development,false)
  assert.equal(tools.length,checks.tools)
  const {parts,initial}=lib
  assert.equal(sha(JSON.stringify({parts,initial})).slice(0,20),lib.revision,'组件目录摘要不符')
  assert.deepEqual(Object.keys(initial).sort(),tools.map(t=>t.id).sort())
  const present=new Set([...files.keys()].filter(name=>name.startsWith('modules/')&&name!=='modules/library.json'))
  const expected=new Set()
  const remote=[]
  for(const [name,part] of Object.entries(parts)){
    assert.equal(name,part.path)
    assert.match(part.key,digest)
    assert.match(part.hash,digest)
    assert.ok(Number.isSafeInteger(part.bytes)&&part.bytes>0&&part.bytes<=20*1024*1024)
    assert.ok(Number.isSafeInteger(part.size)&&part.size>0)
    assert.ok(Array.isArray(part.imports)&&part.imports.every(id=>Object.hasOwn(parts,id)),name+' 缺少依赖')
    const file='modules/'+part.key+'.ssm'
    if(part.remote!==undefined){
      assert.match(name,/^vendor\/[\w.-]+\.(?:cjs|woff2)$/)
      assert.match(part.remote,cdn,'未识别的下载地址')
      assert.equal(new URL(part.remote).href,part.remote,'下载地址必须规范化')
      assert.equal(part.key,part.hash)
      assert.equal(part.size,part.bytes)
      assert.ok(!part.codec&&!present.has(file),'按需组件不得预装')
      remote.push(part)
    }else{
      assert.match(name,/^(?:chunks|plugins)\/[\w.-]+\.mjs$/)
      assert.equal(part.codec,'br')
      const encoded=files.get(file)
      assert.ok(encoded, '缺少本地组件 '+name)
      assert.equal(encoded.length,part.size)
      assert.equal(sha(encoded),part.key,name)
      const bytes=brotliDecompressSync(encoded,{maxOutputLength:part.bytes})
      assert.equal(bytes.length,part.bytes)
      assert.equal(sha(bytes),part.hash,name)
      expected.add(file)
    }
  }
  assert.deepEqual(present,expected,'压缩包含有无关的组件文件')
  for(const [id,entries] of Object.entries(initial)){
    assert.ok(Array.isArray(entries)&&entries.length>0&&entries.every(n=>Object.hasOwn(parts,n)),'工具入口不存在 '+id)
    assert.match(entries[0],/^plugins\//)
  }
  assert.ok(remote.length&&expected.size)
  return remote
}
