import assert from 'node:assert/strict'
import {writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {dropPaths} from './ui-input.mjs'
import {navigate} from './ui-catalog.mjs'

// Supply real local files to WebView2. The mobile browser supplies File
// objects through standard drag events, independent of Android's picker.
export async function exerciseTextDrop({page,data,shot,rpc}){
  const phone=!rpc
  const search=page.getByLabel(phone?'搜索工具':'全局搜索',{exact:true})
  const before=rpc?await rpc('boot'):null
  const cards=page.locator(phone?'.entry[data-tool]':'.tool-card')
  const ids=()=>cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.tool))
  const button=id=>page.locator('[data-tool="'+id+'"] '+(phone?'.entry-body':'.tool-link'))
  const start=page.getByRole('button',{name:/开始处理/})
  const input=page.getByLabel('输入内容',{exact:true})
  const home=async()=>{
    if(phone){
      for(let step=0;step<3&&await page.getByLabel('返回',{exact:true}).count();step++)
        await page.getByLabel('返回',{exact:true}).click()
      await page.getByRole('button',{name:'首页',exact:true}).click()
    }else await navigate(page,'首页')
    await page.locator('.hero').waitFor()
  }
  await home()
  for(const q of ['tupianyasuo','tpys','compress image','图片压缩']){
    await search.fill(q)
    await button('image.compress').waitFor()
    assert.deepEqual(await ids(),['image.compress'],q)
  }
  await search.fill('tupianyasou')
  assert.equal((await ids())[0],'image.compress')
  for(const [ext,id] of [['json','dev.json'],['md','document.markdown'],['sql','dev.sql'],['tex','science.latex']]){
    await search.fill('.'+ext)
    assert.ok((await ids()).includes(id),'扩展名应包含对应编辑器 '+ext)
  }
  await search.fill('.PNG')
  assert.ok((await ids()).includes('image.compress'))
  assert.ok(!(await ids()).includes('dev.json'))
  await search.fill('')
  const written=[]
  const drop=async files=>{
    await page.locator('.hero').waitFor()
    if(phone){
      const source=await page.evaluateHandle(files=>{
        const transfer=new DataTransfer()
        for(const [name,bytes] of files)transfer.items.add(new File([Uint8Array.from(bytes)],name,{type:'text/plain'}))
        return transfer
      },files.map(([name,content])=>[name,Array.from(Buffer.from(content))]))
      const target=page.locator('main')
      try{
        await target.dispatchEvent('dragenter',{dataTransfer:source})
        await page.locator('.frame.dropping').waitFor()
        await target.dispatchEvent('dragover',{dataTransfer:source})
        await target.dispatchEvent('drop',{dataTransfer:source})
        await page.locator('.file-summary').waitFor()
      }finally{await source.dispose()}
    }else{
      const paths=[]
      for(const [name,content] of files){
        const path=join(data,name)
        await writeFile(path,content,{flag:'wx'})
        paths.push(path);written.push([path,Buffer.from(content)])
      }
      await dropPaths(page,paths)
      await page.locator('.file-bar').waitFor()
    }
  }
  const json='{"name":"文件 甲","test":true}'
  await drop([['中文 示例.JSON','\ufeff'+json]])
  assert.equal((await ids())[0],'dev.json')
  await search.fill('.json')
  assert.equal((await ids())[0],'dev.json')
  await search.press('Control+Enter')
  await search.press('Alt+Enter')
  await search.dispatchEvent('keydown',{key:'Enter',code:'Enter',repeat:true,bubbles:true,cancelable:true})
  assert.equal(await input.count(),0,'组合键或长按不得打开首项')
  await search.fill('')
  await shot('json-match')
  await button('dev.json').click()
  assert.equal(await input.inputValue(),json)
  if(!phone){
    const old=(await rpc('list')).result.length
    await input.dispatchEvent('keydown',{key:'Enter',code:'Enter',ctrlKey:true,repeat:true,bubbles:true,cancelable:true})
    await input.dispatchEvent('keydown',{key:'Escape',repeat:true,bubbles:true,cancelable:true})
    await dropPaths(page,[written[0][0]])
    await page.locator('.incoming').waitFor()
    assert.equal(await input.inputValue(),json,'拖放不得覆盖编辑中的输入')
    await page.getByTitle('忽略此次打开').click()
    assert.equal((await rpc('list')).result.length,old,'长按不得提交额外任务')
  }
  await start.click()
  const result=page.locator(phone?'.result .out':'.result-text').first()
  assert.deepEqual(JSON.parse(await result.innerText()),JSON.parse(json))
  await home()
  await drop([['第一份 文本.txt','旧的文字'],['第二份 文本.md','新的文字']])
  assert.equal((await ids())[0],'document.diff')
  await button('document.diff').click()
  assert.equal(await input.inputValue(),'旧的文字')
  assert.equal(await page.getByLabel('新文本',{exact:true}).inputValue(),'新的文字')
  await start.click()
  const diff=page.locator(phone?'.result pre.diff':'.work-result .diff-output')
  assert.equal(await diff.locator('.remove').textContent(),'旧的文字')
  assert.equal(await diff.locator('.add').textContent(),'新的文字')
  await shot('text-pair')
  await home()
  await drop([['内容 示例.md','# 示例标题\n正文']])
  assert.equal((await ids())[0],'document.markdown')
  await button('document.markdown').click()
  assert.equal(await input.inputValue(),'# 示例标题\n正文')
  await home()
  await drop([['坏数据.json',Buffer.from([0xc0,0xfe])]])
  await button('dev.json').click()
  await page.getByText(/UTF-8 编码/).first().waitFor()
  assert.equal(await input.count(),0)
  assert.equal((await ids())[0],'dev.json')
  await home()
  if(rpc){
    const after=await rpc('boot')
    assert.equal(after.result.runtime,before.result.runtime)
    assert.deepEqual(after.result.features.cached,before.result.features.cached)
    for(const [path,bytes] of written)assert.deepEqual(await readFile(path),bytes)
  }
  console.log('拼音、首字母、倒序英文、错拼与扩展名通过。拖入 JSON、双文本比较、Markdown 及非 UTF-8 输入通过')
}
