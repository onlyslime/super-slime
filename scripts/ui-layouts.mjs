import assert from 'node:assert/strict'

// Exercise WebView2's actual responsive CSS and rendering through CDP. This leaves
// Windows display scaling, monitor placement and the user's window state alone.
export async function layouts(page,shot,kind){
  const cdp=await page.context().newCDPSession(page)
  try{
    const sizes=[[820,560,1.25],[960,645,1.5],[1110,685,1.75],[1440,900,2],[750,520,1.5],[900,520,1.5],[730,490,2]]
    for(const [width,height,deviceScaleFactor] of sizes) {
      await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor,mobile:false,screenWidth:width,screenHeight:height})
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      const state=await page.evaluate(kind=>{
        const failed=[]
        const panel='.stage,.tool-page,.sidebar,.topbar,.page,.tool-header,.panel-title,.actions,.work-grid,.work-fields,.field-line,.work-result,.landing,.browse,.browse-tabs,.tool-groups,.tools,.tool-card,.tool-link,.option-row,.filter-tabs,.scene-options'
        for(const el of document.querySelectorAll(panel)){
          if(el.offsetWidth&&el.scrollWidth>el.clientWidth+2)
            failed.push([el.className,el.scrollWidth,el.clientWidth])
        }
        for(const el of document.querySelectorAll('.nav-bottom,.topbar,.nav-top,.brand,.topbar>.search,.window-buttons,.theme-btn,.hero')){
          const b=el.getBoundingClientRect()
          if(b.left<0||b.top<0||b.bottom>innerHeight+1||b.right>innerWidth+1)failed.push([el.className,b.toJSON()])
        }
        const brand=document.querySelector('.brand')
        if(brand.scrollWidth>brand.clientWidth+1)failed.push(['brand',brand.scrollWidth,brand.clientWidth])
        const search=document.querySelector('.topbar>.search').getBoundingClientRect()
        const theme=document.querySelector('.theme-btn').getBoundingClientRect()
        if(search.width<140||search.top<theme.bottom&&(search.left<brand.getBoundingClientRect().right||search.right>theme.left))
          failed.push(['search',search.toJSON()])
        const aside=document.querySelector('.sidebar')
        if(aside.scrollHeight>aside.clientHeight+1)failed.push(['sidebar',aside.clientHeight,aside.scrollHeight])
        for(const el of document.querySelectorAll('.sidebar .nav-btn')){
          const b=el.getBoundingClientRect()
          if(b.top<0||b.bottom>innerHeight||b.height<36||b.right>aside.getBoundingClientRect().right+1)
            failed.push([el.title,b.toJSON()])
        }
        if(kind==='home'){
          const main=document.querySelector('main')
          const area=main.getBoundingClientRect(),logo=main.querySelector('.hero').getBoundingClientRect()
          if(main.scrollHeight>main.clientHeight+1||logo.width<64||logo.height<64||search.top<logo.bottom||Math.abs(search.left+search.width/2-logo.left-logo.width/2)>1||
            Math.abs(logo.left+logo.width/2-area.left-area.width/2)>8||
            Math.abs(logo.top+logo.height/2-innerHeight/2)>innerHeight*.12)
            failed.push(['logo',logo.toJSON()])
        }
        if(kind==='tools'){
          const groups=document.querySelectorAll('.tool-groups button')
          if(groups.length!==7)failed.push(['groups',groups.length])
          for(const el of document.querySelectorAll('.browse button,.tool-card:first-child')){
            const b=el.getBoundingClientRect()
            if(b.left<aside.getBoundingClientRect().right-1||b.right>innerWidth||b.width<22||b.height<22)
              failed.push([el.innerText,b.toJSON()])
          }
          const card=document.querySelector('.tool-card').getBoundingClientRect()
          if(card.bottom>innerHeight+1)failed.push(['first-card',card.toJSON()])
        }
        return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,failed}
      },kind)
      await shot(kind+'-'+width)
      assert.equal(state.width,width)
      assert.equal(state.height,height)
      assert.ok(Math.abs(state.dpr-deviceScaleFactor)<.001)
      assert.deepEqual(state.failed,[],kind+' '+width+' 布局超界 '+JSON.stringify(state.failed))
      if(kind==='home'&&width===730){
        const q=page.getByLabel('全局搜索',{exact:true})
        await q.focus()
        const cards=page.locator('.matches .tool-card')
        await cards.first().waitFor()
        const last=await cards.last().getAttribute('data-tool')
        assert.ok(await cards.nth(4).evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
        await shot('shortcuts-'+width)
        await q.press('ArrowUp')
        await q.press('Enter')
        await page.locator('.tool-header').waitFor()
        await page.keyboard.press('Escape')
        await page.waitForFunction(id=>{
          const item=document.querySelector('.matches .tool-card.selected')
          const area=document.querySelector('.matches')?.getBoundingClientRect()
          const rect=item?.getBoundingClientRect()
          return item?.dataset.tool===id&&rect.top>=area.top&&rect.bottom<=area.bottom
        },last)
        await q.press('Escape')
        await cards.first().waitFor({state:'detached'})
      }
      if(kind==='json'&&width===730){
        const run=page.locator('.work-input button.primary')
        assert.ok(await run.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight),'小窗口应能直接开始处理')
        assert.ok(await page.locator('.work-input select').first().evaluate(el=>
          el.getBoundingClientRect().bottom<=document.querySelector('.work-input>.actions').getBoundingClientRect().top
        ),'小窗口中处理栏不应遮住 JSON 参数')
        await run.click()
        await page.waitForFunction(()=>{
          const output=document.querySelector('.work-result .result-text')?.getBoundingClientRect()
          return output&&output.top>0&&output.top<innerHeight-30
        })
        await shot('json-result-'+width)
        await page.getByRole('button',{name:'返回输入',exact:true}).click()
        assert.ok(await page.locator('.editor').evaluate(el=>el.getBoundingClientRect().top>=0))
      }
    }
    console.log(kind+' passed '+sizes.length+' WebView2 layouts')
  }finally{
    await cdp.send('Emulation.clearDeviceMetricsOverride')
    await cdp.detach()
  }
}
