import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import plugins from '../examples/normalize.js'
import {executeForTest} from '../src/main/execution.js'

test('documented plug-in uses real field defaults, validation, cancellation and both line endings',async()=>{
  const [p]=plugins
  const text='中文 A\r\nB\rC\n'
  const run=(ending?:string,signal?:AbortSignal)=>executeForTest(p,{text,options:ending?{ending}:{},dir:tmpdir()},signal)
  assert.equal((await run()).text,'中文 A\nB\nC\n')
  assert.equal((await run('crlf')).text,'中文 A\r\nB\r\nC\r\n')
  await assert.rejects(run('unsupported'))
  await assert.rejects(run('lf',AbortSignal.abort()),{name:'AbortError'})
  assert.equal((await run('lf')).text,'中文 A\nB\nC\n')
})
