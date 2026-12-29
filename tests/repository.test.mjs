import assert from 'node:assert/strict'
import {test} from 'node:test'
import {brotliCompressSync} from 'node:zlib'
import {sha} from '../scripts/modules.mjs'
import {checkLibrary} from '../scripts/check-library.mjs'

function fixture(patch=()=>{}){
  const files=new Map()
  const content=Buffer.from('export default "测试"')
  const body=brotliCompressSync(content)
  const entry={path:'plugins/test.mjs',codec:'br',key:sha(body),hash:sha(content),size:body.length,bytes:content.length,imports:['vendor/test.cjs']}
  const remote={path:'vendor/test.cjs',key:sha('test'),hash:sha('test'),size:4,bytes:4,imports:[],remote:'https://cdn.jsdelivr.net/npm/example@1.0.0/index.js'}
  const version='5.8.1'
  const initial={'test.text':[entry.path]}
  const parts={[entry.path]:entry,[remote.path]:remote}
  const lib={parts,initial,version,platform:'windows',repository:''}
  const file='modules/'+entry.key+'.ssm'
  files.set(file,body)
  files.set('main/tools.json',Buffer.from(JSON.stringify({version,tools:[{id:'test.text'}],development:false})))
  patch({entry,remote,file,files,lib,initial})
  lib.revision=sha(JSON.stringify({parts,initial})).slice(0,20)
  for(const key of ['main','modules'])files.set(key+'/library.json',Buffer.from(JSON.stringify(lib)))
  return checkLibrary(files,{version,tools:1})
}

test('组件清单逐一核对入口、依赖、压缩数据、解压内容与多余文件',()=>{
  assert.equal(fixture().length,1)
  for(const patch of [
    ({entry})=>entry.imports.push('missing'),
    ({file,files})=>files.delete(file),
    ({files})=>files.set('modules/extra',Buffer.from('unrelated')),
    ({file,files})=>files.get(file).fill(0),
    ({entry})=>entry.hash='0'.repeat(64),
    ({entry})=>entry.bytes--,
    ({initial})=>initial['test.text']=['vendor/test.cjs'],
    ({lib})=>lib.repository='https://example.org/'
  ])assert.throws(()=>fixture(patch))
})

test('下载地址限定在版本固定的原始 CDN 路径，按需资源不能混入压缩包',()=>{
  for(const url of [
    'http://cdn.jsdelivr.net/npm/example@1.0.0/index.js','https://other.example.org/',
    'https://cdn.jsdelivr.net/npm/x@latest/lib.js','https://cdn.jsdelivr.net/npm/x@1.0.0/../data.js',
    'https://cdn.jsdelivr.net/npm/x@1.0.0/lib.js?q=1','https://user@cdn.jsdelivr.net/npm/x@1.0.0/lib.js'
  ])assert.throws(()=>fixture(({remote})=>remote.remote=url))
  assert.throws(()=>fixture(({remote,files})=>files.set('modules/'+remote.key+'.ssm',Buffer.from('test'))),/不得预装/)
  assert.throws(()=>fixture(({remote})=>remote.key='a'.repeat(64)))
})
