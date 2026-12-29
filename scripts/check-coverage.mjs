// Read-only audit of the two source catalogues and the hand-reviewed feature map.
// Run with --built to also compare the most recent desktop and Android manifests.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { tsImport } from 'tsx/esm/api'

const root = fileURLToPath(new URL('../', import.meta.url))
const location = (...segments) => resolve(root, ...segments)
const json = async file => JSON.parse(await readFile(location(file), 'utf8'))
const bySection = ['pdf', 'image', 'video', 'audio', 'document', 'file', 'dev', 'system', 'science', 'other']
const byPlatform = ['Windows', 'Android']
const verifyBuild = process.argv.includes('--built')
const printSummary = process.argv.includes('--summary')
assert(process.argv.slice(2).every(arg => ['--built', '--summary'].includes(arg)), '可选参数为 --built 和 --summary')

function registry(plugins, name, checkRun = true) {
  const records = new Map()
  for (const plugin of plugins) {
    const {id, category, name: title} = plugin
    assert(id && title && bySection.includes(category), name + ' 工具描述不完整 ' + id)
    assert(!records.has(id), name + ' 重复 ID ' + id)
    if (checkRun) assert.equal(typeof plugin.run, 'function', name + ' 缺少运行函数 ' + id)
    const {input, maxFiles, extensions = [], produces = []} = plugin
    records.set(id, {id, category, title, input, maxFiles,
      extensions: [...extensions].sort(), produces: [...produces].sort()})
  }
  assert(records.size > 0, name + ' 注册表为空')
  return records
}

async function catalogue(mobile) {
  const src = location(mobile ? 'mobile/plugins' : 'src/plugins')
  const names = await readdir(src, {withFileTypes: true})
  // Match scripts/build.mjs and scripts/build-mobile.mjs entry selection.
  const entry = mobile
    ? names.filter(d => d.isFile() && /^[a-z0-9-]+\.ts$/.test(d.name)).map(d => d.name)
    : names.filter(d => d.isDirectory() && existsSync(resolve(src, d.name, 'index.ts'))).map(d => d.name + '/index.ts')
  const tools = []
  for (const file of entry.sort()) {
    const module = await tsImport(pathToFileURL(resolve(src, file)).href, import.meta.url)
    assert(Array.isArray(module.default), '入口必须默认导出工具数组 ' + file)
    tools.push(...module.default)
  }
  return registry(tools, mobile ? 'Android' : 'Windows')
}

const desktop = await catalogue(false)
const mobile = await catalogue(true)
// The same tool ID on both platforms may cover different formats. Verify
// advertised I/O capabilities where a row depends on a specific format.
function formats(source, id, inputs, outputs = []) {
  const plugin = source.get(id)
  const label = (source === desktop ? 'Windows ' : 'Android ') + id
  assert(plugin, '缺少文件插件 ' + label)
  for (const ext of inputs) assert(plugin.extensions.includes(ext), label + ' 当前不接收 ' + ext)
  for (const ext of outputs) assert(plugin.produces.includes(ext), label + ' 当前不导出 ' + ext)
}
for (const source of [desktop, mobile]) {
  formats(source, 'image.svg', ['svg'], ['png', 'webp', 'jpg'])
  formats(source, 'image.gif', ['jpg','png'], ['gif'])
  formats(source, 'video.gif', ['mp4'], ['gif'])
  formats(source, 'pdf.text', ['pdf'], ['txt'])
  formats(source, 'pdf.ocr', ['pdf','png','jpg'], ['txt'])
  formats(source, 'pdf.compare', ['pdf'])
  formats(source, 'pdf.toImages', ['pdf'], ['png', 'jpg', 'webp'])
  const docs = ['md', 'html', 'docx', 'txt']
  formats(source, 'document.extract', docs, ['txt'])
  formats(source, 'document.convert', docs, ['docx', 'html', 'md', 'pdf', ...(source === mobile ? ['txt'] : [])])
  const sheets = ['csv', 'tsv', 'json', 'xlsx']
  for (const id of ['preview', 'stats', 'chart']) formats(source, 'science.' + id, sheets)
  for (const id of ['convert', 'clean']) formats(source, 'science.' + id, sheets, sheets)
}
if (verifyBuild) {
  const desktopBuild = registry((await json('dist/main/tools.json')).tools, 'Windows 构建', false)
  const mobileBuild = registry(await json('.cache/mobile-tools.json'), 'Android 构建', false)
  assert.deepEqual(desktopBuild, desktop, 'Windows 构建清单与当前源代码不一致')
  assert.deepEqual(mobileBuild, mobile, 'Android 构建清单与当前源代码不一致')
}

const docs = await readFile(location('docs/coverage.md'), 'utf8')
const seen = [new Set(), new Set()]
const rows = new Set()
const sections = new Set()
let section = 0, gaps = 0
for (const [i, line] of docs.split(/\r?\n/).entries()) {
  const heading = /^## (\d+)\. /.exec(line)
  if (heading) {
    section = Number(heading[1])
    assert.equal(section, sections.size + 1, '分类顺序不正确，第 ' + (i + 1) + ' 行')
    sections.add(section)
  } else if (line.startsWith('## ')) {
    section = 0
  }
  if (!section || !line.startsWith('|') || line.startsWith('| 功能 |') || /^\|\s*[-:]/.test(line)) continue
  const cells = line.split('|').slice(1,-1).map(value => value.trim())
  const where = 'docs/coverage.md 第 ' + (i + 1) + ' 行'
  assert.equal(cells.length, 4, where + ' 需要四列')
  const [title, windows, android, detail] = cells
  assert(title && detail, where + ' 缺少功能或边界说明')
  assert(windows !== '—' || android !== '—', where + ' 两端都没有可用插件')
  const rowName = section + '.' + title
  assert(!rows.has(rowName), where + ' 功能重复 ' + title)
  rows.add(rowName)
  if (android === '—') gaps++
  for (const [index, cell] of [windows, android].entries()) {
    if (cell === '—') continue
    const source = index === 0 ? desktop : mobile
    assert(/^`[^`]+`(?:、`[^`]+`)*$/.test(cell), where + ' 每个 ID 应使用反引号，多个 ID 用顿号分隔')
    const ids = [...cell.matchAll(/`([^`]+)`/g)].map(match => match[1])
    assert.equal(new Set(ids).size, ids.length, where + ' ID 重复')
    for (const id of ids) {
      const tool = source.get(id)
      assert(tool, where + ' 未注册的 ' + byPlatform[index] + ' 工具 ' + id)
      // Text diff is intentionally cross-listed under Documents and Developer Tools.
      if (section !== 7 || id !== 'document.diff') {
        assert.equal(tool.category, bySection[section - 1], where + ' 分类不匹配 ' + id)
      }
      seen[index].add(id)
    }
  }
}
assert.equal(sections.size, bySection.length, '需覆盖最初十类路线图')
for (const [index, source] of [desktop, mobile].entries()) {
  const missing = [...source.keys()].filter(id => !seen[index].has(id))
  assert.deepEqual(missing, [], byPlatform[index] + ' 文档缺少 ' + missing.join('、'))
}
const absent = [...desktop.keys()].filter(id => !mobile.has(id))
const summary = [
  '<!-- coverage:start -->',
  'Windows 注册 **' + desktop.size + '** 个工具，Android 注册 **' + mobile.size + '** 个工具。',
  '共列 **' + rows.size + '** 个功能行，Android 缺少其中 **' + gaps +
    '** 行的直接实现。按插件去重后有 **' + absent.length + '** 个桌面 ID 尚未在手机端注册。',
  '',
  '| 平台 | PDF | 图片 | 视频 | 音频 | 文档 | 文件 | 开发者 | 系统 | 科研与数据 | 其他 |',
  '| --- | ' + bySection.map(() => '---:').join(' | ') + ' |',
  ...[desktop, mobile].map((source, i) => {
    const counts = bySection.map(category => [...source.values()].filter(tool => tool.category === category).length)
    return '| ' + byPlatform[i] + ' | ' + counts.join(' | ') + ' |'
  }),
  '<!-- coverage:end -->'
].join('\n')
if (printSummary) {
  console.log(summary)
} else {
  const blocks = docs.replaceAll('\r\n', '\n').match(/<!-- coverage:start -->[^]*?<!-- coverage:end -->/g)
  assert.deepEqual(blocks, [summary], '汇总已过期。运行 node scripts/check-coverage.mjs --summary 可查看当前统计。')
  console.log('已核对 ' + sections.size + ' 类、' + rows.size + ' 项功能。Windows ' + desktop.size +
    ' 个唯一 ID，Android ' + mobile.size + ' 个唯一 ID。Android 的 ' + gaps + ' 个功能行没有对应工具。')
  if (verifyBuild) console.log('两份构建清单与源码的 ID、名称、分类、输入方式、数量上限和文件格式均一致。')
  console.log('此检查只核对注册、声明的文件格式与文档映射。功能验收范围请查阅测试报告。')
}
