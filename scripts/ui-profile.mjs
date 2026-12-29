import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join,resolve,sep} from 'node:path'
import {randomUUID} from 'node:crypto'
import {scene} from './ui-catalog.mjs'

const file=data=>join(data,'settings.json')
export async function profileSeed(data,format){
  assert.ok(resolve(data).startsWith(resolve('artifacts')+sep)&&data.includes('桌面 实测-'))
  const prefs={favorites:['dev.json'],disabled:['dev.sql'],recent:null,
    output:join(data,'配置 输出'),engineFolder:resolve('.cache/engines'),config:{'dev.uuid':{count:'',upper:true}}}
  const body=Buffer.from(format==='broken'?'{无效配置…':'\ufeff'+JSON.stringify(prefs),format==='utf16'?'utf16le':'utf8')
  await writeFile(file(data),body,{flag:'wx'})
  return {prefs,body,format}
}
export async function profileCheck({page,shot,rpc,data,seed}){
  const {prefs,body,format}=seed
  const state=async()=>(await rpc('boot')).result
  const before=await state()
  assert.equal(before.runtime,'')
  assert.deepEqual(await readFile(file(data)),body)
  const backups=async()=>(await readdir(data)).filter(f=>/^settings\.recovery-.*\.json$/.test(f))
  if(format==='broken'){
    assert.equal(before.settingsUnreadable,true)
    assert.deepEqual(await backups(),[])
    await scene(page,'墨黑')
    await scene(page,'咖褐')
    assert.equal((await state()).settingsUnreadable,false)
    const repairs=await backups()
    assert.equal(repairs.length,1)
    assert.deepEqual(await readFile(join(data,repairs[0])),body)
    assert.equal(JSON.parse(await readFile(file(data),'utf8')).scene,'classic')
    console.log('无法解析的旧配置在首次主动保存前原样保留，连续写入只备份一次')
    return
  }
  const check=p=>{
    for(const k of ['favorites','disabled','output','engineFolder','config'])assert.deepEqual(p[k],prefs[k],k)
  }
  check(before.settings)
  // Do this before the first write. Loading the C# catalog and then starting
  // the Node service must not reinterpret UTF-8/16 files saved by PowerShell.
  const denied=await rpc('prepare',{request:randomUUID(),steps:[{id:'dev.sql',options:{}}],files:[]})
  assert.match(denied.error,/停用/)
  const after=await state()
  assert.ok(after.runtime)
  check(after.settings)
  assert.deepEqual(after.settings.recent,[])
  const open=async id=>{
    await page.getByLabel('全局搜索').fill(before.tools.find(t=>t.id===id).name)
    await page.locator('[data-tool="'+id+'"] .tool-link').first().click()
  }
  await open('dev.uuid')
  const count=page.getByLabel('生成数量',{exact:true})
  assert.equal(await count.inputValue(),'5')
  await count.fill('')
  await page.getByTitle('保存为默认参数').click()
  await page.locator('.inline-error').filter({hasText:'生成数量'}).waitFor()
  check((await state()).settings)
  await open('dev.lines')
  const order=page.getByLabel('行顺序',{exact:true})
  await order.selectOption('asc')
  await page.getByLabel('输入内容',{exact:true}).evaluate(el=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,
      Array.from({length:8209},(_,i)=>'报告 '+((i*37127)%8209)).join('\n'))
    el.dispatchEvent(new Event('input',{bubbles:true}))
  })
  await page.evaluate(()=>{
    const fields=document.querySelector('.work-fields')
    window.seenBusy=false
    const observer=new MutationObserver(()=>{
      if(fields.inert&&fields.getAttribute('aria-busy')==='true'){
        window.seenBusy=true
        observer.disconnect()
      }
    })
    observer.observe(fields,{attributes:true,attributeFilter:['inert','aria-busy']})
  })
  await page.locator('.work-input button.primary').click()
  await page.waitForFunction(()=>document.querySelector('.work-result').textContent.includes('报告 0\n报告 1\n报告 2'))
  assert.equal(await page.evaluate(()=>window.seenBusy),true)
  assert.equal(await page.locator('.work-fields').evaluate(e=>e.inert),false)
  assert.equal(await order.inputValue(),'asc')
  await shot('lines-ready')
  await order.selectOption('desc')
  await page.getByText('等待处理',{exact:true}).waitFor()
  await page.getByRole('button',{name:'首页',exact:true}).click()
  check(JSON.parse(await readFile(file(data),'utf8')))
  assert.deepEqual(await backups(),[])
  console.log('目录与服务按 '+format+' BOM 同步收藏、停用与输出偏好，异常参数和 8,209 行处理期间锁定、完成后编辑清空结果通过')
}
