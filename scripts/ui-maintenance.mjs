// Uses a fresh UI-test profile. Never exercise cleanup on installed user data.
import assert from 'node:assert/strict'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import {dirname,resolve,join,sep} from 'node:path'
import {existsSync} from 'node:fs'
import {randomUUID,createHash} from 'node:crypto'
import {components,navigate} from './ui-catalog.mjs'

export async function maintenance({page,shot,data,exe,rpc}){
  const testRoot=resolve('artifacts')
  assert.ok(resolve(data).startsWith(testRoot+sep)&&data.includes('桌面 实测-'))
  const boot=(await rpc('boot')).result
  assert.equal(resolve(boot.root),resolve(data))
  const folder=dirname(exe)
  const lib=JSON.parse(await readFile(join(folder,'main','library.json'),'utf8'))
  const root=join(data,'features')
  const current=join(root,lib.revision)
  const previous=join(root,createHash('sha256').update(randomUUID()).digest('hex').slice(0,20))
  const id='file.hash'
  const prepare=async()=>rpc('prepare',{request:randomUUID(),steps:[{id,options:{}}],files:[]})
  const first=await prepare()
  assert.ifError(first.error)
  assert.ok(first.result.features.cached.includes(id))
  const item=lib.initial[id][0]
  assert.match(item,/^plugins\/[a-z-]+\.mjs$/)
  const part=join(current,item)
  const original=await readFile(part)
  assert.equal(createHash('sha256').update(original).digest('hex'),lib.parts[item].hash)
  const prior=join(previous,item)
  await mkdir(dirname(prior),{recursive:true})
  await writeFile(prior,original,{flag:'wx'})
  const note=join(previous,'备注 文件.txt')
  await writeFile(note,'保留此文件',{flag:'wx'})
  await writeFile(join(previous,'state.json'),JSON.stringify({[id]:[item]}),{flag:'wx'})
  const click=text=>page.getByRole('button',{name:text,exact:true}).first().click()
  const cache=async()=>{
    await components(page)
    await click('工具缓存')
    await page.getByRole('button',{name:'查看旧版占用'}).waitFor()
  }
  await cache()
  await click('查看旧版占用')
  await page.getByText(/涉及 1 个旧版目录/).waitFor()
  await shot('previous-review')
  await click('取消')
  assert.equal(existsSync(prior),true)
  await click('查看旧版占用')
  await click('确认清理旧版')
  await page.getByText(/已清理 1 个旧版文件/).waitFor()
  assert.equal(existsSync(prior),false)
  assert.equal(await readFile(note,'utf8'),'保留此文件')
  assert.deepEqual(await readFile(part),original)
  await navigate(page,'首页')
  const changed=Buffer.from(original)
  changed[0]^=1
  await writeFile(part,changed)
  const health=(await rpc('features')).result
  assert.ok(health.damaged.includes(id)&&!health.cached.includes(id))
  await cache()
  await page.getByText(/需重新准备/).first().waitFor()
  await shot('cache-check')
  await navigate(page,'首页')
  const repaired=await prepare()
  assert.ifError(repaired.error)
  assert.ok(repaired.result.features.cached.includes(id)&&!repaired.result.features.damaged.includes(id))
  assert.deepEqual(await readFile(part),original)
  console.log('旧版缓存核对、取消、清理与无关文件保留通过。同长度损坏已正确识别并从原模块修复。')
}
