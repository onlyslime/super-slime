import {strict as assert} from 'node:assert'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {stripVTControlCharacters} from 'node:util'

const base=fileURLToPath(new URL('../',import.meta.url))
const read=file=>readFile(resolve(base,file),'utf8')
const json=async file=>JSON.parse(await read(file))
const sections={pdf:'PDF',image:'图片',video:'视频',audio:'音频',document:'文档',file:'文件',dev:'开发者',system:'系统',science:'科研与数据',other:'其他'}

export function passedTests(log){
  const lines=stripVTControlCharacters(log).split(/\r?\n/)
  const count=label=>{
    const hits=lines.map(s=>s.match(new RegExp('^ℹ '+label+' (\\d+)$'))?.[1]).filter(Boolean)
    assert.equal(hits.length,1,'需要一次完整的 Node spec 输出 · '+label)
    return Number(hits[0])
  }
  for(const name of ['fail','cancelled','skipped','todo'])assert.equal(count(name),0,'此轮包含 '+name)
  const titles=lines.filter(s=>s.startsWith('✔ ')).map(s=>s.slice(2).replace(/ \([\d.]+ms\)$/,''))
  const total=count('tests')
  assert.ok(total>0&&total===count('pass')&&total===titles.length,'测试数量不完整')
  const passed=new Set(titles)
  assert(titles.length===passed.size,'通过列表有重复标题，需为测试命名消歧')
  return passed
}

export async function matchCases(tools,rows,platform,passed,source=read){
  const catalog=new Set(tools.map(t=>t.id)),index=new Map(),cases=new Set()
  assert(tools.length===catalog.size&&tools.length>0,'注册表为空或含有重复的工具')
  const files=new Map()
  for(const {file,titles,scope,ids} of rows){
    assert((platform==='windows'?/^tests\/[a-z0-9-]+\.test\.ts$/:/^tests\/mobile-[a-z0-9-]+\.test\.mjs$/).test(file),'测试路径无效 '+file)
    if(!files.has(file))files.set(file,await source(file))
    assert(Array.isArray(ids)&&ids.length&&Array.isArray(titles)&&titles.length&&typeof scope==='string'&&scope.trim()&&!/[|\r\n]/.test(scope),file+' 说明不完整')
    for(const title of titles){
      assert(title.length>3&&files.get(file).split(title).length===2,'标题已变化或不唯一 '+file+' · '+title)
      if(passed)assert(passed.has(title),'未找到本轮通过记录 '+file+' · '+title)
      cases.add(title)
    }
    for(const id of ids){
      assert(catalog.has(id)&&!index.has(id),platform+' 工具已移除或重复 '+id)
      index.set(id,{file,titles,scope})
    }
  }
  const missing=tools.filter(t=>!index.has(t.id)).map(t=>t.id)
  assert.deepEqual(missing,[],'缺少工具的测试说明 '+missing.join(', '))
  console.log(platform,index.size+' 个工具，'+cases.size+' 个关联测试，'+files.size+' 个文件'+(passed?'，均在本轮 '+passed.size+' 项通过记录内':'，仅检查代码对应关系'))
  return index
}

async function run(args){
  const refresh=args[0]==='--write'
  assert(!args.length||refresh&&args.length===1||args.length===3&&args[0]==='--logs','参数为 --write 或 --logs <桌面日志> <手机日志>')
  const groups=await json('docs/tool-tests.json')
  const desktop=(await json('dist/main/tools.json')).tools
  const phone=await json('.cache/mobile-tools.json')
  const link=item=>'['+item.file.slice(6)+'](../'+item.file+')　'+item.scope
  const build=async(tools,key,n)=>args[0]==='--logs'?
    matchCases(tools,groups[key],key,passedTests(await readFile(args[n],'utf8'))):matchCases(tools,groups[key],key)
  const win=await build(desktop,'windows',1)
  const android=await build(phone,'android',2)
  const sorted=new Map([...phone,...desktop].map(t=>[t.id,t]))
  const md=[
    '# 逐工具测试索引','',
    '按工具 ID 合并两个平台的代表用例。点击文件名查看实际断言。[测试名称原表](tool-tests.json)保存完整标题。多个工具可以共用一组测试。同一项测试也可能覆盖多条路径。','',
    '安卓条目以移动视口 Edge、浏览器接口或原生桥模拟为主，未包含真机安装。窗口操作只针对专用测试窗口。请参阅[功能限制](coverage.md)、[真实运行记录](../TEST_REPORT.md)和[真机清单](android-checklist.md)。','',
    '维护时，两端构建后用 `node scripts/test-evidence.mjs` 核对标题和工具 ID。将两端完整 Node spec 日志依次传给 `node scripts/test-evidence.mjs --logs <Windows 日志> <Android 日志>` 可校验本轮是否全部通过。新工具请在原表登记测试，再用 `--write` 更新本页。',''
  ]
  let count=0
  for(const [key,name] of Object.entries(sections)){
    md.push('## '+name,'','| 名称与 ID | Windows | Android |','| --- | --- | --- |')
    for(const {name,id,category} of sorted.values()){
      if(category!==key)continue
      const cell=index=>index.has(id)?link(index.get(id)):'—'
      md.push('| '+name+' · `'+id+'` | '+cell(win)+' | '+cell(android)+' |')
      count++
    }
    md.push('')
  }
  assert.equal(count,sorted.size)
  const target='docs/tool-tests.md',text=md.join('\n')
  if(refresh)await writeFile(resolve(base,target),text)
  else assert.equal((await read(target)).replaceAll('\r\n','\n')===text,true,'测试索引需要更新，运行 node scripts/test-evidence.mjs --write')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await run(process.argv.slice(2))
