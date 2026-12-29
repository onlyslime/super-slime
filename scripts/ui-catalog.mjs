import assert from 'node:assert/strict'

const rail=['首页','工具','工作流','任务','设置']
const groups={
  '图片':['image.resize','image.compress'],
  '音视频':['video.audio','audio.volume'],
  'PDF 与文档':['pdf.merge','document.convert'],
  '文件':['file.search','file.hash'],
  '文本与开发':['dev.json','document.diff','document.count'],
  '数据与计算':['science.convert','science.stats','other.dates'],
  '系统':['system.monitor','system.env']
}
const button=(area,name)=>area.getByRole('button',{name,exact:true})
const cards=page=>page.locator('.tool-card').evaluateAll(items=>items.map(el=>el.dataset.tool))

// Restrict navigation actions to the rail, even if a workspace also links to
// tasks or component management. Tests must exercise the real path from home.
export async function navigate(page,name){
  const link=button(page.locator('.sidebar'),name)
  await link.click()
  assert.equal(await link.getAttribute('aria-current'),'page',name)
}
export async function components(page){
  await navigate(page,'设置')
  await button(page.locator('.filter-tabs'),'组件').click()
  await page.getByRole('heading',{name:'组件',exact:true}).waitFor()
}
export async function scene(page,label){
  await navigate(page,'设置')
  const option=button(page.locator('.scene-options'),label)
  await option.click()
  assert.equal(await option.getAttribute('aria-pressed'),'true')
  await page.waitForFunction(id=>document.documentElement.dataset.scene===id,label==='墨黑'?'ink':'classic')
  await navigate(page,'首页')
}
export async function browse(page,filter='全部'){
  await navigate(page,'工具')
  const tab=button(page.getByRole('group',{name:'工具列表'}),filter)
  if(filter!=='全部')await tab.click()
  assert.equal(await tab.getAttribute('aria-pressed'),'true',filter)
}
export async function favorites(page,expected){
  await browse(page,'收藏')
  assert.deepEqual(await cards(page),expected,'收藏按原顺序展示，并过滤已停用工具')
}
export async function assertSearch(page){
  const field=page.getByLabel('全局搜索',{exact:true})
  assert.deepEqual(await field.evaluate(el=>{
    const wrap=el.closest('.search')
    return [el.placeholder,el.value,wrap.querySelectorAll(':scope > svg').length,
      wrap.querySelectorAll('kbd').length,wrap.innerText.trim()]
  }),['','',1,0,''],'空搜索框只保留放大镜')
}
export async function assertHome(page){
  await page.locator('.landing .hero').waitFor()
  assert.deepEqual(await page.locator('.sidebar .nav-btn').evaluateAll(items=>items.map(b=>b.getAttribute('aria-label'))),rail)
  assert.equal(await page.locator('.sidebar [aria-current=page]').getAttribute('aria-label'),'首页')
  const logo=button(page.locator('.landing'),'选择文件')
  assert.equal(await logo.getAttribute('title'),'选择文件')
  assert.equal(await logo.getAttribute('aria-keyshortcuts'),'Control+O')
  const image=logo.locator('img')
  await image.evaluate(el=>el.decode())
  assert.ok(await image.evaluate(el=>el.naturalWidth>0&&el.naturalHeight>0))
  await assertSearch(page)
  assert.equal((await page.locator('main').innerText()).trim(),'','首页应只展示可交互的图形')
  assert.equal(await page.locator('.tool-card, .preparing, dialog[open], .download-status').count(),0)
}

export async function exerciseCatalog({page,rpc,shot,responsive}){
  const {result:before,error}=await rpc('boot')
  assert.ifError(error)
  const {settings:prefs}=before
  const enabled=before.tools.filter(t=>!prefs.disabled.includes(t.id))
  const ids=enabled.map(t=>t.id)
  const visible=list=>list.filter(id=>ids.includes(id))
  await browse(page)
  assert.deepEqual(await page.locator('.browse .filter-tabs button').allInnerTexts(),['全部','收藏','最近'])
  const filter=page.getByRole('group',{name:'按类别筛选'})
  assert.deepEqual(await filter.locator('button').allInnerTexts(),Object.keys(groups))
  assert.deepEqual(await page.locator('.catalog section h2').allInnerTexts(),Object.keys(groups))
  const all=await cards(page)
  assert.deepEqual([...all].sort(),[...ids].sort(),'所有启用的工具各列一次')
  const names=Object.fromEntries(enabled.map(t=>[t.id,t.name]))
  const labels=await page.locator('.tool-card').evaluateAll(items=>items.map(el=>el.innerText.trim()))
  assert.deepEqual(labels,all.map(id=>names[id]),'工具项只显示工具名称')
  await shot('tools')
  await responsive(page,shot,'tools')
  for(const [label,examples] of Object.entries(groups)){
    const chip=button(filter,label)
    await chip.click()
    assert.equal(await chip.getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('.tool-groups [aria-pressed=true]').count(),1)
    const selected=await cards(page)
    for(const id of visible(examples))assert.ok(selected.includes(id),label+' 未包含 '+id)
    assert.deepEqual(selected,all.splice(0,selected.length),'筛选结果应与全部视图的分组和顺序一致')
    if(label==='音视频')await shot('media')
  }
  assert.equal(all.length,0)
  await browse(page)
  for(const [title,layout] of [['列表视图','list'],['网格视图','grid']]){
    await page.getByTitle(title).click()
    assert.equal(await page.locator('.tools.'+layout+' .tool-card').count(),ids.length)
    if(layout==='list')await shot('tools-list')
  }
  if(prefs.layout==='list')await page.getByTitle('列表视图').click()
  await favorites(page,visible(prefs.favorites))
  await browse(page,'最近')
  assert.deepEqual(await cards(page),visible(prefs.recent))
  await navigate(page,'首页')
  await assertHome(page)
  const {result:after}=await rpc('boot')
  assert.equal(after.runtime,before.runtime)
  assert.deepEqual(after.features.cached,before.features.cached)
  assert.deepEqual(after.tasks,before.tasks)
  console.log('首页、五个导航入口、七类 '+ids.length+' 个工具、收藏与最近、网格和列表通过。浏览未启动额外服务或任务')
}
