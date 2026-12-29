import {after,before,test} from 'node:test'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
import assert from 'node:assert/strict'

let browser,page
before(async()=>{
  const edge=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA].filter(Boolean).map(dir=>join(dir,'Microsoft/Edge/Application/msedge.exe'))].find(f=>f&&existsSync(f))
  assert.ok(edge,'需要可用的 Chromium 或 Edge')
  const source=await build({entryPoints:['mobile/io.ts'],platform:'browser',bundle:true,minify:true,format:'iife',globalName:'SlimeIO',write:false,target:'chrome120'})
  browser=await chromium.launch({executablePath:edge,headless:true})
  const ctx=await browser.newContext({offline:true,viewport:{width:360,height:780}})
  page=await ctx.newPage()
  await page.addScriptTag({content:source.outputFiles[0].text})
  await page.evaluate(()=>{
    window.bridgeOutput=(ok=true)=>window.dispatchEvent(new CustomEvent('super-slime-save',{detail:{ok,error:ok?'':'取消了另存'}}))
    window.fixture=({fail=0,confirm=true,legacy=false}={})=>{
      const log=window.trace={old:0,aborted:0,finish:0,begin:0,max:0,count:0,bytes:0,bad:0}
      const native=window.SuperSlimeAndroid={
        saveBase64(name,mime,txt){log.old++;log.name=name;log.mime=mime;log.bytes=atob(txt).length;setTimeout(()=>window.bridgeOutput(confirm),1);return true}
      }
      if(!legacy)Object.assign(native,{
        beginSave(name,mime,size){log.begin++;log.name=name;log.mime=mime;log.declared=size;return 'test-only'},
        appendSave(id,chunk){
          if(id!=='test-only')throw new Error('无效会话')
          log.max=Math.max(log.max,chunk.length);log.count++
          if(log.count===fail)return false
          const b=atob(chunk)
          for(let i=0;i<b.length;i++)if(b.charCodeAt(i)!==(log.bytes+i)%251)log.bad++
          log.bytes+=b.length
          return true
        },
        finishSave(){log.finish++;setTimeout(()=>window.bridgeOutput(confirm),3);return true},
        abortSave(){log.aborted++;return true}
      })
    }
    window.payload=size=>{
      const b=new Uint8Array(size)
      for(let i=0;i<size;i++)b[i]=i%251
      return {name:'中文/资料 01.xlsx',blob:new Blob([b])}
    }
  })
})
after(async()=>{await browser?.close()})

test('另存 · 小文件和旧版原生桥继续兼容，分块阈值和类型正确',async()=>{
  for(const [length,legacy]of [[512*1024,false],[512*1024+7,true],[512*1024+1,false]]){
    const info=await page.evaluate(async({length,legacy})=>{
      window.fixture({legacy})
      await SlimeIO.save(window.payload(length))
      return window.trace
    },{length,legacy})
    assert.equal(info.old,Number(legacy||length===512*1024))
    assert.equal(info.name,'中文_资料 01.xlsx')
    assert.equal(info.mime,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    assert.equal(info.bytes,length)
    assert.equal(info.bad,0)
  }
})

test('另存 · 32 MiB 数据逐字节回读，每次原生桥消息不超过 256 KiB',async()=>{
  const log=await page.evaluate(async()=>{
    window.fixture()
    await SlimeIO.save(window.payload(32*1024*1024))
    return window.trace
  })
  assert.equal(log.bytes,32*1024**2)
  assert.equal(log.bytes,log.declared)
  assert.equal(log.old,0)
  assert.equal(log.bad,0)
  assert.equal(log.count,171)
  assert.equal(log.max,262144)
  assert.deepEqual([log.begin,log.finish,log.aborted],[1,1,0])
})

test('另存 · 分块失败、取消、重复点击和越界均不会误报成功，可重试',async()=>{
  const cases=await page.evaluate(async()=>{
    const data=window.payload(801889)
    const collect=async(p)=>p.catch(e=>e.message)
    window.fixture({fail:3})
    const message=await collect(SlimeIO.save(data)),failed=window.trace
    window.fixture({confirm:false})
    const cancel=await collect(SlimeIO.save(data)),cancelled=window.trace
    window.fixture()
    const first=SlimeIO.save(data)
    const locked=await collect(SlimeIO.save(data))
    const saved=await first
    const large=await collect(SlimeIO.save({name:'过大.txt',blob:{size:32*1024**2+1}}))
    return {message,failed,cancel,cancelled,locked,saved,large,finish:window.trace}
  })
  assert.match(cases.message,/写入未完成/)
  assert.equal(cases.failed.finish,0)
  assert.equal(cases.failed.aborted,1)
  assert.match(cases.cancel,/取消/)
  assert.equal(cases.cancelled.aborted,1)
  assert.match(cases.locked,/先完成/)
  assert.match(cases.large,/32 MB/)
  assert.equal(cases.saved,'已保存副本')
  assert.deepEqual([cases.finish.begin,cases.finish.finish,cases.finish.aborted],[1,1,0])
})
