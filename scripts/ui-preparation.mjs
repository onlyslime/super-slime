// Use the installed package's real adapters, throttled on loopback. The Markdown
// table tool needs just its adapters and CSV parser, so this test stays offline.
import {createServer} from 'node:http'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
import {once} from 'node:events'
import assert from 'node:assert/strict'

export async function exercisePreparation({page,rpc,q,shot}) {
  const original=(await rpc('features')).result
  assert.ok(original.modular&&original.local&&original.providers?.length)
  const root=original.source
  const repository=(await rpc('boot')).result.settings.repository||''
  const manifest=JSON.parse(await readFile(join(root,'library.json'),'utf8'))
  const id='dev.table',name='Markdown 表格'
  assert.ok(!original.cached.includes(id),'首次使用测试需要新的独立测试目录')
  const allowed=new Set()
  function visit(name){
    const p=manifest.parts[name]
    if(allowed.has(p.key))return
    assert.ok(!p.remote,'测试工具不应访问外部地址')
    allowed.add(p.key)
    p.imports.forEach(visit)
  }
  manifest.initial[id].forEach(visit)
  const calls=[]
  let pause=true,error,interrupted=0
  const server=createServer(async(req,res)=>{
    try {
      assert.equal(req.method,'GET')
      assert.equal(req.headers.referer,undefined)
      assert.equal(req.headers.cookie,undefined)
      assert.match(req.url,/^\/[a-f0-9]{64}\.ssm$/)
      const id=req.url.slice(1,-4)
      assert.ok(allowed.has(id),'unexpected tool component '+id)
      calls.push(id)
      const bytes=await readFile(join(root,id+'.ssm'))
      res.writeHead(200,{'content-length':bytes.length,'content-type':'application/octet-stream'})
      if(pause){
        res.on('close',()=>{if(!res.writableFinished)interrupted++})
        res.write(bytes.subarray(0,Math.floor(bytes.length/2)))
      }
      else res.end(bytes)
    }catch(e){error=e;res.writeHead(400);res.end()}
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    const url='http://127.0.0.1:'+server.address().port+'/'
    assert.equal((await rpc('settings',{repository:url})).result.repository,url)
    await q.fill(name)
    const tool=page.locator('[data-tool="'+id+'"] .tool-link')
    const before=await tool.innerText()
    assert.equal(before,name)
    assert.equal(calls.length,0)
    await tool.click()
    await page.waitForFunction(()=>Number(document.querySelector('.prepare-track')?.getAttribute('aria-valuenow'))>=40)
    await page.keyboard.press('Escape')
    await tool.waitFor()
    for(let i=0;i<60&&!interrupted;i++)await page.waitForTimeout(50)
    assert.equal(interrupted,1,'离开页面应关闭过期的请求')
    assert.equal(calls.length,1)
    assert.equal((await rpc('features')).result.cached.includes(id),false)
    await tool.click()
    const bar=page.getByRole('progressbar',{name:'正在准备'})
    await page.waitForFunction(()=>Number(document.querySelector('.prepare-track')?.getAttribute('aria-valuenow'))>=40)
    const input=page.getByLabel('输入内容',{exact:true})
    const sample='名称,数量\n样本,42'
    const expected='| 名称 | 数量 |\n| --- | --- |\n| 样本 | 42 |'
    await input.fill(sample)
    assert.equal(await page.locator('.modal,.alert').count(),0)
    assert.deepEqual(await bar.evaluate(el=>[el.getBoundingClientRect().height,el.parentElement.parentElement.scrollWidth>el.parentElement.parentElement.clientWidth+1]),[2,false])
    await shot('preparing')
    await page.getByRole('button',{name:'取消准备'}).click()
    const resume=page.getByRole('button',{name:'继续准备'})
    await resume.waitFor()
    assert.equal(await input.inputValue(),sample)
    assert.equal(await page.locator('.alert').count(),0)
    assert.equal(calls.length,2)
    assert.equal((await rpc('features')).result.cached.includes(id),false)
    await shot('paused')
    pause=false
    await resume.click()
    const run=page.getByRole('button',{name:/开始处理/})
    await run.click()
    const result=page.locator('.result-text')
    await result.waitFor()
    assert.equal(await result.innerText(),expected)
    assert.ok((await rpc('features')).result.cached.includes(id))
    assert.equal(calls.length,allowed.size+2)
    assert.deepEqual(new Set(calls),allowed)
    // Return to the catalog to compare the actual card with its pre-download state.
    await page.getByTitle('返回 (Esc)').click()
    await q.fill('')
    await q.fill(name)
    assert.equal(await tool.innerText(),before)
    await tool.click()
    await input.fill(sample)
    await run.click()
    await result.waitFor()
    assert.equal(await result.innerText(),expected)
    assert.equal(calls.length,allowed.size+2)
    if(error)throw error
    console.log('选择前零请求，离开工作区自动停止，慢速传输期间可编辑，暂停与继续保留输入。仅访问 Markdown 表格的 '+allowed.size+' 个文件，重开复用，入口文案相同')
  }finally{
    await rpc('settings',{repository})
    server.closeAllConnections()
    await new Promise(r=>server.close(r))
  }
}
