/** Windows/.NET Framework, offline. Pass a packaged directory as argv[2] to check its bootstrap too. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'

const root = fileURLToPath(new URL('../', import.meta.url))
const cache = join(root, '.cache', 'local-engines-test')
const windows = process.env.SystemRoot
const csc = join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const libs = ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']
const sdk = [join(root, '.cache/WebView2/lib/net462'), join(root, 'dist')].find(dir => libs.every(lib => existsSync(join(dir, lib))))
assert.ok(sdk, '请先编译一次 Windows 宿主以获取 WebView2 引用')
const { catalogue } = await tsImport('../src/main/engines.ts', import.meta.url)
const { packages, packageSize } = await tsImport('../src/main/packages.ts', import.meta.url)
const { initial } = await tsImport('../src/shared/types.ts', import.meta.url)
const inventory = catalogue.map(({ exe, flags, model, ...meta }) => {
  const pkg = packages[meta.id]
  return { ...meta, packageId: pkg.base ?? meta.id, packageSize: packageSize(meta.id), available: pkg.version,
    sources: pkg.assets.map(asset => asset.url) }
})
const files = Object.fromEntries(catalogue.map(spec => {
  const desc = { entry: packages[spec.id].entry }
  if (!spec.library) desc.exe = spec.exe
  if (spec.model) desc.model = true
  return [spec.id, desc]
}))
const bootstrap = { initial, engines: inventory, localEngineFiles: files }
if (process.argv[2]) {
  const live = JSON.parse(await readFile(join(resolve(process.argv[2]), 'main/bootstrap.json'), 'utf8'))
  assert.deepEqual(live, bootstrap, '发行包中的组件探测元数据需与同版本的源代码一致')
}
const first = id => inventory.find(item => item.id === id)
const request = (method, params = {}) => ({ method, params })
const set = (id, path) => request('engine.path', { id, path })
const boot = request('boot')
const scan = request('engines')
const byId = list => Object.fromEntries(list.map(item => [item.id, item]))

await mkdir(cache, { recursive: true })
const temp = await mkdtemp(join(cache, 'scan-'))
const app = join(temp, '离线 程序')
const data = join(temp, '用户 数据')
const user = join(temp, '本机 应用')
const programs = join(temp, '程序 文件')
const search = join(temp, '工具 目录')
const custom = join(temp, '指定 路径')
const managed = join(data, 'engines')
const settings = join(data, 'settings.json')
const launched = join(temp, 'unexpected-launch')
const probe = join(app, 'LocalEnginesTest.exe')
const configuration = async () => JSON.parse(await readFile(settings, 'utf8'))
let calls = 0, elapsed = 0, ok = false
const env = {
  SystemRoot: windows, WINDIR: windows, TEMP: temp, TMP: temp,
  LOCALAPPDATA: user, ProgramFiles: programs, SUPER_SLIME_DATA: data,
  PATH: [app, '.', 'relative', 'https://invalid.invalid', '"'+search+'"', search, join(temp, '链接'), join(temp, '备用')].join(';'),
  SUPER_SLIME_LOCAL_TEST_LAUNCHED: launched,
}
async function put(path, value) {
  await mkdir(dirname(path), { recursive: true })
  if (value === undefined) await copyFile(probe, path)
  else await writeFile(path, value)
  return path
}
async function install(id, change = {}) {
  const pkg = packages[id], base = pkg.base || id
  const folder = join(managed, base)
  const path = await put(join(folder, pkg.entry), pkg.entry.endsWith('.exe') ? undefined : 'fixture')
  await put(join(folder, 'super-slime-component.json'), JSON.stringify({
    owner: 'super-slime', id: base, version: pkg.version, assets: pkg.assets, ...change,
  }))
  return path
}
function run(...commands) {
  const input = commands.map(c => JSON.stringify(c)).join('\n') + '\n'
  const result = execFileSync(probe, [app, data], {
    encoding: 'utf8', windowsHide: true, env, input, timeout: 15000, maxBuffer: 4 * 1024 * 1024, cwd: app,
  }).trimEnd().split(/\r?\n/).map(x => JSON.parse(x))
  assert.equal(result.length, commands.length)
  assert.equal(existsSync(launched), false, '不得为检测组件执行候选程序')
  assert.equal(existsSync(join(data, 'runtime')), false, '不应启动安装运行时的流程')
  for (const [i, item] of result.entries()) if (commands[i].method === 'engines') {
    calls++
    elapsed += item.ms
  }
  return result
}
function reply(entry) {
  assert.equal(entry.error, null)
  return entry.result
}
function scanned(res) {
  const items = reply(res)
  assert.deepEqual(items.map(item => item.id), catalogue.map(c => c.id))
  for (const item of items) {
    assert.equal(item.localCheck, true)
    for (const [key, value] of Object.entries(first(item.id))) assert.deepEqual(item[key], value)
    if (item.path) assert.ok(item.size > 0)
  }
  return byId(items)
}

try {
  await mkdir(app)
  await mkdir(data)
  for (const lib of libs) await copyFile(join(sdk, lib), join(app, lib))
  execFileSync(csc, ['/nologo', '/codepage:65001', '/target:exe', '/platform:x64', '/optimize+',
    '/out:' + probe, '/main:SuperSlime.LocalEnginesTest',
    ...['System.Windows.Forms', 'System.Drawing', 'System.Web.Extensions', 'System.IO.Compression',
      'System.Net.Http'].map(ref => '/r:' + ref + '.dll'),
    ...libs.map(lib => '/r:' + join(app, lib)),
    '/resource:' + join(root, 'host/runtime.json') + ',runtime.json',
    join(root, 'host/*.cs'), join(root, 'tests/LocalEnginesTest.cs'),
  ], { cwd: root, windowsHide: true, timeout: 30000, stdio: 'inherit' })
  await put(join(app, 'main/tools.json'), JSON.stringify({ version: 'fixture', tools: [] }))
  await put(join(app, 'main/bootstrap.json'), JSON.stringify(bootstrap))
  // The current application folder must not be an implicit PATH match.
  await put(join(app, 'fd.exe'))
  const empty = run(boot, scan, boot)
  for (const event of [empty[0], empty[2]]) {
    const initial = reply(event)
    assert.equal(initial.runtime, '')
    assert.deepEqual(initial.engines, inventory)
  }
  assert.ok(Object.values(scanned(empty[1])).every(item => !item.path && !item.error))
  assert.deepEqual(await readdir(data), [])

  const roots = {}
  for (const id of Object.keys(files)) roots[id] = await install(id, id === 'ffprobe' ? { version: 'older' } : {})
  const all = scanned(run(scan)[0])
  for (const item of Object.values(all)) {
    assert.equal(item.source, 'managed', item.id)
    assert.equal(item.path, roots[item.id])
    assert.equal(item.size, (await stat(item.path)).size)
    assert.equal(item.hasUpdate, item.packageId === 'ffmpeg')
    assert.equal(item.version, item.hasUpdate ? 'older' : packages[item.id].version)
    assert.equal(item.version, item.packageVersion)
  }
  assert.equal(all.ffprobe.packageId, 'ffmpeg')
  assert.notEqual(all.ffprobe.path, all.ffmpeg.path)
  assert.equal(existsSync(settings), false)

  const fdPath = await put(join(custom, 'FD.EXE'))
  const bin = await put(join(custom, '中文 模型.BIN'), 'model bytes')
  const changed = run(set('fd', fdPath), set('whisper-model', bin), scan)
  for (const msg of changed) {
    const result = scanned(msg)
    assert.equal(result.fd.source, 'custom')
    assert.equal(result.fd.path, fdPath)
    assert.equal(result.fd.managed, true)
    assert.equal(result.fd.version, undefined)
  }
  const saved = scanned(changed[2])
  assert.equal(saved['whisper-model'].version, basename(bin))
  const prefs = await configuration()
  assert.deepEqual(prefs.paths, { fd: fdPath, 'whisper-model': bin })
  const reopened = run(boot, scan)
  assert.deepEqual(reply(reopened[0]).settings.paths, prefs.paths)
  assert.deepEqual(scanned(reopened[1]), saved)
  const cleared = run(set('fd', ''), set('whisper-model', ''))
  assert.equal(scanned(cleared[0]).fd.source, 'managed')
  assert.equal(scanned(cleared[1])['whisper-model'].source, 'managed')
  assert.deepEqual((await configuration()).paths, {})

  const before = await readFile(settings)
  const emptyFile = await put(join(temp, '空', 'fd.exe'), '')
  const directory = join(temp, '目录', 'fd.exe')
  await mkdir(directory, { recursive: true })
  const link = join(temp, '链接')
  await symlink(custom, link, 'junction')
  const invalid = [
    set('unknown', fdPath), set('sharp', fdPath), set('u2netp', bin), set('u2netp', ''),
    set('fd', bin), set('ffmpeg', fdPath), set('whisper-model', fdPath), set('fd', null),
    set('fd', 1), request('engine.path', {id: 'fd'}), set('fd', emptyFile), set('fd', directory),
    set('fd', 'fd.exe'), set('fd', '.\\fd.exe'), set('fd', 'C:fd.exe'),
    set('fd', 'https://invalid.invalid/fd.exe'), set('fd', '\\\\test.invalid\\share\\fd.exe'),
    set('fd', '//test.invalid/share/fd.exe'), set('fd', '\\\\?\\'+fdPath),
    set('fd', fdPath+':x.exe'), set('fd', join(link, 'fd.exe')),
    set('fd', fdPath+'\\..\\fd.exe'), set('fd', fdPath+'\0.exe'),
  ]
  for (const answer of run(...invalid)) assert.ok(answer.error && !answer.result)
  assert.deepEqual(await readFile(settings), before)
  const disallowed = reply(run(request('settings', { paths: { fd: fdPath }, theme:'dark' }))[0])
  assert.deepEqual(disallowed.paths, {}, '通用设置接口不可直接写组件路径')
  assert.equal(disallowed.theme, 'dark')

  // Discovery uses only this fixture's environment, never the caller's PATH.
  await install('fd', { owner: 'someone else' })
  await install('rg', { id: 'unrelated' })
  await install('tesseract', { version: '' })
  await put(join(managed, 'ffmpeg/super-slime-component.json'), '{invalid')
  await put(join(managed, 'pandoc/super-slime-component.json'), Buffer.alloc(65537))
  await put(join(managed, 'whisper-model/super-slime-component.json'), 'null')
  await put(join(managed, 'canvas/super-slime-component.json'), '[]')
  await put(join(managed, 'sharp/super-slime-component.json'), '{}')
  await put(join(managed, 'u2netp/super-slime-component.json'), JSON.stringify({ owner:'super-slime', id:'x', version:'old' }))
  const rgPath = await put(join(search, 'rg.exe'))
  const altFd = await put(join(temp, '备用', 'fd.exe'))
  const tessPath = await put(join(programs, 'Tesseract-OCR', 'tesseract.exe'))
  const pandocPath = await put(join(user, 'Pandoc', 'pandoc.exe'))
  const ffmpegPath = await put(join(custom, 'ffmpeg.exe'))
  const ffprobePath = await put(join(custom, 'ffprobe.exe'))
  await put(join(search, 'ggml-tiny.bin'), 'not an installed model')
  const detected = scanned(run(scan)[0])
  for (const [key, file] of Object.entries({rg: rgPath, fd: altFd, tesseract: tessPath, pandoc: pandocPath})) {
    assert.equal(detected[key].path, file)
    assert.equal(detected[key].source, 'system')
    assert.equal(detected[key].version, undefined)
    assert.equal(detected[key].managed, undefined)
  }
  for (const key of ['ffmpeg', 'ffprobe', 'whisper-model', 'canvas', 'sharp', 'u2netp']) assert.equal(detected[key].path, undefined)
  const pair = scanned(run(set('ffmpeg', ffmpegPath))[0])
  assert.equal(pair.ffmpeg.source, 'custom')
  assert.equal(pair.ffprobe.source, 'system')
  assert.equal(pair.ffprobe.path, ffprobePath)
  const sibling = scanned(run(set('ffmpeg', ''), set('ffprobe', ffprobePath))[1])
  assert.equal(sibling.ffmpeg.path, ffmpegPath)
  assert.equal(sibling.ffprobe.source, 'custom')
  assert.equal((await configuration()).theme, 'dark')
  const stale = { ...prefs, paths: {
    fd: join(temp, '不存在', 'fd.exe'), rg: '\\\\test.invalid\\share\\rg.exe',
    tesseract: fdPath, canvas: fdPath, ffmpeg: 'https://invalid.invalid/ffmpeg.exe',
  }}
  await put(settings, JSON.stringify(stale))
  const last = scanned(run(scan)[0])
  for (const key of ['fd', 'rg', 'tesseract', 'ffmpeg']) {
    assert.ok(last[key].error)
    assert.equal(last[key].path, undefined)
  }
  assert.equal(last.canvas.path, undefined)
  assert.equal(last.ffprobe.path, undefined)
  assert.deepEqual(await configuration(), stale)
  assert.ok((await readdir(data)).every(name => ['engines', 'settings.json'].includes(name)))
  ok = true
  console.log('Windows 本地组件 · ' + inventory.length + ' 个清单项、' + invalid.length +
    ' 种无效配置、' + calls + ' 次显式扫描，平均 ' + (elapsed / calls).toFixed(1) + ' ms · 未启动处理服务或候选 CLI')
} finally {
  if (ok && dirname(temp) === resolve(cache) && /^scan-[a-zA-Z0-9]+$/.test(basename(temp))) {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  } else if (!ok) console.error('保留测试样本', temp)
}
