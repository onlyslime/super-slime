import assert from 'node:assert/strict'
import {compose} from './ui-input.mjs'
import {assertSearch} from './ui-catalog.mjs'

export async function exerciseFinder({page,shot,rpc,q}){
  const tools=page.getByRole('listbox',{name:'可切换的工具'})
  const before=(await rpc('boot')).result
  assert.equal(before.runtime,'')
  const sample='{"name":"草稿 中文","id":42}'
  const editor=page.getByLabel('输入内容',{exact:true})
  await editor.fill(sample)
  await editor.evaluate(el=>el.setSelectionRange(9,11))
  await assertSearch(page)
  await page.keyboard.press('Control+k')
  await tools.waitFor()
  await q.fill('PDF')
  const initial=await q.getAttribute('aria-activedescendant')
  await page.keyboard.press('ArrowDown')
  const next=await q.getAttribute('aria-activedescendant')
  assert.notEqual(initial,next)
  assert.equal(await tools.getByRole('option',{selected:true}).getAttribute('id'),next)
  await page.keyboard.press('ArrowUp')
  assert.equal(await q.getAttribute('aria-activedescendant'),initial)
  await compose(q)
  await page.keyboard.press('Control+Enter')
  assert.equal(await tools.isVisible(),true)
  assert.equal(await editor.inputValue(),sample)
  await shot('finder')
  const cdp=await page.context().newCDPSession(page)
  try{
    for(const [width,height,deviceScaleFactor] of [[730,490,2],[960,540,1.5]]){
      await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false})
      await page.keyboard.press('ArrowUp')
      await page.waitForTimeout(110)
      const fit=await page.evaluate(()=>{
        const pane=document.querySelector('.finder-pop')
        const box=pane.getBoundingClientRect()
        const selected=pane.querySelector('[aria-selected=true]').getBoundingClientRect()
        return box.bottom<=innerHeight&&box.right<=innerWidth&&selected.top>=box.top&&selected.bottom<=box.bottom+1&&pane.scrollWidth<=pane.clientWidth+1
      })
      assert(fit)
      await shot('finder-'+width)
      await page.keyboard.press('ArrowDown')
    }
  }finally{
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await cdp.detach()
  }
  await q.fill('不存在的功能xyz999zzzt')
  await page.getByText('没有匹配的工具',{exact:true}).waitFor()
  await page.keyboard.press('Enter')
  assert.equal(await editor.inputValue(),sample)
  await page.keyboard.press('Escape')
  await tools.waitFor({state:'detached'})
  assert.deepEqual(await editor.evaluate(el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,9,11])
  await q.fill('SQL')
  await tools.locator('[data-tool="dev.sql"]').waitFor()
  await page.getByTitle('清除搜索').click()
  await page.keyboard.press('Escape')
  assert.equal(await editor.inputValue(),sample)
  await q.fill('JSON 格式化')
  await page.keyboard.press('Enter')
  assert.equal(await editor.inputValue(),sample)
  const after=(await rpc('boot')).result
  assert.equal(after.runtime,'')
  assert.deepEqual(after.features.cached,before.features.cached)
  assert.equal(await page.locator('.work-result .result-body').count(),0)
  await q.fill('shijianchuo')
  await page.keyboard.press('Enter')
  await page.getByRole('heading',{name:'时间戳转换'}).waitFor()
  await page.getByRole('button',{name:'工作流',exact:true}).first().click()
  await page.getByRole('button',{name:'新建工作流',exact:true}).click()
  const name=page.locator('.flow-name input')
  await name.fill('正在编辑的工作流')
  await page.keyboard.press('Control+f')
  await q.fill('语音转文字')
  await page.keyboard.press('Escape')
  assert.equal(await name.inputValue(),'正在编辑的工作流')
  assert.equal((await rpc('boot')).result.runtime,'')
  await page.getByRole('button',{name:'首页',exact:true}).click()
  console.log('工具与工作流搜索、输入法、键盘环选、保留草稿和选区、上下文切换且未启动后台服务通过')
}
