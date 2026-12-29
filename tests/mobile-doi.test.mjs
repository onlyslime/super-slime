import test,{afterEach} from 'node:test'
import assert from 'node:assert/strict'
import {tsImport} from 'tsx/esm/api'
const {default:[tool]}=await tsImport('../mobile/plugins/doi.ts',import.meta.url)
const sample='10.1038/nphys1170'
const entry={DOI:sample,title:['文献样本'],author:[{given:'Yu',family:'Zhou'}],'container-title':['物理期刊'],published:{'date-parts':[[2026,2,7]]}}
const setup=(mode='later')=>{
  const calls=[],cancels=[]
  globalThis.window=Object.assign(new EventTarget(),{setTimeout,clearTimeout})
  globalThis.SuperSlimeAndroid={
    requestDoi:(id,doi)=>{calls.push({id,doi});return mode!=='refuse'},
    cancelDoi:id=>{cancels.push(id);return true}
  }
  const emit=(state='ok',data=entry,id=calls.at(-1)?.id)=>window.dispatchEvent(new CustomEvent('super-slime-doi',
    {detail:{state,id,json:typeof data==='string'?data:JSON.stringify({status:'ok',message:data})}}))
  return {calls,cancels,emit}
}
afterEach(()=>{delete globalThis.window;delete globalThis.SuperSlimeAndroid})
const run=(text,lookup=true,signal=new AbortController().signal)=>tool.run({files:[],text,signal,options:{lookup},progress(){}})
test('DOI 本地编号转换、输入类型与范围检查均不调用原生查询',async()=>{
  const {calls}=setup()
  assert.equal((await run(' '+sample+' ',false)).text,'https://doi.org/'+sample)
  for(const text of ['','user@example.org','https://doi.org/'+sample,'10.234/1','10.1234/x?a=b','10.1000/../x','10.1000//x','10.1234/---','10.1000/文献',sample+'\n'+sample,'10.1000/'+'a'.repeat(300)]){
    await assert.rejects(run(text),/纯 DOI/)
  }
  await assert.rejects(run(sample,true,AbortSignal.abort()),{name:'AbortError'})
  assert.deepEqual(calls,[])
})
test('仅匹配当前请求 ID，核对返回 DOI、作者总数、日期与显示文本',async()=>{
  const {calls,emit}=setup()
  const result=run(' '+sample+'\n')
  assert.equal(calls.length,1)
  assert.equal(calls[0].doi,sample)
  assert.match(calls[0].id,/^[a-f0-9-]{36}$/)
  emit('ok',{},crypto.randomUUID())
  emit()
  const item=await result
  assert.match(item.text,/Yu Zhou/)
  assert.ok(item.table.rows.some(([key,value])=>key==='发表日期'&&value==='2026-02-07'))
  const many=run(sample)
  emit('ok',{...entry,authorCount:150,author:Array(40).fill(entry.author[0])})
  assert.match((await many).text,/等 150 人/)
  const wrong=run(sample)
  emit('ok',{DOI:'10.1000/nonmatching'})
  await assert.rejects(wrong,/不符/)
  assert.equal(new Set(calls.map(c=>c.id)).size,3)
})
test('原生拒绝、用户取消、异常响应和限流均无自动重发，处理后仍能再次本地使用',async()=>{
  const {calls,cancels,emit}=setup()
  const abort=new AbortController()
  const waiting=run(sample,true,abort.signal)
  abort.abort()
  emit()
  await assert.rejects(waiting,{name:'AbortError'})
  assert.deepEqual(cancels,[calls[0].id])
  const dismissed=run(sample)
  emit('cancelled')
  await assert.rejects(dismissed,{name:'AbortError'})
  for(const [state,expected]of [['not-found',/未收录/],['limited',/稍后/],['timeout',/超时/],['ok',/无法核对/],['error',/无法连接/],['unknown',/无法连接/]]){
    const task=run(sample)
    emit(state,'<raw>')
    await assert.rejects(task,expected)
  }
  assert.equal(calls.length,8)
  const failure=setup('refuse')
  await assert.rejects(run(sample),/Android 应用/)
  assert.equal(failure.calls.length,1)
  delete globalThis.SuperSlimeAndroid
  await assert.rejects(run(sample),/Android 应用/)
  assert.match((await run(sample,false)).summary,/未联网/)
})
