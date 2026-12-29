import assert from 'node:assert/strict'
import {resolve,join,sep} from 'node:path'
import {readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'

const words=n=>'报告 '+n
const expected=n=>Array.from({length:n},(_,i)=>words(i)).join('\n')

async function pagedResult(page,selector,n){
  const output=page.locator(selector)
  const label=page.getByLabel('结果页码',{exact:true})
  await label.waitFor({timeout:30000})
  const count=await label.locator('option').count()
  assert.equal(count,Math.ceil(n/4000))
  // Exercise the controls as well as direct jumps in the native select.
  await page.getByRole('button',{name:'结果下一页'}).click()
  assert.ok((await output.textContent()).startsWith('报告 4000\n'))
  await page.getByRole('button',{name:'结果上一页'}).click()
  const slices=[]
  for(let i=0;i<count;i++){
    if(i)await label.selectOption(String(i))
    const text=await output.textContent()
    assert.ok(text.startsWith('报告 '+(i*4000)+'\n'))
    slices.push(text)
  }
  const all=slices.join('')
  assert.equal(all.length,expected(n).length)
  assert.ok(all===expected(n),'每页都应能拼回完整排序结果')
  assert.ok(await page.getByRole('button',{name:'结果下一页'}).isDisabled())
  return all
}

async function compare(page,phone){
  const prefix='一行 α👩‍💻\n'.repeat(3999)
  const suffix='相同内容\n'.repeat(80)
  const left=prefix+'删除此行\n'+suffix
  const right=prefix+'新增一行\n'+suffix
  const query=page.getByLabel(phone?'搜索工具':'全局搜索',{exact:true})
  await query.fill('文本差异比较')
  await page.locator('[data-tool="document.diff"] '+(phone?'.entry-body':'.tool-link')).click()
  const incoming=async(selector,data)=>{
    const intercepted=await page.getByLabel(selector,{exact:true}).evaluate((el,text)=>
      !el.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertFromPaste',bubbles:true,cancelable:true,data:text})),data)
    assert.equal(intercepted,true)
  }
  await incoming('输入内容',left)
  await incoming('新文本',right)
  await page.getByLabel('新文本页码').selectOption('1')
  assert.equal(await page.getByLabel('新文本',{exact:true}).inputValue(),suffix)
  await page.getByRole('button',{name:/开始处理/}).click()
  const body=page.locator(phone?'.result pre.diff':'.work-result .diff-output')
  const select=page.getByLabel('结果页码',{exact:true})
  await select.waitFor()
  const first=await body.textContent()
  assert.equal(await body.locator('.remove').textContent(),'删除此行\n')
  assert.ok(first===left.slice(0,-suffix.length))
  await select.selectOption('1')
  assert.equal(await body.locator('.add').textContent(),'新增一行\n')
  assert.equal(await body.textContent(),'新增一行\n'+suffix)
  assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('.text-pager')).every(el=>el.scrollWidth<=el.clientWidth+1)))
  console.log((phone?'Android':'Windows')+' 长文本双栏输入、跨页差异与增删高亮通过')
}

export async function largeText({page,shot,shots,q,rpc,data}){
  const n=200000
  assert(resolve(data).startsWith(resolve('artifacts')+sep))
  await q.fill('文本行整理')
  await page.locator('[data-tool="dev.lines"] .tool-link').first().click()
  await page.getByLabel('行顺序',{exact:true}).selectOption('asc')
  const editor=page.getByLabel('输入内容',{exact:true})
  const time=await editor.evaluate(async(el,n)=>{
    const value=Array.from({length:n},(_,i)=>'报告 '+((i*37127)%n)).join('\n')
    const t=performance.now()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,value)
    el.dispatchEvent(new Event('input',{bubbles:true}))
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    const visible=document.querySelector('textarea.editor')
    return {ready:Math.round(performance.now()-t),scrollHeight:visible.scrollHeight,chars:visible.value.length}
  },n)
  const select=page.getByLabel('输入页码',{exact:true})
  assert.equal(await select.locator('option').count(),50)
  assert(time.chars<=49152)
  await select.selectOption('49')
  assert.equal((await editor.inputValue()).split('\n').at(-1),words(((n-1)*37127)%n))
  const run=page.locator('.work-input button.primary')
  await run.click()
  await page.getByRole('button',{name:'取消任务'}).first().click()
  await page.getByText('任务已取消',{exact:true}).waitFor()
  await run.click()
  await page.getByLabel('结果页码',{exact:true}).waitFor({timeout:32000})
  await shot('big-first')
  const text=await pagedResult(page,'.result-text',n)
  const {result:file,error}=await rpc('exportText',{folder:data,text,ext:'txt'})
  assert.ifError(error)
  assert.ok((await readFile(file,'utf8'))===expected(n),'原生导出须逐字节一致')
  await page.locator('.result-body').evaluate(el=>el.scrollTop=el.scrollHeight)
  await shot('big-end')
  const bars=await page.evaluate(()=>{
    const pane=document.querySelector('.result-body').getBoundingClientRect()
    return Array.from(document.querySelectorAll('.result-body .result-top,.result-body .text-pager')).every(el=>{
      const b=el.getBoundingClientRect()
      return b.top>=pane.top-1&&b.bottom<pane.bottom&&b.right<=pane.right+1
    })
  })
  assert(bars)
  await page.getByRole('button',{name:'结果上一页'}).click()
  assert.equal(await page.locator('.result-body').evaluate(e=>e.scrollTop),0)
  await page.getByTitle('清空',{exact:true}).click()
  assert.equal(await editor.inputValue(),'')
  assert.equal(await editor.isEditable(),true)
  const input='批量中文📦\n'.repeat(4001)
  // First verify intercepted bulk insertion without touching the system clipboard.
  const handled=await editor.evaluate((el,chars)=>!el.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertFromPaste',cancelable:true,bubbles:true,data:chars})),input)
  assert.equal(handled,true)
  await select.waitFor()
  await page.getByTitle('清空',{exact:true}).click()
  await editor.fill(input)
  await select.selectOption('1')
  await page.getByRole('button',{name:'编辑全文'}).click()
  assert.equal(await editor.inputValue(),input)
  assert(await editor.isEditable())
  await editor.focus()
  await page.keyboard.press('Control+End')
  await page.keyboard.insertText('修改')
  await page.getByRole('button',{name:'分页预览',exact:true}).click()
  await select.selectOption('1')
  assert.equal(await editor.inputValue(),'批量中文📦\n修改')
  await compare(page,false)
  await shot('diff-pages')
  await page.getByRole('button',{name:'首页',exact:true}).click()
  assert.equal((await rpc('boot')).result.runtime,'')
  console.log('Windows 20 万行输入、取消重跑、50 页逐页比对、悬停栏、导出、切回全量编辑通过',time)
  await phone(shots)
}

async function phone(shots){
  const exe=[process.env.SUPER_SLIME_TEST_EDGE,...[process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
    .filter(Boolean).map(base=>join(base,'Microsoft/Edge/Application/msedge.exe'))].find(f=>f&&existsSync(f))
  assert(exe)
  const browser=await chromium.launch({executablePath:exe,headless:true})
  try{
    const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:320,height:640},locale:'zh-CN',colorScheme:'light',reducedMotion:'reduce',acceptDownloads:true})
    const home='https://appassets.androidplatform.net/'
    const html=await readFile('dist/mobile-shell/index.html')
    const unexpected=[]
    await page.route('**/*',route=>{
      if(route.request().url()===home)return route.fulfill({body:html,contentType:'text/html;charset=utf-8'})
      unexpected.push(route.request().url());return route.abort()
    })
    page.on('pageerror',e=>unexpected.push(e.message))
    let threads=0
    page.on('worker',()=>threads++)
    await page.goto(home)
    await page.getByLabel('搜索工具',{exact:true}).fill('文本行整理')
    await page.locator('[data-tool="dev.lines"] .entry-body').click()
    await page.getByLabel('行顺序',{exact:true}).selectOption('asc')
    const n=34000
    const input=Array.from({length:n},(_,i)=>words((i*37127)%n)).join('\n')
    await page.locator('input[aria-label="选择本地文件"]').setInputFiles({name:'报告 原文.txt',mimeType:'text/plain',buffer:Buffer.from(input)})
    await page.getByLabel('输入页码').waitFor()
    await page.screenshot({path:join(shots,'phone-large.png')})
    await page.getByRole('button',{name:'开始处理',exact:true}).click()
    await pagedResult(page,'.result .out',n)
    await page.screenshot({path:join(shots,'phone-last.png')})
    assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('.text-pager,.panel,.workspace')).every(el=>el.scrollWidth<=el.clientWidth+1)))
    const download=page.waitForEvent('download')
    await page.getByRole('button',{name:'保存文本',exact:true}).click()
    const file=await download
    assert.ok((await readFile(await file.path(),'utf8'))===expected(n),'手机另存应包含所有分页')
    await page.goto(home)
    await compare(page,true)
    await page.screenshot({path:join(shots,'phone-diff.png')})
    assert.ok(threads>=2)
    assert.deepEqual(unexpected,[])
    console.log('320px 移动页面 34,000 行实际导入、9 页逐字核对、末页另存完整文本与零请求通过')
  }finally{await browser.close()}
}
