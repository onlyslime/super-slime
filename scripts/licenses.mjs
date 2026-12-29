// Offline release audit. Use esbuild's output attribution, never "all installed packages".
// node scripts/licenses.mjs [--dev | --mobile] [--check]
import { createHash } from 'node:crypto'
import {auditMobileFonts,checkMobileFontNotices,nunitoPackage} from './mobile-fonts.mjs'
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, posix, resolve } from 'node:path'
import { gunzipSync, inflateSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const path = (...parts) => resolve(root, ...parts)
const read = (...parts) => readFileSync(path(...parts))
const parse = (...parts) => JSON.parse(read(...parts).toString('utf8').replace(/^\uFEFF/, ''))
const sha = data => createHash('sha256').update(data).digest('hex')
const sort = (a, b) => a < b ? -1 : a > b ? 1 : 0
const lines = list => list.join('\n')
const mobile = process.argv.includes('--mobile')
const out = path('dist', mobile?'mobile-licenses':'licenses')
const supplements = 'docs/licenses'
const sources = parse(supplements, 'SOURCES.json')
const manifest = parse('package.json')
const lock = parse('package-lock.json').packages
const checkOnly = process.argv.includes('--check')
const mode = mobile ? 'mobile' : process.argv.includes('--dev') || !existsSync(path('.cache/build-release.json')) ? 'dev' : 'release'
const metaPath = '.cache/build-' + mode + '.json'
const meta = parse(metaPath)
// The Windows ZIP contains dist/online. The local dist/main graph is used
// only by the host build to derive the catalog and exercises different code.
if (mode === 'release') meta.server = parse('.cache/build-online.json')
const mobileEntry = 'dist/mobile-shell/index.html'
const mobilePage = mobile && checkOnly ? read(mobileEntry) : undefined
const downloaded = '按需获取'
const npmRegistry = 'https://registry.npmjs.org/'
const runtimeVersion = '24.24.0'
const sdkVersion = '1.0.4402.50'
const external = ['sharp', '@img/sharp-win32-x64', 'pdfjs-dist', '@napi-rs/canvas', '@napi-rs/canvas-win32-x64-msvc']
const grouped = new Map()
const contributed = new Set()
const browserFiles = []
const externalBrowser = []
const ocrPackages = new Set(['tesseract.js-core', '@tesseract.js-data/chi_sim', '@tesseract.js-data/eng'])
const ocrArchives = new Map([
  ['tesseract.js-core', 'sha512-WnNH518NzmbSq9zgTPeoF8c+xmilS8rFIl1YKbk/ptuuc7p6cLNELNuPAzcmsYw450ca6bLa8j3t0VAtq435Vw=='],
  ['@tesseract.js-data/chi_sim', 'sha512-iuErURkPbECDUazgsLn/r3c+tU2y5o5S/w14d0A/YiagfsjYyZKgTo75RUpsGJ311qtu0dIX4hqnXAAjmqf2CA=='],
  ['@tesseract.js-data/eng', 'sha512-mbTumm6KQPUHyzTPQaF3ObXYnx0SqqfV2nabqFVQBwD6Kl7PhGSLSzOlfFTWy0P3BjghaSKA2W9GB19Jk+ZcTg=='],
])
const parsedOnly = new Set()
const generated = new Map()
const errors = []
const known = new Set([
  '0BSD', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BlueOak-1.0.0', 'CC0-1.0',
  'ISC', 'ISC AND MIT', 'MIT', 'OFL-1.1', 'PSF-2.0', 'Python-2.0', 'Unlicense', 'Zlib',
  'MIT AND OFL-1.1', 'MIT AND LicenseRef-Adobe-Core14-AFM',
  '(BSD-2-Clause AND MIT)', '(MIT AND Zlib)', '(MIT OR GPL-3.0-or-later)',
  '(MPL-2.0 OR Apache-2.0)', 'Apache-2.0 AND ISC', 'Apache-2.0 AND MIT AND BSD-2-Clause',
  'MIT AND Apache-2.0 AND OFL-1.1', 'MIT AND LicenseRef-NeuQuant-1994'
])
const translated = {
  'lucide-react': 'ISC AND MIT',
  'gif.js': 'MIT AND LicenseRef-NeuQuant-1994',
  'pdfjs-dist': 'Apache-2.0 AND MIT AND BSD-2-Clause',
  'katex': 'MIT AND Apache-2.0 AND OFL-1.1',
  '@pdf-lib/standard-fonts': 'MIT AND LicenseRef-Adobe-Core14-AFM',
  'duck': 'BSD-2-Clause'
}

function sourceFile(relative) {
  const entry = sources[relative]
  assert(entry?.source?.startsWith('https://'), '缺少补充来源 ' + relative)
  const data = read(supplements, relative)
  assert.equal(data.length, entry.bytes, relative + ' 长度变化')
  assert.equal(sha(data), entry.sha256, relative + ' 摘要变化')
  return { data, source: entry.source, file: entry.member || relative }
}

// Resolve ownership by the final node_modules boundary. Nested package versions
// (e.g. jszip/node_modules/readable-stream) have their own lock entries.
function owner(specifier) {
  const normalized = specifier.replaceAll('\\', '/')
  const at = normalized.lastIndexOf('node_modules/')
  if (at < 0) return
  const rest = normalized.slice(at + 'node_modules/'.length)
  const name = rest.match(/^(?:@[\w.-]+\/)?[\w.-]+(?=\/|$)/)?.[0]
  assert(name && !name.split('/').some(s => s === '.' || s === '..'), '无法确定依赖归属 ' + specifier)
  const folder = normalized.slice(0, at) + 'node_modules/' + name
  assert(folder.startsWith('node_modules/') && posix.normalize(folder) === folder && lock[folder],
    '锁文件缺少构建输入 ' + specifier)
  return folder
}

function add(folder, target, bytes) {
  const entry = lock[folder]
  assert(entry?.resolved?.startsWith(npmRegistry), '未核准 npm 来源 ' + folder)
  assert(/^sha(?:512|384|256|1)-[a-zA-Z0-9+/]+=*$/.test(entry.integrity), '缺少 npm 完整性记录 ' + folder)
  const data = parse(folder, 'package.json')
  const id = data.name + '@' + data.version
  assert.equal(data.version, entry.version, '安装版本与锁文件不符 ' + id)
  assert.equal(folder.slice(folder.lastIndexOf('node_modules/') + 'node_modules/'.length), data.name, '实际包名不匹配 ' + folder)
  // Only a reference to the reviewed PDF modules can pass on Android.
  assert.notEqual(data.name, 'mediabunny', '不得将 Mediabunny 实现打入应用，请保留外部获取方式')
  assert(!ocrPackages.has(data.name), '不得将外部 OCR 引擎或语言包打入应用 ' + id)
  assert(!external.includes(data.name) || (mobile && target === downloaded && bytes === 0 && folder === 'node_modules/pdfjs-dist'),
    '按需组件进入主包，需重新核实分发边界 ' + id)
  let pkg = grouped.get(id)
  if (!pkg) {
    const declared = entry.license || data.license
    if (declared && data.license) assert.equal(declared, data.license, '安装许可与锁文件不符 ' + id)
    pkg = {
      id, name: data.name, version: data.version, declared, spdx: translated[data.name] || declared,
      source: entry.resolved, integrity: entry.integrity, folder, roots: new Set(), use: new Set(),
      bytes: {}, files: [], data
    }
    grouped.set(id, pkg)
  }
  assert.equal(pkg.integrity, entry.integrity, '同一包名和版本存在不同归档 ' + id)
  pkg.roots.add(folder)
  pkg.use.add(target)
  pkg.bytes[target] = (pkg.bytes[target] || 0) + bytes
  parsedOnly.delete(folder)
}

function collect() {
  const emitted = new Set()
  for (const [key, target] of (mobile?[['ui','Android WebView']]:[['server', 'Node 后台'], ['ui', 'WebView2 界面']])) {
    const bundle = meta[key]
    assert(bundle?.inputs && bundle.outputs, '构建元数据缺少 ' + key)
    const totals = new Map()
    for (const name of Object.keys(bundle.inputs)) {
      const folder = owner(name)
      if (folder) totals.set(folder, 0)
    }
    for (const [file, output] of Object.entries(bundle.outputs)) {
      const normalized = file.replaceAll('\\', '/')
      assert(normalized.startsWith('dist/') && posix.normalize(normalized) === normalized, '构建路径无效 ' + file)
      if (checkOnly) assert.equal(statSync(path(normalized)).size, output.bytes, '构建输出大小变化，请使用同轮元数据 ' + file)
      for (const [spec, data] of Object.entries(output.inputs)) {
        const folder = owner(spec)
        if (data.bytesInOutput > 0) contributed.add(spec.replaceAll('\\', '/'))
        if (folder) totals.set(folder, (totals.get(folder) || 0) + data.bytesInOutput)
      }
    }
    for (const [folder, bytes] of totals) {
      if (bytes > 0) {
        add(folder, target, bytes)
        emitted.add(folder)
      } else if (!emitted.has(folder)) parsedOnly.add(folder)
    }
    if (mode === 'release') assert([...totals.values()].some(n => n > 0), key + ' 未发现实际内联依赖')
  }
  if(mobile){
    const bytes=auditMobileFonts(meta.ui.inputs,read)
    if(!emitted.has(nunitoPackage))add(nunitoPackage,'Android 内嵌字体',bytes)
    assert(!parsedOnly.has(nunitoPackage),'Nunito 不得被误判为未嵌入的字体')
    return
  }
  // The Latin typeface is copied by scripts/build.mjs outside the esbuild graph.
  const font = 'node_modules/@fontsource-variable/nunito'
  const woff = read('dist/web/nunito.woff2')
  assert.equal(sha(woff), sha(read(font, 'files/nunito-latin-wght-normal.woff2')), 'Nunito 资源和锁定包不匹配')
  add(font, '本地字体', woff.length)
  if (checkOnly && mode === 'release' && existsSync(path('dist/web/icons'))) {
    assert(!readdirSync(path('dist/web/icons')).some(file => file.endsWith('.svg')), '发现旧版彩色图标，请重新执行发布构建')
  }
}

// A UMD build may embed versions different from npm's current ESM graph.
// Tie the manual audit to exact bytes and reject changed files before release.
const reviewed = new Map([
  ['docx', ['docx', '9.21.0', 'dist/index.cjs', 'e531946b0c8c00c8451ca6978bb7aee5ae706c737299b8d28b3d2c02d491a3c1']],
  ['rnnoise', ['@jitsi/rnnoise-wasm', '0.2.1', 'dist/rnnoise-sync.js', '05a553f523d59502d133a6d05dbf1878137c9e7bcff06edf5561f7001b62f95f']],
  ['pdf-lib', ['pdf-lib', '1.17.1', 'dist/pdf-lib.min.js', '0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f']],
  ['@pdf-lib/fontkit', ['@pdf-lib/fontkit', '1.1.1', 'dist/fontkit.umd.min.js', 'd8df561b9fba98e24f2e5130e40948809281bbbc55a20c412359f1a0a5eb35a6']],
  ['pdfjs-main', ['pdfjs-dist', '6.5.438', 'legacy/build/pdf.min.mjs', '522ad2c83bc8a0010e7f0cc60d0892b77c8d2bf2c9702dc12288311d94270f42']],
  ['pdfjs-worker', ['pdfjs-dist', '6.5.438', 'legacy/build/pdf.worker.min.mjs', 'b4c8353ded0d88d2e2009574a29eb4e0c3ff7e942ecdf51ef5f71566a9667f31']],
  ['mediabunny', ['mediabunny', '1.66.8', 'dist/bundles/mediabunny.min.mjs', 'e3792bdb58f6ea8de3d74a30b380057661a7621447a54df21090a0b3c8da8d8b']],
  ['ocr-core', ['tesseract.js-core', '7.0.0', 'tesseract-core-simd-lstm.js', 'e48e2f02ddae3716c8dd24bf41cd290d4efa96892d689cdc4013c2545d63f469']],
  ['ocr-wasm', ['tesseract.js-core', '7.0.0', 'tesseract-core-simd-lstm.wasm', '34e8d50cac216427d86bf397d610fdd9f49492539bbcdfbfccc4eda20c810bea']],
  ['ocr-chi', ['@tesseract.js-data/chi_sim', '1.0.0', '4.0.0_best_int/chi_sim.traineddata.gz', 'b8a23f10c7de500891eb458a8adc9cc58ab7f242f08b7d149f5e9aea4ad5db7c']],
  ['ocr-eng', ['@tesseract.js-data/eng', '1.0.0', '4.0.0_best_int/eng.traineddata.gz', '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91']],
  ['jsqr', ['jsqr', '1.4.0', 'dist/jsQR.js', 'bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859']],
  ['exifr', ['exifr', '7.1.3', 'dist/full.umd.js', '2bd05117781c12ddd965dee846de3b3f986b5ecb4c7f6a78f2d2ec1db7c65ae7']],
  ['katex', ['katex', '0.19.3', 'dist/katex.min.js', '77f0f3640297ee2311544427574bb0566b641b75a32fd5efc5aff8727cb3d73a']],
  ['sql-formatter', ['sql-formatter', '15.10.1', 'dist/sql-formatter.min.js', 'f3b637333ef225a4f20df0945e953819822bca2ffc680fe83d0650f86fa5e09b']],
  ['echarts', ['echarts', '6.1.0', 'dist/echarts.min.js', 'b66b25aeb4df84e33199dc21694014d336d222cbd9deb0e5a7c14bd6aa0d0fd0']]
])

// External ML files are deliberately not npm dependencies. A separate,
// reproducible audit compares the exact upstream archives and individual
// responses with the recorded bytes. Production builds never download them.
const mlFiles = new Map()
const mlAudit = mobile ? parse('research/mobile-ml.json') : undefined
if (mobile) {
  const specs = parse('scripts/mobile-assets.json')
  assert.equal(sha(JSON.stringify([specs, mlAudit.files, mlAudit.packages])),
    'f718d590b4e6041ed4dfb1dab120bec0ef85fca33ed8fcde283b861662de9946',
    '请使用 research/mobile_ml.py 复核移动端模型、组件、来源及许可')
  for (const {id, file, ...rest} of specs) {
    const reference = mlAudit.files[id]
    assert(reference && !mlFiles.has(id) && !reviewed.has(id), '移动端外部资源缺失或重复 ' + id)
    assert.equal(rest.hash, reference.sha256)
    assert.equal(rest.size, reference.bytes)
    mlFiles.set(id, {file, entry: {id, ...rest, global: '', url: reference.url}})
  }
}
const formulaFonts=parse('scripts/katex-fonts.json')
assert.equal(formulaFonts.length,20)
for(const font of formulaFonts){
  assert(/^KaTeX_[A-Za-z0-9-]+\.woff2$/.test(font.file))
  reviewed.set(font.file.slice(0,-6),['katex','0.19.3','dist/fonts/'+font.file,font.sha256])
}

// Browser bundles are not local esbuild inputs. Resolve only the packages
// used by the pinned artifacts. Their source maps, exact shared versions and
// additional vendored dependencies are checked below by extra().
const browserDeps = {
  'pdf-lib': ['@pdf-lib/standard-fonts', '@pdf-lib/upng', 'pako'],
  '@pdf-lib/fontkit': ['pako', 'inherits'],
  'sql-formatter': ['nearley'],
  echarts: ['echarts/node_modules/tslib', 'zrender', 'zrender/node_modules/tslib']
}
function registerDownload(name, version) {
  const id = name + '@' + version
  if (!grouped.get(id)?.use.has(downloaded)) {
    for (const dep of [name, ...(browserDeps[name] || [])]) add('node_modules/' + dep, downloaded, 0)
  }
  return grouped.get(id)
}

async function auditBrowsers() {
  let vendors = []
  if (mobile) {
    assert.equal(meta.version, manifest.version, '手机端构建版本不匹配')
    const {vendors: expected} = await import('./vendor-mobile.mjs')
    assert.deepEqual(meta.vendors, Object.values(await expected()), 'Android 浏览器组件与当前清单不一致')
    vendors = meta.vendors
  } else if (mode === 'release') {
    const {windowsVendors,windowsFonts} = await import('./vendor-windows.mjs')
    const files = await windowsVendors()
    const emitted = new Set()
    for (const output of Object.values(meta.server.outputs)) {
      for (const [key, stats] of Object.entries(output.inputs)) {
        if (key.startsWith('vendor:') && stats.bytesInOutput > 0) emitted.add(key)
      }
    }
    assert.deepEqual([...emitted].sort(), Object.keys(files).sort(), 'Windows 下载适配与本轮构建不符')
    vendors = Object.entries(files).map(([key, data]) => ({
      id: key.slice('vendor:'.length), url: data.remote, hash: data.hash, size: data.size
    }))
    for(const asset of await windowsFonts()){
      vendors.push({id:asset.path.slice('vendor/'.length,-6),package:'katex',url:asset.remote,
        hash:asset.hash,size:asset.size,font:asset.font,format:'font',uses:['science.latex']})
    }
  }
  const pdf = []
  const seen = new Set()
  for (const item of vendors) {
    const {id} = item
    if (mlFiles.has(id)) {
      assert(!seen.has(id), '重复的移动端外部组件 ' + id)
      seen.add(id)
      const {file, entry} = mlFiles.get(id)
      assert.deepEqual(item, entry, '移动端组件来源、授权用途或校验值发生变化 ' + id)
      mlReference(item)
      browserFiles.push({id, name: item.package, version: item.version, file, url: item.url,
        size: item.size, sha256: item.hash, delivery: 'external-only'})
      continue
    }
    assert(!seen.has(id) && reviewed.has(id), '重复或未经许可复核的浏览器发行物 ' + id)
    seen.add(id)
    const [name, version, file, hash] = reviewed.get(id)
    if (id === 'docx') assert(!mobile && item.size === 1119068, '仅复核了 Windows 的 docx CJS 原件')
    const pkg = id === 'mediabunny' ? mediaReference(item, version, file)
      : id === 'rnnoise' ? noiseReference(item, name, version)
      : ocrPackages.has(name) ? ocrReference(item, name, version) : registerDownload(name, version)
    assert(pkg, '浏览器发行物缺少对应版本的许可 ' + name)
    const url = 'https://cdn.jsdelivr.net/npm/' + pkg.id + '/' + file
    const bytes = read(pkg.folder, file)
    assert.equal(item.package || id, name, '浏览器文件所属包变化 ' + id)
    if (mobile) assert.equal(item.version, version, '浏览器文件版本变化 ' + id)
    assert.equal(item.url, url, '浏览器文件路径变化 ' + id)
    assert.equal(item.size, bytes.length, '浏览器文件长度变化 ' + id)
    assert.equal(item.hash, hash, '浏览器文件校验清单变化 ' + id)
    assert.equal(sha(bytes), hash, '浏览器发行物需重新核对内联组件与许可 ' + id)
    if (name==='katex'&&file.endsWith('.woff2')){
      assert.equal(item.format,'font','数学字体应作为独立数据文件交付')
      assert.deepEqual(item.uses,['science.latex'])
      const {family,weight,style}=formulaFonts.find(font=>'dist/fonts/'+font.file===file)
      assert.deepEqual(item.font,{family,weight,style})
    }
    if (ocrPackages.has(name)) verifyOcrAsset(id, bytes)
    if (id === 'rnnoise') verifyNoiseAsset(bytes)
    if (name === 'pdfjs-dist') {
      assert(mobile && item.format === 'module', 'PDF.js 只审核了 Android 的两个浏览器模块')
      pdf.push(pkg.folder + '/' + file)
    }
    browserFiles.push({id, name, version, file, url, size: bytes.length, sha256: hash, delivery: 'external-only'})
  }
  if(mobile||mode==='release'&&vendors.length)assert(formulaFonts.every(font=>seen.has(font.file.slice(0,-6))),'KaTeX 字体未完整列入来源')
  if (mobile) {
    const count = [...mlFiles.keys()].filter(id => seen.has(id)).length
    assert.equal(count, mlFiles.size, '抠图与语音转写应完整列明六个外部文件')
    if (checkOnly) verifyExternalPage()
  }
  const ocr = [...seen].filter(id => id.startsWith('ocr-'))
  assert.equal(ocr.length, mobile ? 4 : 0, 'OCR 需同时核对胶水脚本、WASM 和中英文模型')
  assert.equal(pdf.length, mobile ? 2 : 0, 'PDF.js 需要同时核对主模块和 Worker 模块')
  const actual = [...contributed].filter(name => name.startsWith('node_modules/pdfjs-dist/'))
  assert.deepEqual(actual, [], 'PDF.js 应在使用时按需获取')
  for (const name of contributed) {
    assert(!/(?:node_modules\/(?:onnxruntime-web|@rmbg\/model-u2netp|@fugood\/node-whisper-wasm)\/|(?:^|\/)(?:ort\.wasm\.bundle\.min\.mjs|ort-wasm-simd-threaded\.wasm|u2netp\.onnx|whisper-node\.(?:js|wasm)|ggml-tiny-q5_1\.bin)$)/i.test(name),
      '发现不应随包分发的抠图或语音模型文件 ' + name)
    assert(!name.includes('node_modules/@jitsi/rnnoise-wasm/'), '发现不应随包分发的降噪实现或权重 ' + name)
    assert(!name.includes('node_modules/mediabunny/'), '发现不应随包分发的 Mediabunny 文件 ' + name)
    assert(!/node_modules\/(?:tesseract\.js-core|@tesseract\.js-data)\//.test(name),
      '发现不应随包分发的 OCR 文件 ' + name)
    assert(!/\/mathjs\/lib\/(?:(?:esm|cjs)\/function\/algebra\/sparse\/|browser\/)/.test(name),
      '出现未经本次分发审核的数学模块 ' + name)
  }
}

function resource(pkg, file, data, source = pkg.source) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data)
  if (!body.length || body.includes(0)) throw Error('许可为空或包含二进制数据 ' + file)
  new TextDecoder('utf-8', {fatal: true}).decode(body)
  pkg.files.push({file, source, data: body})
}

function mlReference(item) {
  const {package: name, version} = item
  if (externalBrowser.some(p => p.name === name)) return
  const registry = mlAudit.packages[name]
  const folder = 'node_modules/' + name
  assert(mobile && !grouped.has(name + '@' + version) && !lock[folder], '外部引擎不应作为随包运行依赖 ' + name)
  const github = 'https://github.com/'
  const core = name === 'onnxruntime-web'
  const vision = name === '@rmbg/model-u2netp'
  const speech = name === '@fugood/node-whisper-wasm'
  const sourceCode = core ? github + 'microsoft/onnxruntime/tree/v1.31.1'
    : vision ? github + 'danielgatis/rembg/releases/tag/v0.0.0'
      : speech ? github + 'mybigday/whisper.node/tree/' + registry.git_head
        : 'https://huggingface.co/ggerganov/whisper.cpp/tree/' + version
  const pkg = {
    id: name + '@' + version, name, version, sourceCode, source: registry?.source ?? item.url,
    declared: registry ? (registry.license ?? '未声明') : 'MIT',
    spdx: vision ? 'LicenseRef-U2NetP-ONNX-Unconfirmed' : 'MIT',
    integrity: registry?.integrity ?? 'sha256-' + Buffer.from(item.hash, 'hex').toString('base64'),
    use: ['Android ' + (item.format === 'matte' ? '智能抠图' : '语音转写') + '，仅按需获取或由用户本地导入'],
    files: [], roots: []
  }
  const add = (...names) => names.forEach(key => local(pkg, 'mobile-ml/' + key))
  if (core) {
    const notices = sourceFile('mobile-ml/onnxruntime-ThirdPartyNotices.txt')
    resource(pkg, 'ONNX Runtime Web 1.31.1 · Microsoft', lines([
      '选用 WASM 版浏览器绑定与同版单独的 WASM 文件。JS 包含同版 onnxruntime-common 和 WebAssembly 加载器。',
      '完整项目的第三方声明可查阅 ' + notices.source,
      '此为外部引擎。没有随应用提供运行时二进制文件。'
    ]), sourceCode)
    add('onnxruntime-MIT.txt')
  } else if (vision) {
    const windows = parse('src/shared/subject-model.json').assets[0]
    assert.equal(windows.sha256, item.hash, '两端抠图模型摘要不一致')
    assert.equal(windows.size, item.size)
    resource(pkg, 'U²-NetP · 权重和转换版本', lines([
      'Xuebin Qin 等 · U²-Net: Going Deeper with Nested U-Structure for Salient Object Detection.',
      'https://github.com/xuebinqin/U-2-Net · 原始模型许可说明 https://github.com/xuebinqin/U-2-Net/issues/208',
      '原始项目为 Apache-2.0。npm 镜像未声明许可，仅核对其中的 ONNX 数据，未使用其 JavaScript。',
      '镜像数据与 rembg 的下列版本逐字节相同。rembg 源码的 MIT 许可不替代模型和训练数据的条款。',
      windows.url, 'LicenseRef-U2NetP-ONNX-Unconfirmed 表示未单独确认转换版再分发权，应用不附带此模型。'
    ]), sourceCode)
    add('U-2-Net-Apache-2.0.txt', 'rembg-MIT.txt')
  } else if (speech) {
    const rn = github + 'mybigday/whisper.rn/tree/4b48946fa56332632f522e5197628024905f9cce'
    resource(pkg, 'whisper.node 单线程浏览器发行物', lines([
      '选用单线程 JS 加载器和对应 WASM，未附带运行时代码或模型。',
      'whisper.rn 子模块 ' + rn, 'Whisper 1.9.6、GGML 1.1.0 与 VAD 的版本依据 ' + rn + '/vendor/VERSIONS',
      '构建脚本使用 Emscripten。下列参考声明包括其运行时及 musl，编译依赖各有独立许可。'
    ]), sourceCode)
    add('whisper-node-MIT.txt', 'whisper-rn-MIT.txt', 'whisper-cpp-MIT.txt', 'vad-cpp-MIT.txt',
      'Emscripten-LICENSE.txt', 'musl-COPYRIGHT.txt')
  } else {
    assert.equal(name, 'ggerganov/whisper.cpp')
    resource(pkg, 'Whisper tiny · 多语言 Q5_1 模型', lines([
      '原始 Whisper 代码及权重 © 2022 OpenAI，采用 MIT。https://github.com/openai/whisper#license',
      '外部转换与量化版本来自 ggerganov 的 whisper.cpp，模型文件由用户按需取得，不随应用分发。',
      sourceCode
    ]), sourceCode)
    add('openai-whisper-MIT.txt')
  }
  externalBrowser.push(pkg)
}

function verifyExternalPage() {
  // Inspect actual raw or base64 payloads, without keeping model fragments
  // in the app, this repository, or build-time node_modules.
  const headers = new Set(Object.values(mlAudit.files).map(row => row.prefix_sha256))
  const file = mobileEntry
  const body = mobilePage
  const raw = body.toString('utf8')
  // All four reviewed binary assets contain NUL bytes, forbidden in this UTF-8 page.
  assert(!body.includes(0) &&
    !raw.includes('async function createWhisperNodeModule(') && !raw.includes('ONNX Runtime Web v1.31.1\n * Copyright'),
  file + ' 可能内嵌了应单独获取的引擎或模型')
  // Match only the 768-byte header. An unbounded quantifier can overflow
  // the regexp stack on a complete base64-encoded WASM file or model.
  for (const value of raw.matchAll(/(?:^|[^A-Za-z0-9+/])([A-Za-z0-9+/]{1024})/g)) {
    const start = Buffer.from(value[1], 'base64')
    assert(!headers.has(sha(start)), file + ' 可能内嵌了应单独获取的运行时或模型')
  }
}

// The sync distribution contains the model inside its WASM. Reference the
// upstream material without granting or implying redistribution of weights.
function noiseReference(item, name, version) {
  assert(mobile && item.package === name && item.format === 'noise' && item.global === '' &&
    !grouped.has(name + '@' + version), '仅复核了 Android 外部降噪资源')
  assert.deepEqual(item.uses, ['audio.denoise'], '降噪组件只应在用户选择音频降噪时启用')
  assert.deepEqual(Object.keys(item).sort(), ['format', 'global', 'hash', 'id', 'package', 'size', 'url', 'uses', 'version'],
    'RNNoise 只允许传递原件的下载与校验信息')
  const folder = 'node_modules/' + name
  const entry = lock[folder]
  const data = parse(folder, 'package.json')
  const declared = 'Apache-2.0'
  assert.equal(entry?.resolved, npmRegistry + name + '/-/rnnoise-wasm-' + version + '.tgz')
  assert.equal(entry.integrity, 'sha512-iEj77www43pS2Yq+cfLZb+hFuI7L5ccisBzzPMcOjjLsG4/LAlkD1CY58/8gc84nHdLBGmD/OPIWGnvYnXvB0A==')
  assert(entry.version === version && data.name === name && data.version === version)
  assert.deepEqual(data.licenses, [{type: declared, url: 'http://www.apache.org/licenses/LICENSE-2.0'}])
  const head = 'cb529a59a8478fe604e57986fc96afdaecfa6fb7'
  const repo = 'https://github.com/jitsi/rnnoise-wasm'
  const rev = '372f7b4b76cde4ca1ec4605353dd17898a99de38'
  const sourceCode = repo + '/tree/' + head
  const pkg = {
    id: name + '@' + version, name, version, folder, data, declared,
    spdx: 'Apache-2.0 AND MIT AND BSD-3-Clause AND LicenseRef-RNNoise-Weights-Unconfirmed',
    source: entry.resolved, integrity: entry.integrity, sourceCode, archive: repo + '/archive/' + head + '.zip',
    use: ['Android 音频降噪，使用时获取或从本地导入，APK 不含实现或模型'], files: [], roots: []
  }
  const notice = read(folder, 'LICENSE')
  assert.equal(sha(notice), '4646d0ab74a05730f8b3b12b6376ddccb7f0905ee5b69265b3d873b97ace3e94')
  assert(notice.includes('ESTOS GmbH') && notice.includes('BlueJimp SARL') && notice.includes('The MIT License'))
  assert(read(folder, 'Dockerfile').includes('emscripten/emsdk:3.1.14'))
  resource(pkg, '授权范围与外部权重', lines([
    'Jitsi 同步模块按 Apache-2.0 声明，另保留原始 MIT 通知。RNNoise 代码为 BSD-3-Clause。',
    'Xiph 源码 https://github.com/xiph/rnnoise/tree/' + rev,
    '编译环境 Emscripten 3.1.14。Copyright 2018 The Emscripten Authors. All rights reserved.',
    '该模块内含模型 https://media.xiph.org/rnnoise/models/rnnoise_data-0b50c45.tar.gz',
    'LicenseRef-RNNoise-Weights-Unconfirmed 表示权重许可待明确，不能据此推定已获再分发许可。',
    '请仅在适用条款允许的范围内自行获取组件并在本机处理有权使用的音频。请勿将缓存、模型或脚本打包转发。',
    'https://github.com/xiph/rnnoise/issues/284',
    'https://github.com/xiph/rnnoise/issues/286'
  ]), sourceCode)
  resource(pkg, 'package/LICENSE', notice)
  for (const key of ['RNNoise-COPYING.txt', 'source-notices.txt', 'Emscripten-LICENSE.txt', 'musl-COPYRIGHT.txt']) {
    local(pkg, 'rnnoise/' + key, '0.2.1')
  }
  externalBrowser.push(pkg)
  return pkg
}

function verifyNoiseAsset(bytes) {
  assert.equal(bytes.length, 1933102)
  const encoded = bytes.toString().match(/"data:application\/octet-stream;base64,(AGFzbQ[A-Za-z0-9+/=]+)"/)?.[1]
  assert(encoded, '无法定位同步版 RNNoise 的内嵌 WASM')
  const wasm = Buffer.from(encoded, 'base64')
  assert.equal(wasm.length, 1440118)
  assert.equal(sha(wasm), '4f513a50613de74378331237886138eab52fa2650e8b1a41eb587d932d9b8850')
  if (!checkOnly) return
  const file = mobileEntry
  const html = mobilePage
  // Two locations in the actual model data, including a quantized GRU layer.
  for (const sample of [bytes, wasm, wasm.subarray(20682, 120522), wasm.subarray(273221, 420677)]) {
    for (let i = 0; i < 3; i++) {
      const marker = sample.subarray(i + 450, i + 600)
      assert(!html.includes(marker) && !html.includes(marker.toString('base64')), file + ' 意外内置降噪实现或权重')
    }
  }
}

// The APK resolves OCR from four external files. The npm metadata for a
// language package and the original training data have distinct notices.
function ocrReference(item, name, version) {
  assert(mobile && item.package === name && item.format === 'ocr' && item.global === '',
    'OCR 仅复核过 Android 外部资源 ' + item.id)
  assert.deepEqual(item.uses, ['pdf.ocr'], 'OCR 仅供已复核的 PDF 工具使用')
  assert(Object.keys(item).every(k => ['id', 'global', 'uses', 'version', 'hash', 'url', 'size', 'package', 'format'].includes(k)),
    'OCR 只允许传递下载元数据')
  const previous = externalBrowser.find(row => row.name === name)
  if (previous) return previous
  const folder = 'node_modules/' + name
  const entry = lock[folder]
  const data = parse(folder, 'package.json')
  const core = name === 'tesseract.js-core'
  const declared = core ? 'Apache-2.0' : 'MIT'
  assert.equal(entry?.resolved, npmRegistry + name + '/-/' + name.split('/').at(-1) + '-' + version + '.tgz')
  assert.equal(entry.integrity, ocrArchives.get(name), 'OCR 归档完整性与复核版本不同 ' + name)
  assert(entry.version === version && data.name === name && data.version === version &&
    entry.license === declared && data.license === declared, 'OCR 包名、版本或许可变化 ' + name)
  const repo = 'https://github.com/naptha/' + (core ? 'tesseract.js-core' : 'tessdata')
  const head = core ? 'acffef2b66eb44a31df297e11d905f4b39001068' : 'b86746569320a6103cea84cc2b8d9ee74f0f45d3'
  const sourceCode = repo + '/tree/' + head
  const pkg = {
    id: name + '@' + version, name, version, folder, declared, spdx: core ? declared : 'MIT AND Apache-2.0',
    source: entry.resolved, integrity: entry.integrity, data, sourceCode, archive: repo + '/archive/' + head + '.zip',
    use: ['Android 仅在使用 PDF 文字识别时按需获取或从本地导入，不附带实现或模型'], files: [], roots: []
  }
  if (core) {
    assert.equal(data.author, 'antimatter15')
    assert.deepEqual(data.contributors, ['jeromewu'])
    resource(pkg, '上游核心、构建方式及主要依赖', lines([
      'tesseract.js-core 7.0.0 · antimatter15, jeromewu · Apache-2.0',
      '选用官方 SIMD + LSTM 的 JS 和 WASM 文件。上游使用 Emscripten 4.0.15，编译依赖各有独立许可。',
      'Tesseract 5.3.0 · Balearica 分支及原项目贡献者 · Apache-2.0',
      'https://github.com/Balearica/tesseract/tree/2a9c1c49c360462733c386d2a44fcd22c4e21411',
      'Leptonica 1.83.0 · BSD-2-Clause · 另附作者和许可原件。',
      '其他构建输入包括 GIFLIB、IJG JPEG、libpng、libtiff、libwebp、OpenLibm 和 zlib。',
      'This software is based in part on the work of the Independent JPEG Group.',
      'Copyright (C) 2014, Thomas G. Lane, Guido Vollbeding',
      sourceCode + '/third_party'
    ]), sourceCode)
    assert(read(folder, 'LICENSE').equals(sourceFile('ocr/core-Apache-2.0.txt').data), '核心 Apache 原文变化')
    for (const file of ['core-Apache-2.0.txt', 'Tesseract-AUTHORS.txt', 'Leptonica-LICENSE.txt',
      'Emscripten-LICENSE.txt', 'giflib-COPYING.txt', 'libpng-LICENSE.txt', 'libtiff-COPYRIGHT.txt',
      'libwebp-COPYING.txt', 'libwebp-PATENTS.txt', 'openlibm-LICENSE.md']) local(pkg, 'ocr/' + file, '7.0.0')
    const zlib = sourceFile('ocr/zlib-README.txt')
    const copyright = zlib.data.indexOf('Copyright notice:')
    assert(copyright > 0 && zlib.data.includes('Jean-loup Gailly and Mark Adler'))
    resource(pkg, 'zlib README · Copyright notice', zlib.data.subarray(copyright), zlib.source)
    const jpeg = sourceFile('ocr/libjpeg-README.txt')
    const terms = jpeg.data.toString('utf8').match(/^LEGAL ISSUES\r?\n=+[\s\S]*?(?=^[A-Z ]+\r?\n=+)/m)?.[0]
    assert(terms?.includes('Thomas G. Lane') && terms.includes('Independent JPEG Group'))
    resource(pkg, 'IJG JPEG README · LEGAL ISSUES', terms, jpeg.source)
  } else {
    assert.equal(data.author?.split(' <')[0], 'Balearica')
    assert.deepEqual(data.contributors.map(c => c.name), ['Balearica', 'jeromewu'])
    resource(pkg, '原始模型与 npm 语言包声明', lines([
      name + ' ' + version + ' · npm 声明 MIT · Balearica, jeromewu',
      'npm 归档未附单独的 MIT 文件。下列 MIT 文本为通用条款。',
      '4.0.0_best_int · Tesseract OCR tessdata_best · Apache-2.0',
      '上游将模型整数化后以 gzip 压缩。训练数据仍应按原模型条款处理。',
      'https://github.com/tesseract-ocr/tessdata_best/tree/e9f15884bc503cf905c8a1dbbc9cb14458152628',
      sourceCode + '/gzip-integerize-traineddata.sh'
    ]), sourceCode)
    mitTerms(pkg)
    if (name.endsWith('/chi_sim')) local(pkg, 'ocr/tessdata_best-Apache-2.0.txt', '1.0.0')
    else resource(pkg, '模型许可', '同组简体中文和英文模型共用 tessdata_best 的 Apache 2.0 原文，见 @tesseract.js-data/chi_sim。',
      sourceFile('ocr/tessdata_best-Apache-2.0.txt').source)
  }
  externalBrowser.push(pkg)
  return pkg
}

function verifyOcrAsset(id, bytes) {
  // Validate size and digest before any decompression. The same language
  // names also exist in a different legacy + LSTM set, which is not approved.
  let model
  if (id === 'ocr-chi' || id === 'ocr-eng') {
    const [size, hash] = id === 'ocr-chi'
      ? [2471033, '9784f7c917c546424b690fcde708ce1f604a4393d08bb51ddab146d7d7c794e6']
      : [5199098, '5dc5d8d640a212c9d6184921ba103b186f50e0fed9ee716c53e6b312b400d747']
    model = gunzipSync(bytes, {maxOutputLength: size})
    assert.equal(model.length, size)
    assert.equal(sha(model), hash, '解压后语言模型变化 ' + id)
  }
  if (!checkOnly) return
  const file = mobileEntry
  const html = mobilePage
  for (const raw of model ? [bytes, model] : [bytes]) {
    assert(!html.includes(raw.toString('base64').slice(400, 560)) && !html.includes(raw),
      file + ' 意外内置 OCR 文件 ' + id)
  }
  if (id === 'ocr-core') {
    const marker = bytes.toString().match(/[\w$=.,():;{}?!+-]{96}/)?.[0]
    assert(marker && !html.includes(marker), file + ' 可能内置 OCR 脚本')
  }
}

// This external reference has no contributed bytes. Keep it separate from
// included npm packages and preserve its notices in the Android app.
function mediaReference(item, version, file) {
  const name = 'mediabunny'
  const folder = 'node_modules/' + name
  const entry = lock[folder]
  const installed = parse(folder, 'package.json')
  assert(mobile && item.format === 'esm' && !grouped.has(name + '@' + version), '仅复核了 Android 外部 Mediabunny ESM')
  assert(Object.keys(item).every(k => ['id', 'global', 'uses', 'version', 'hash', 'url', 'size', 'package', 'format'].includes(k)),
    'Mediabunny 只允许传递下载元数据')
  assert(item.global === '' && Array.isArray(item.uses) && item.uses.length > 0 &&
    item.uses.every(id => typeof id === 'string' && /^video\.[a-zA-Z0-9.-]+$/.test(id)),
    'Mediabunny 只能由已登记的视频工具加载')
  assert.equal(entry?.resolved, npmRegistry + 'mediabunny/-/mediabunny-' + version + '.tgz')
  assert.equal(entry.version, version)
  assert.equal(entry.license, 'MPL-2.0')
  assert.equal(entry.integrity, 'sha512-/1FZuI/nWLOxvDSNTyTh5dYaVenQvAzfBm3c+jkVCiaPeuR1rSoEKS5plM8l8cJxp2TLD3BhNNtYVp4lHkh4Og==')
  assert(installed.name === name && installed.version === version && installed.license === entry.license)
  const raw = read(folder, file)
  const banner = raw.toString('utf8').match(/^\/\*![\s\S]*?\*\//)?.[0]
  assert(banner?.includes('2026-present, Vanilagy and contributors') && banner.includes('mozilla.org/MPL/2.0/'),
    '请复核 Mediabunny 版权和许可声明')
  const head = '4a470008c6ec73c0ae614d7446e84374f78770ac'
  const repo = 'https://github.com/Vanilagy/mediabunny'
  const sourceCode = repo + '/tree/' + head
  const archive = repo + '/archive/' + head + '.zip'
  const pkg = {
    id: name + '@' + version, name, version, folder, declared: entry.license, spdx: entry.license,
    source: entry.resolved, integrity: entry.integrity, sourceCode, archive, files: [], roots: [],
    use: ['Android 视频处理，使用时获取或从本地导入，APK 不含此实现']
  }
  resource(pkg, '获取对应源码 · Source availability', lines([
    'Mediabunny ' + version + ' 为外部可选组件。super-slime 不分发该模块的实现。',
    '原始 TypeScript 源码及构建脚本可从下列对应提交免费获取。请同时保留 src/ 和 shared/。',
    '上游按 Mozilla Public License 2.0 提供源码。接收者依该许可享有的权利不受本应用条款限制。',
    'Source code and build scripts for this version are available under MPL 2.0 at no charge.',
    sourceCode, archive,
    '原始代码中的参考来源另列。PCM 转换参考实现的独立再分发许可尚未确认。',
    'PCM G.711 · bogdan (2012) · https://github.com/dystopiancode/pcm-g711/tree/5b8cc6a247c6eb4ee35dfb25904a89042a91438f',
    'Vorbis · Justin Ruggles (2012) · FFmpeg, LGPL-2.1-or-later',
    'https://github.com/FFmpeg/FFmpeg/blob/4bb39122545d627f11db62ff3fb503c1d27218aa/libavcodec/vorbis_parser.c',
    'https://github.com/FFmpeg/FFmpeg/blob/4bb39122545d627f11db62ff3fb503c1d27218aa/COPYING.LGPLv2.1'
  ]), sourceCode)
  resource(pkg, 'package/' + file + ' · 版权声明', banner)
  const mpl = sourceFile('mediabunny/MPL-2.0.txt')
  assert(mpl.source === entry.resolved && mpl.data.equals(read(folder, 'LICENSE')) &&
    sha(mpl.data) === '3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04',
    'Mediabunny 的 MPL 原文与核定版本不符')
  resource(pkg, mpl.file, mpl.data, mpl.source)
  local(pkg, 'mediabunny/halloweeks-MIT.txt', '1.66.8')
  if (checkOnly) {
    // A literal copied outside esbuild's module graph must not evade review.
    const marker = raw.toString().match(/[\w$=.,():;{}?!+-]{128}/)?.[0]
    assert(marker, '无法定位 Mediabunny 发行文件特征，请复核')
    const target = mobileEntry
    const html = mobilePage
    assert(!html.includes(marker) && !html.includes(raw.toString('base64').slice(400, 560)),
      target + ' 疑似包含 Mediabunny 实现')
  }
  externalBrowser.push(pkg)
  return pkg
}

function local(pkg, filename, pinned) {
  if (pinned) assert.equal(pkg.version, pinned, '升级后应重新复核 ' + pkg.name)
  const item = sourceFile(filename)
  resource(pkg, filename + ' · ' + item.file, item.data, item.source)
}

function standard(pkg) {
  const folders = [pkg.folder]
  while (folders.length) {
    const dir = folders.shift()
    for (const entry of readdirSync(path(dir), {withFileTypes: true}).sort((a, b) => sort(a.name, b.name))) {
      const name = entry.name
      if (entry.isDirectory() && /^(licenses?|licences?|notices?)$/i.test(name)) {
        folders.push(posix.join(dir, name))
        continue
      }
      if (!entry.isFile()) continue
      if (dir === pkg.folder && !/^(?:licen[cs]e|copying|copyright(?:notice)?|notice|patents?|authors?|unlicen[cs]e|legal|third[-_ ]party(?:[-_ ](?:notices?|licenses?))?|ofl)(?:[._ -].*)?$/i.test(name)) continue
      if (/\.(?:js|cjs|mjs|ts|map|json|png|woff2?)$/i.test(name)) continue
      const filename = posix.relative(pkg.folder, posix.join(dir, name))
      resource(pkg, 'package/' + filename, read(dir, name))
    }
  }
}

function fromText(pkg, filename, marker, label = '许可段落') {
  const text = read(pkg.folder, filename).toString('utf8')
  const start = text.indexOf(marker)
  assert(start >= 0, pkg.name + ' 未找到已核对的声明 ' + marker)
  resource(pkg, 'package/' + filename + ' · ' + label, text.slice(start))
}

// Font nameID 13 contains the reserved name and OFL declaration. Every WOFF2
// in this package has a TTF sibling with a directly readable SFNT name table.
function katexNotices(pkg) {
  const js = read(pkg.folder, 'dist/katex.js').toString('utf8')
  const react = js.match(/^\/\/ hyphenate and escape adapted from Facebook's React under Apache 2 license$/m)?.[0]
  const svg = js.match(/^\/\/ Many of the KaTeX SVG images[^\n]*\n(?:\/\/[^\n]*\n){4}/m)?.[0]
  assert(react && svg?.includes('Design Science') && svg.includes('Khan Academy') && svg.includes('Open Font License'),
    '请核验 KaTeX 的 React 和 SVG 改编声明')
  resource(pkg, 'package/dist/katex.js · React 与 SVG 改编声明', react + '\n\n' + svg)
  const apache = sourceFile('fontkit/Apache-2.0.txt')
  resource(pkg, 'Apache 2.0 · React 改编部分的通用许可条款', apache.data, apache.source)
  const fonts = join(pkg.folder, 'dist/fonts')
  const groups = new Map()
  const ttf = readdirSync(path(fonts)).filter(file => file.endsWith('.ttf')).sort()
  assert(ttf.length, 'KaTeX 字体缺少可复核的字体名称表')
  for (const name of ttf) {
    const data = read(fonts, name)
    let statement = ''
    for (let i = 0; i < data.readUInt16BE(4); i++) {
      const at = 12 + i * 16
      if (data.toString('ascii', at, at + 4) !== 'name') continue
      const table = data.readUInt32BE(at + 8)
      const storage = table + data.readUInt16BE(table + 4)
      for (let j = 0; j < data.readUInt16BE(table + 2); j++) {
        const record = table + 6 + j * 12
        if (data.readUInt16BE(record) !== 3 || data.readUInt16BE(record + 6) !== 13) continue
        const start = storage + data.readUInt16BE(record + 10)
        statement = Buffer.from(data.subarray(start, start + data.readUInt16BE(record + 8))).swap16().toString('utf16le')
      }
    }
    assert(statement.includes('Reserved Font Name') && statement.includes('SIL Open Font License, Version 1.1'),
      '需复核 KaTeX 字体许可 ' + name)
    const labels = groups.get(statement) || []
    labels.push(name)
    groups.set(statement, labels)
  }
  for (const [text, names] of groups) resource(pkg, 'package/dist/fonts/' + names.join(', ') + ' · nameID 13', text)
  const source = sourceFile('Nunito/LICENSE')
  const start = source.data.indexOf('SIL OPEN FONT LICENSE Version 1.1')
  assert(start >= 0 && source.data.length - start > 3500, '未找到 OFL 1.1 全文')
  resource(pkg, 'OFL 1.1 · 通用许可条款', source.data.subarray(start), source.source)
}

function afmNotices(pkg) {
  local(pkg, 'pdf-standard-fonts/Adobe-AFM-readme.txt', '1.0.0')
  const metrics = join(pkg.folder, 'lib')
  const names = readdirSync(path(metrics)).filter(f => f.endsWith('.compressed.json') && !f.startsWith('all-encodings.')).sort()
  assert.equal(names.length, 14, '请复核标准 PDF 字体度量数量')
  const groups = new Map()
  for (const filename of names) {
    const payload = Buffer.from(parse(metrics, filename), 'base64')
    const afm = JSON.parse(inflateSync(payload, {maxOutputLength: 2 * 1024 * 1024}).toString('utf8'))
    assert(afm.Notice.includes('Adobe Systems') && afm.FontName, '字体度量缺少署名 ' + filename)
    const group = groups.get(afm.Notice) || []
    group.push(filename)
    groups.set(afm.Notice, group)
  }
  for (const [text, files] of groups) {
    resource(pkg, 'package/lib/' + files.join(', ') + ' · Notice',
      'Format change: The upstream @pdf-lib/standard-fonts package represents the Adobe Core 14 AFM metrics as compressed JSON.\n\n' + text)
  }
}

function metadataMIT(pkg, version) {
  // A few upstream authors publish a metadata declaration but no full license
  // file. Keep the exact package author, identify the template and never invent
  // the copyright year or present the template as an upstream signed notice.
  assert.equal(pkg.version, version, '新版本需重新确认作者和许可 ' + pkg.id)
  assert.equal(pkg.declared, 'MIT')
  assert(pkg.data.author, '缺少原作者 ' + pkg.id)
  const {name, author, license, repository} = pkg.data
  resource(pkg, 'package/package.json · 作者和许可字段', JSON.stringify({name, version, author, license, repository}, null, 2))
  mitTerms(pkg)
}

function mitTerms(pkg) {
  const mit = sourceFile('spdx/MIT.txt')
  const start = mit.data.indexOf('Permission is hereby granted')
  assert(start > 0 && mit.data.length - start > 900, 'MIT 条款不完整')
  resource(pkg, 'MIT · SPDX 通用条款，作者和包声明见上', mit.data.subarray(start), mit.source)
}

// Some upstreams ship a prebuilt JS bundle. Its inner dependencies do not have
// their own esbuild input records in our project. Use the publisher's lock
// and tarball integrity values, not whichever version npm hoisted.
function vendored(pkg, keys) {
  const expected = new Set(keys)
  const entries = Object.entries(sources).filter(([, s]) => s.vendorOf === pkg.id)
  pkg.embedded = []
  for (const [relative, source] of entries) {
    assert(expected.has(source.packageKey), '内联归属与已审核版本不匹配 ' + relative)
    assert(source.source.startsWith(npmRegistry) && source.sourceLock.startsWith('https://github.com/'))
    assert(known.has(source.license) && source.integrity.startsWith('sha512-'), '内联许可记录不完整 ' + relative)
    const name = source.packageKey.split('node_modules/').pop()
    const data = sourceFile(relative).data
    resource(pkg, name + '@' + source.version + ' · ' + source.license + ' · ' + source.member, data, source.source)
    const record = {name, version: source.version, spdx: source.license, source: source.source,
      integrity: source.integrity, lock: source.sourceLock, packageKey: source.packageKey}
    const existing = pkg.embedded.find(item => item.packageKey === source.packageKey)
    if (existing) assert.deepEqual(existing, record, '同一内联依赖的多个许可记录不符 ' + name)
    else pkg.embedded.push(record)
  }
  for (const key of expected) assert(entries.some(([, s]) => s.packageKey === key), '未归档的内联依赖 ' + key)
}

// Source maps here are upstream inspection aids. Only notice text is copied.
function inspectMap(pkg, file, dependencies) {
  const {sources: members, sourcesContent} = parse(pkg.folder, file)
  assert.equal(members.length, sourcesContent.length, '上游映射缺少源码 ' + file)
  const names = new Set()
  for (const member of members) {
    if (!member.includes('node_modules/')) continue
    names.add(member.split('node_modules/').pop().match(/^(?:@[^/]+\/)?[^/]+/)[0])
  }
  assert.deepEqual([...names].sort(), [...dependencies].sort(), '请复核预打包依赖 ' + file)
  return members.map((name, i) => [name, sourcesContent[i] || ''])
}

function checkShared(id, dependencies) {
  const browser = browserFiles.find(item => item.id === id)
  if (!browser) return false
  for (const dep of dependencies) assert(grouped.has(dep), id + ' 缺少共享许可 ' + dep)
  browser.sharedNotices = dependencies
  return true
}

function fontkitNotices(pkg) {
  // npm 1.1.1 has no gitHead. All four JS files match npm 1.1.0 byte-for-byte.
  // Use the 1.1.0 public lock and the identifiers in both unminified bundles.
  const hashes = {
    'fontkit.umd.js': 'd60739f02b41b636ee0cc2fb79ba589958144f9240e585dbc19e6a3b08d82825',
    'fontkit.es.js': '62ad9c769e6a7a9028b0c711504908f0a231955b39619aaabd56dd4eabe800be'
  }
  for (const [file, hash] of Object.entries(hashes)) {
    const data = read(pkg.folder, 'dist', file)
    assert.equal(sha(data), hash, '需要重新核对 fontkit 内联代码 ' + file)
    const text = data.toString('utf8')
    for (const marker of ['Joyent, Inc.', 'Niklas von Hertzen', '2013 Google Inc.', 'var deepEqual',
      'var dfa =', 'var restructure', 'var UnicodeTrie', 'var clone_1', 'var safer_1', 'BrotliInput',
      'var regexp_prototype_flags', 'function GetIntrinsic', 'github.com/lodash/lodash/blob/4.17.15']) {
      assert(text.includes(marker), 'fontkit 依赖或声明变化 ' + marker)
    }
    assert.equal(text.match(/function fromByteArray/g)?.length, 2)
    assert.equal(text.match(/var tinyInflate/g)?.length, 2)
    assert.equal(text.match(/github\.com\/behdad\/harfbuzz\//g)?.length, 3)
  }
  for (const f of ['fork-license-excerpt.txt', 'foliojs-fontkit-LICENSE.txt', 'embedded-notices.txt',
    'Apache-2.0.txt', 'browser-ports.txt', 'Unicode-2020.txt', 'harfbuzz/COPYING',
    'harfbuzz/hb-ot-shape-complex-indic.cc.txt', 'harfbuzz/hb-ot-shape-complex-arabic.cc.txt',
    'harfbuzz/hb-ot-shape-fallback.cc.txt']) local(pkg, 'fontkit/' + f, '1.1.1')
  resource(pkg, 'package/package.json · 分支元数据', JSON.stringify({
    name: pkg.name, author: pkg.data.author, contributors: pkg.data.contributors, license: pkg.declared
  }, null, 2))
  checkShared(pkg.name, ['pako@1.0.11', 'inherits@2.0.4'])
  const keys = [
    '@babel/helpers', '@pdf-lib/brotli', '@pdf-lib/brotli/node_modules/base64-js', '@pdf-lib/restructure',
    '@pdf-lib/unicode-properties', 'base64-arraybuffer', 'base64-js', 'buffer', 'clone', 'deep-equal',
    'define-properties', 'dfa', 'es-abstract', 'function-bind', 'has', 'has-symbols', 'iconv-lite',
    'ieee754', 'is-arguments', 'is-date-object', 'is-regex', 'lodash', 'object-is', 'object-keys',
    'process-es6', 'regexp.prototype.flags', 'safer-buffer', 'tiny-inflate', 'unicode-trie',
    'unicode-trie/node_modules/tiny-inflate'
  ]
  vendored(pkg, keys.map(key => 'node_modules/' + key))
  // The two forks, dfa, tiny-inflate 1.0.2 and unicode-trie declare MIT
  // only in the metadata and README. Preserve the actual authors and terms.
  assert.equal(pkg.files.filter(f => f.file.includes('selected fields')).length, 5)
  mitTerms(pkg)
}

function pdfLibNotices(pkg) {
  const mapped = inspectMap(pkg, 'dist/pdf-lib.js.map', ['tslib', 'pako', '@pdf-lib/standard-fonts', '@pdf-lib/upng'])
  const authors = new Set()
  for (const [name, content] of mapped) {
    if (!name.startsWith('../es/')) continue
    const blocks = content.match(/\/\*[^]*?\*\/|(?:^\/\/[^\n]*(?:\n|$))+/gm) || []
    for (const block of blocks.filter(comment => comment.includes('Copyright'))) {
      const author = ['Niklas von Hertzen', 'Mozilla Foundation', 'Glyph & Cog', 'Devon Govett'].find(a => block.includes(a))
      assert(author && block.length < 1000, '需复核 pdf-lib 原始署名 ' + name)
      authors.add(author)
      resource(pkg, 'package/dist/pdf-lib.js.map · ' + name, block)
    }
  }
  assert.equal(authors.size, 4, 'pdf-lib 改编声明不全')
  local(pkg, 'pdf-lib/pdfkit-LICENSE.txt', '1.17.1')
  if (checkShared(pkg.name, ['@pdf-lib/standard-fonts@1.0.0', '@pdf-lib/upng@1.0.1', 'pako@1.0.11'])) {
    vendored(pkg, ['node_modules/pako', 'node_modules/tslib'])
  } else {
    // The ESM streams alone contain Apache-licensed Mozilla / XPDF ports.
    local(pkg, 'fontkit/Apache-2.0.txt')
  }
}

function readerNotices(pkg) {
  assert.equal(pkg.version, '6.5.438')
  assert.equal(sha(read(pkg.folder, 'LICENSE')), sha(sourceFile('pdfjs-dist/LICENSE').data), 'PDF.js 许可变化')
  const headers = new Set()
  const years = new Set()
  const externalJs = new Set()
  const authors = new Map()
  for (const {file} of browserFiles.filter(item => item.name === pkg.name)) {
    const js = read(pkg.folder, file).toString('utf8')
    const header = js.match(/^\/\*\*[^]*?@licend[^]*?\*\//)?.[0]
    assert(header?.includes('Copyright 2024 Mozilla Foundation'), 'PDF.js 页首许可变化 ' + file)
    headers.add(header)
    assert(js.includes('https://github.com/zloirock/core-js/blob/v3.51.0/LICENSE'), 'core-js 版本变化')
    const map = file.replace('.min.mjs', '.mjs.map')
    for (const [full, content] of inspectMap(pkg, map, ['core-js'])) {
      const name = full.replace('webpack://pdf.js/./', '')
      if (name.startsWith('external/')) externalJs.add(name)
      if (!/^(?:src|external)\//.test(name)) continue
      for (const [block] of content.matchAll(/\/\* Copyright [^]*?\*\//g)) {
        const year = block.match(/Copyright \d{4} Mozilla Foundation/)?.[0]
        if (year) years.add(year)
        else {
          assert(/Opera Software ASA|Glyph & Cog, LLC|Google Inc\./.test(block), 'PDF.js 出现新署名 ' + name)
          authors.set(name, block)
        }
      }
    }
  }
  assert.equal(headers.size, 1)
  resource(pkg, 'package/legacy/build/pdf.min.mjs + pdf.worker.min.mjs · @licstart', [...headers][0])
  assert(years.size && authors.size === 3, 'PDF.js 原始署名不全')
  resource(pkg, 'package/legacy/build/pdf.mjs.map + pdf.worker.mjs.map · Mozilla', lines([...years].sort()))
  for (const [name, block] of authors) resource(pkg, 'package/legacy/build/*.mjs.map · ' + name, block)
  assert.deepEqual([...externalJs].sort(), ['external/brotli/decode.js', 'external/jbig2/jbig2.js',
    'external/openjpeg/openjpeg.js', 'external/qcms/qcms.js', 'external/qcms/qcms_utils.js'], 'PDF.js 外部模块有变化')
  vendored(pkg, ['node_modules/core-js'])
  local(pkg, 'pdfjs-dist/brotli/LICENSE_BROTLI')
  // These license documents sit in wasm/ upstream, but are supplied here for
  // the generated JS glue only. There are no WASM binaries in the mobile APK.
  for (const codec of ['JBIG2', 'OPENJPEG', 'QCMS']) local(pkg, 'pdfjs-dist/wasm/LICENSE_PDFJS_' + codec)
}

function gifWorkerNotices(pkg) {
  assert(mobile && pkg.id === 'gif.js@0.2.0', '仅复核过 Android 的 gif.js 0.2.0 Worker')
  const file = 'dist/gif.worker.js'
  const spec = pkg.folder + '/' + file
  assert.deepEqual([...contributed].filter(s => s.startsWith(pkg.folder + '/')), [spec], 'GIF 模块范围变化')
  const worker = read(pkg.folder, file)
  assert.equal(sha(worker), 'ca9e3048557ec05d619e18b83403cd3669c88939e5fa2d6034ce7625d445970d')
  const mapped = new Map(inspectMap(pkg, file + '.map', ['browser-pack']))
  assert.deepEqual([...mapped.keys()].sort(), ['node_modules/browser-pack/_prelude.js', 'src/GIFEncoder.js',
    'src/LZWEncoder.js', 'src/TypedNeuQuant.js', 'src/gif.worker.coffee'])
  const readme = read(pkg.folder, 'README.md').toString('utf8')
  const ack = readme.indexOf('## Acknowledgements')
  const license = readme.indexOf('## License')
  assert(ack >= 0 && license > ack && readme.slice(license).includes('Copyright (c) 2013 Johan Nordberg'))
  resource(pkg, 'package/README.md · Acknowledgements', readme.slice(ack, license))
  fromText(pkg, 'README.md', '## License')
  const headers = []
  for (const [part, hash] of [
    ['TypedNeuQuant', 'f845bea2486075879ef35697d497679571cb653aaaf2534f41f7040a7183d925'],
    ['GIFEncoder', '25e62c4ebf3d3cc5c47a79988bc9fbdeab467e50f3fd4c28a8241378afe30a05'],
    ['LZWEncoder', 'fb3fc3ee622dfe8328fc2c9b00092f0d02974ddd5cc78d74ccfcf6b7cf2dc611']
  ]) {
    const path = 'src/' + part + '.js'
    const source = read(pkg.folder, path).toString('utf8')
    assert.equal(mapped.get(path), source, 'GIF Worker 映射与源文件不符 ' + part)
    const block = source.match(/^\/\*[^]*?\*\//)?.[0]
    assert(block && sha(block) === hash, 'GIF 原始声明有变化 ' + part)
    headers.push(block)
    resource(pkg, 'package/' + path + ' · 原始署名及声明', block)
  }
  // The text loader prefixes the distributed Worker with the complete headers.
  // The resulting input length distinguishes the tagged Worker from the raw file.
  assert.equal(meta.ui.inputs[spec]?.bytes, worker.length + Buffer.byteLength(headers.join('\n') + '\n'),
    'GIF Worker 输入长度不符，请核对三个原始声明是否保留在 Blob 内')
  const prelude = mapped.get('node_modules/browser-pack/_prelude.js')
  const notice = 'gif-js/browser-pack-LICENSE.txt'
  assert.equal(sha(prelude), sources[notice].matchedMemberSha256, 'browser-pack 注入脚本变化')
  assert(worker.includes(prelude.trim()), 'GIF Worker 缺少已核验的 browser-pack 代码')
  const original = sourceFile(notice)
  resource(pkg, 'browser-pack · James Halliday · package/LICENSE (6.0.1 / 6.0.2 identical prelude)',
    original.data, original.source)
}

function extra(pkg) {
  switch (pkg.name) {
    case 'gif.js':
      gifWorkerNotices(pkg)
      break
    case 'pdfjs-dist':
      readerNotices(pkg)
      break
    case 'pdf-lib':
      pdfLibNotices(pkg)
      break
    case 'mathjs': {
      const file = 'lib/esm/utils/lruQueue.js'
      if (contributed.has(pkg.folder + '/' + file)) {
        const block = read(pkg.folder, file).toString('utf8').match(/^(?:\/\/[^\n]*\n)+/)?.[0]
        assert(block?.includes('Mariusz Nowak') && block.includes('SPDX-License-Identifier: ISC'))
        resource(pkg, 'package/' + file + ' · 改编声明', block)
        local(pkg, 'mathjs/lru-queue-LICENSE.txt', '15.3.0')
        pkg.spdx = 'Apache-2.0 AND ISC'
      }
      break
    }
    case 'sql-formatter': {
      if (checkShared(pkg.name, ['nearley@2.20.1'])) {
        const mapped = inspectMap(pkg, 'dist/sql-formatter.min.cjs.map', ['nearley'])
        assert(mapped.some(([file]) => file.includes('/nearley@2.20.1/node_modules/nearley/lib/nearley.js')))
        assert(read(pkg.folder, 'dist/sql-formatter.min.js').includes('.nearley='))
      }
      break
    }
    case 'echarts':
      if (checkShared(pkg.name, ['tslib@2.3.0', 'zrender@6.1.0'])) {
        inspectMap(pkg, 'dist/echarts.js.map', ['tslib', 'zrender'])
      }
      break
    case 'zrender': {
      const block = read(pkg.folder, 'lib/zrender.js').toString('utf8').match(/^\/\*![^]*?\*\//)?.[0]
      assert(block?.includes('Copyright (c) 2013, Baidu Inc.'))
      resource(pkg, 'package/lib/zrender.js · 早期署名', block)
      break
    }
    case '@nodable/entities':
      local(pkg, 'nodable-entities/LICENSE.txt', '3.1.0')
      break
    case '@pdf-lib/fontkit':
      fontkitNotices(pkg)
      break
    case '@pdf-lib/standard-fonts':
      fromText(pkg, 'README.md', "## Original Repo's License")
      afmNotices(pkg)
      break
    case '@fontsource-variable/nunito':
      assert.equal(sha(read(pkg.folder, 'LICENSE')), sha(sourceFile('Nunito/LICENSE').data), 'Nunito 许可变化')
      break
    case 'katex':
      katexNotices(pkg)
      break
    case 'saxes':
      local(pkg, 'saxes/LICENSE.txt', '5.0.1')
      local(pkg, 'saxes/AUTHORS.txt')
      break
    case 'pako': {
      const files = readdirSync(path(pkg.folder, 'lib/zlib')).filter(file => file.endsWith('.js')).sort()
      const groups = new Map()
      for (const file of files) {
        const text = read(pkg.folder, 'lib/zlib', file).toString('utf8')
        const block = text.match(/(?:^\/\/[^\n]*(?:\n|$))+/m)?.[0]
        if (block?.includes('This notice may not be removed')) {
          const members = groups.get(block) || []
          members.push(file)
          groups.set(block, members)
        }
      }
      assert(groups.size, '未找到 pako 的 Zlib 声明')
      for (const [text, members] of groups) resource(pkg, 'package/lib/zlib/' + members.join(', ') + ' · 源文件许可头', text)
      break
    }
    case 'isarray':
      if (pkg.version === '1.0.0') fromText(pkg, 'README.md', '## License')
      break
    case 'seedrandom':
      if (pkg.version === '3.0.5') {
        fromText(pkg, 'README.md', 'LICENSE (MIT)')
        const header = read(pkg.folder, 'lib/alea.js').toString('utf8').split(/\r?\n\r?\n/)[1]
        assert(header?.includes('Copyright (C) 2010 by Johannes') && header.includes('THE SOFTWARE.'),
          'seedrandom 附加许可已变化')
        resource(pkg, 'package/lib/alea.js · MIT 许可头', header)
      }
      break
    case 'docx': {
      const keys = new Set()
      const online = browserFiles.find(row => row.id === 'docx')
      for (const file of ['dist/html.mjs', 'dist/index.mjs']) {
        const content = read(pkg.folder, file).toString('utf8')
        for (const match of content.matchAll(/^\/\/ ((?:node_modules\/(?:@[^/\s]+\/)?[\w-]+\/)+)/gm)) {
          keys.add(match[1].slice(0, -1))
        }
        if (file === 'dist/index.mjs') {
          const block = content.match(/\/\*\*\s*\* @license MIT\s*\* Adapted from stream-browserify[^]*?\*\//)?.[0]
          assert(block?.includes('James Halliday') && block.includes('Joyent'), 'docx 的 Stream 许可已变化')
          if (online) {
            // Verify every bundled dependency in the separately fetched CJS
            // artifact matches the ESM build used for source and license review.
            assert.equal(sha(content), 'eb899113c5274283811e6e3299133c91ddb7c4cb6845757ff4136e5a48d257a1')
            const cjs = read(pkg.folder, online.file).toString('utf8')
            const modules = text => [...text.matchAll(/^\/\/ node_modules\/([^\r\n]+)[^]*?(?=^\/\/ (?:node_modules|src)\/)/gm)]
              .map(m => [m[1], sha(m[0])])
            const names = ['nanoid/url-alphabet/index.js', 'nanoid/non-secure/index.js', 'fflate/esm/browser.js']
            assert.deepEqual(modules(cjs).map(m => m[0]), names)
            assert.equal([...cjs.matchAll(/^\/\/ node_modules\//gm)].length, names.length)
            assert.deepEqual(modules(cjs), modules(content), 'docx 的 CJS 与 ESM 内联依赖不同')
            assert.equal(sha(block), 'e70063f0647f10a167cd98fd18d3707b60d22fe02b7f21c8f30c0ba959d089bb')
            assert(cjs.includes(block), 'docx CJS 遗漏 Stream 许可')
            online.sharedNotices = ['nanoid@6.0.2', 'fflate@0.8.3', 'stream-browserify@3.0.0']
          }
          resource(pkg, 'package/dist/index.mjs' + (online ? ' 与 index.cjs' : '') + ' · stream-browserify 3.0.0 改编声明', block)
        }
      }
      assert(keys.size > 0, 'docx 的内联依赖标记已变化')
      vendored(pkg, keys)
      if (online) {
        for (const shared of online.sharedNotices.slice(0, 2)) {
          assert(pkg.embedded.some(dep => dep.name + '@' + dep.version === shared && dep.spdx === 'MIT'),
            'docx 缺少 CJS 共用的内嵌许可 ' + shared)
        }
      }
      break
    }
    case 'dompurify': {
      const js = read(pkg.folder, 'dist/purify.es.mjs').toString('utf8')
      const block = js.match(/\/\*! regenerator-runtime [^\n]+?\*\//)?.[0]
      assert(block?.includes('Facebook') && block.includes('babel-helpers'), 'DOMPurify 辅助函数声明已变化')
      resource(pkg, 'package/dist/purify.es.mjs · regenerator-runtime 声明', block)
      vendored(pkg, ['node_modules/@babel/helpers'])
      break
    }
    case 'javascript-natural-sort': {
      const text = read(pkg.folder, 'naturalSort.js').toString('utf8')
      assert(text.startsWith('/*') && text.indexOf('*/') < 500, '请重新核验自然排序库的许可注释')
      resource(pkg, 'package/naturalSort.js · 作者说明', text.slice(0, text.indexOf('*/') + 2))
      metadataMIT(pkg, '0.7.1')
      break
    }
    case '@citation-js/date':
      metadataMIT(pkg, '0.5.1')
      break
    case '@citation-js/name':
      metadataMIT(pkg, '0.4.2')
      break
    case 'binary':
      metadataMIT(pkg, '0.3.0')
      break
    case 'dijkstrajs':
      assert.equal(pkg.version, '1.0.3')
      assert(read(pkg.folder, 'LICENSE.md').includes('Wyatt Baldwin'), '署名已变化')
      mitTerms(pkg)
      break
  }
}

function validate(pkg) {
  assert(known.has(pkg.spdx), '许可缺失或尚未审核 ' + (pkg.declared || '未声明'))
  const text = pkg.files.map(f => f.data.toString('utf8')).join('\n')
  const compact = text.toLowerCase().replaceAll(/(?:\s|\/|\*)+/g, ' ')
  const test = regex => assert(regex.test(compact), '缺少完整许可内容 ' + regex)
  assert(text.length > 400, '没有找到许可全文')
  if (pkg.spdx.includes('MIT')) test(/permission is hereby granted/)
  if (pkg.spdx.includes('Apache-2.0')) test(/terms and conditions for use, reproduction, and distribution/)
  if (pkg.spdx.includes('BSD-')) test(/redistribution and use in source and binary forms/)
  if (pkg.spdx.includes('Zlib')) test(/this notice may not be removed/)
  if (pkg.spdx.includes('ISC')) test(/permission to use, copy, modify/)
  if (pkg.spdx.includes('OFL')) test(/sil open font license/)
  if (['echarts', 'mathjs'].includes(pkg.name)) assert(pkg.files.some(f => f.file === 'package/NOTICE'), '缺少 Apache NOTICE')
  if (pkg.name === 'echarts') assert(pkg.files.some(f => f.file.endsWith('LICENSE-d3')), '缺少 D3 声明')
  if (pkg.name === 'lucide-react') test(/cole bemis/)
}

function webview() {
  const sdk = {
    id: 'Microsoft.Web.WebView2@' + sdkVersion,
    name: 'Microsoft.Web.WebView2', version: sdkVersion, spdx: 'BSD-3-Clause',
    source: 'https://www.nuget.org/packages/Microsoft.Web.WebView2/' + sdkVersion,
    use: new Set(['WinForms 宿主与 x64 Loader']), files: [], roots: []
  }
  for (const file of ['LICENSE.txt', 'NOTICE.txt']) {
    const original = sourceFile('WebView2/' + file)
    const output = 'WebView2-' + file
    const data = read(out, output)
    assert.equal(sha(data), sha(original.data), 'WebView2 SDK 许可缺失或与已核对版本不一致 ' + output)
    resource(sdk, output, data, original.source)
  }
  return sdk
}

async function buildInventory() {
  collect()
  await auditBrowsers()
  const modules = [...grouped.values()].sort((a, b) => sort(a.id, b.id))
  for (const pkg of modules) {
    try {
      standard(pkg)
      extra(pkg)
      validate(pkg)
    } catch (error) {
      errors.push(pkg.id + ' · ' + error.message)
    }
  }
  if (errors.length) throw Error('以下依赖的许可需要补齐或复核\n' + lines(errors))
  return { modules, records: mobile ? modules : [...modules, webview()] }
}

function optionalInventory() {
  const packs = parse('src/main/npm-packs.json')
  const rows = []
  for (const [name, item] of Object.entries(packs).sort(([a], [b]) => sort(a, b))) {
    const release = lock['node_modules/' + name]
    assert(release?.license && release.version === item.version && release.resolved === item.url, '按需包版本或来源不匹配 ' + name)
    assert.equal('sha512-' + Buffer.from(item.sha512, 'hex').toString('base64'), release.integrity, '按需包完整性不匹配 ' + name)
    rows.push({name, version: item.version, source: item.url, license: release.license,
      integration: name === 'pdfjs-dist' ? '页面解析、渲染，字体和编解码许可另计' :
        name.includes('canvas') ? '原生画布，Skia、Rust 和 ICU 等另计' :
        name === '@img/sharp-win32-x64' ? '图像引擎，原生库与源码义务另计' : '图像引擎的 npm 依赖'})
  }
  const subject = parse('src/shared/subject-model.json')
  assert.equal(subject.assets[0].url, 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx')
  assert.equal(subject.assets[0].sha256, '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8')
  rows.push({name:'U²-NetP · Xuebin Qin 等', version:subject.version, source:subject.assets[0].url,
    license:'原模型 Apache-2.0，ONNX 转换与数据集许可需另核', integration:'按需获取权重，使用系统 Windows ML，不随包分发'})
  const tools = parse('docs/cli-assets.json')
  for (const [id, name] of [['fd', 'fd'], ['rg', 'ripgrep'], ['ffmpeg', 'FFmpeg / FFprobe']]) {
    const entry = tools[id]
    assert(entry?.version && entry.license && (entry.url.startsWith('https://github.com/') || (id === 'ffmpeg' && entry.url === 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.7z')), 'CLI 清单不完整 ' + id)
    rows.push({name, version: entry.version, source: entry.url, license: entry.license, integration: '独立 Windows 命令行工具'})
  }
  const settings = read('src/main/packages.ts').toString('utf8')
  for (const [name, version, source, license, integration, marker] of [
    ['Pandoc', '3.15', 'https://github.com/jgm/pandoc/releases/tag/3.15', 'GPL-2.0-or-later', '独立文档转换工具', '/jgm/pandoc/releases/download/3.15/'],
    ['whisper.cpp', '1.9.6 / b5907', 'https://github.com/ggml-org/whisper.cpp/releases/tag/b5907', 'MIT', '独立语音转写工具，模型单列', '/ggml-org/whisper.cpp/releases/download/b5907/'],
    ['Whisper tiny', 'ggml-tiny.bin', 'https://huggingface.co/ggerganov/whisper.cpp', 'MIT，另核模型卡及转换版本', '本地模型', '/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin'],
    ['Tesseract OCR', '5.5.3', 'https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.3', 'Apache-2.0，附带依赖另计', '独立文字识别工具', '/tesseract-ocr/tesseract/releases/download/5.5.3/'],
    ['tessdata_fast', '4.1.0', 'https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0', 'Apache-2.0', '中文简体与英文识别数据', '/tesseract-ocr/tessdata_fast/4.1.0/'],
    ['7-Zip', '26.02', 'https://github.com/ip7z/7zip/releases/tag/26.02', 'LGPL-2.1-or-later、BSD 与 unRAR 限制等', '安装时辅助解包，具体许可见官方发行物', '/ip7z/7zip/releases/download/26.02/']
  ]) {
    assert(settings.includes(marker), '组件版本或来源变化，需复核 ' + name)
    rows.push({name, version, source, license, integration})
  }
  return rows
}

function makeNotices(records) {
  const blobs = []
  let offset = 0
  const append = part => {
    const body = typeof part === 'string' ? Buffer.from(part) : part
    blobs.push(body)
    offset += body.length
  }
  const inventory = []
  const onDemandPackages = []
  const references = []
  append('super-slime · 第三方许可与版权声明\n\n')
  append('本文件按组件名称分组，保留原始许可和声明。授权安排及按需组件请见 THIRD_PARTY_LICENSES.md。\n')
  for (const pkg of [...records, ...externalBrowser]) {
    const {name, version, declared, spdx, source, integrity} = pkg
    const entry = { name, version, declared, spdx, source, integrity, roots: [...pkg.roots].sort(),
      integration: [...pkg.use], inputBytesInOutputs: pkg.bytes, embedded: pkg.embedded, notices: [] }
    const downloadOnly = !pkg.sourceCode && pkg.use.size === 1 && pkg.use.has(downloaded)
    if (downloadOnly || pkg.sourceCode) append('\n\n外部可选组件参考声明 · 应用未附带该组件的代码\n')
    if (pkg.sourceCode) {
      entry.sourceCode = pkg.sourceCode
      entry.archive = pkg.archive
    }
    append('\n' + '='.repeat(74) + '\n' + pkg.id + '\n' + spdx + '\n' + source + '\n')
    for (const doc of pkg.files) {
      append('\n--- ' + doc.file + ' ---\n')
      if (doc.source !== source) append(doc.source + '\n')
      append('\n')
      entry.notices.push({file: doc.file, source: doc.source, offset, bytes: doc.data.length, sha256: sha(doc.data)})
      append(doc.data)
      append('\n')
    }
    if (downloadOnly) onDemandPackages.push(entry)
    else if (pkg.sourceCode) references.push(entry)
    else inventory.push(entry)
  }
  const body = Buffer.concat(blobs)
  for (const pkg of [...inventory, ...onDemandPackages, ...references]) {
    assert(pkg.notices.length > 0, '缺失声明 ' + pkg.name)
    for (const doc of pkg.notices) {
      assert.equal(sha(body.subarray(doc.offset, doc.offset + doc.bytes)), doc.sha256)
    }
  }
  generated.set('THIRD_PARTY_NOTICES.txt', body)
  return {name: manifest.name, version: manifest.version, mode, format: 1, noticeSha256: sha(body),
    included: inventory, onDemandPackages, noContributedBytes: [...parsedOnly].sort(), browserFiles,
    ...(references.length ? {externalBrowser: references} : {}),
    onDemand: mobile ? meta.vendors : optionalInventory()}
}

function markdown(report, moduleCount) {
  const packages = [...report.included, ...report.onDemandPackages]
  const rows = [
    '# super-slime 第三方组件与许可',
    '',
    '本清单由 scripts/licenses.mjs 根据 esbuild 输出、package-lock.json、宿主 SDK 和单独复制的界面资源生成。',
    (mode === 'release' ? '发布构建' : '**开发构建预检，后台外部依赖未内联，不可作为发布清单**') +
      '。共核对 ' + moduleCount + ' 个 npm 包版本，其中 ' + report.onDemandPackages.length + ' 个仅供按需获取的组件使用。另含 WebView2 SDK 声明。',
    '',
    '## 查阅与复核',
    '',
    '- 发行目录 licenses/THIRD_PARTY_NOTICES.txt 合并保留许可、版权、作者及必要补充声明。licenses/manifest.json 记录源包、完整性、集成位置、原文 SHA-256 与字节偏移量。WebView2 的 LICENSE 和 NOTICE 另有独立文件。',
    '- 随包清单依据实际交付的后台模块、界面和单独复制的 Nunito 可变字体生成。按需获取的原件和依赖单列。相同包的相同版本按归档完整性合并。纯开发依赖和仅解析但未输出的输入不计入随包清单。',
    '- 完成发布构建后执行 node scripts/licenses.mjs 生成清单，随后执行 node scripts/licenses.mjs --check 核对构建输出和许可原件。此步骤完全离线。更换组件版本、编译选项、发行平台或改为自带外部二进制时需要重新核对。',
    '',
    '## 运行环境',
    '',
    '- 后台优先使用本机 Node.js 24 或更新版本。缺少时，按需下载 [Node.js ' + runtimeVersion + '](https://nodejs.org/dist/v' + runtimeVersion + '/) Windows x64 官方归档，校验后将 node.exe 和对应 [LICENSE](https://github.com/nodejs/node/blob/v' + runtimeVersion + '/LICENSE) 保存在 Data/runtime/ 下。主程序 ZIP 不含 Node.js。',
    '- .NET Framework 4.8 与 WebView2 Evergreen Runtime 由 Windows 本机提供。随包的 WebView2 托管程序集和 x64 Loader 使用下表 SDK 许可。浏览器运行时另见 [微软部署指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)。',
    '',
    '## 随包组件',
    '',
    '| 组件与来源 | 版本 | 许可表达式或声明 | 集成方式 |',
    '|---|---|---|---|',
    ...report.included.map(entry => '| [' + entry.name + '](' + entry.source + ') | ' + entry.version +
      ' | ' + entry.spdx + ' | ' + entry.integration.join('、') + ' |'),
    '',
    ...(report.onDemandPackages.length ? [
      '### 按需组件及其依赖', '',
      '以下 npm 包只用于按需获取的文件。包内保留原始声明。若部分文件已用于本机界面或后台，相关包在上表列出。', '',
      '| 组件与来源 | 版本 | 许可表达式或声明 |', '|---|---|---|',
      ...report.onDemandPackages.map(entry => '| [' + entry.name + '](' + entry.source + ') | ' + entry.version +
        ' | ' + entry.spdx + ' |'), ''
    ] : []),
    '### 声明补充',
    '',
    '- Lucide 包声明 ISC，部分图标源于 Feather，另保留相应 MIT 声明。Nunito 字体保留上游 OFL 1.1 和原作者版权。',
    '- JSZip 采用可选的 MIT 条款。DOMPurify 采用可选的 Apache-2.0 条款。各包内提供的其他许可也保留。pako 另含 Zlib 文件头。双重许可中的 AND 表示需同时遵守。',
    '- @pdf-lib/fontkit 的分支包通过 README 声明 MIT。另附原始 fontkit 署名、分支作者、内嵌组件许可和 Apache 条款。@nodable/entities 的许可从发布版本对应的 Git 提交补入。isarray 的 MIT 全文位于其 README。'
  ]
  const contains = name => packages.some(entry => entry.name === name)
  if (contains('katex')) rows.push('- KaTeX 采用 MIT。其辅助函数保留早期 React 的 Apache 声明，SVG 字形和字体保留 SIL OFL 1.1 与保留字体名。')
  if (contains('@pdf-lib/standard-fonts')) rows.push('- LicenseRef-Adobe-Core14-AFM 表示随附的 [Adobe Core 14 字体度量条款](https://github.com/matplotlib/matplotlib/blob/v3.10.8/lib/matplotlib/mpl-data/fonts/pdfcorefonts/readme.txt)。@pdf-lib/standard-fonts 已将 AFM 度量转为压缩 JSON。归档保留随文条件和各文件中的版权、商标说明。')
  if (contains('echarts')) rows.push('- ECharts 另附 Apache NOTICE 与 D3 声明，相关依赖按各自许可处理。')
  if (contains('mathjs')) rows.push('- mathjs 采用 ESM 子集，保留 Apache LICENSE、NOTICE 与 LRU 队列改编涉及的 ISC 声明。')
  const authors = ['@citation-js/name', '@citation-js/date', 'javascript-natural-sort', 'binary'].filter(contains)
  if (authors.length) rows.push('- ' + authors.join('、') + ' 的 npm 包声明 MIT 且缺少独立许可文件，保留已发布的作者和许可字段，另列 [SPDX MIT 通用条款](https://spdx.org/licenses/MIT.html)。')
  const embedded = packages.flatMap(pkg => (pkg.embedded || []).map(dep => ({...dep, parent: pkg.name})))
  if (embedded.length) rows.push(
    '', '### 上游预打包的依赖', '',
    '以下版本按相应的上游锁文件复核，从 npm 原包提取声明并记录 SHA-512。条目可能与主表中的独立依赖重合。docx 另保留 stream-browserify 3.0.0 改编声明，DOMPurify 使用的辅助函数另保留 Facebook 署名。',
    'fontkit 1.1.1 缺少源码提交标识。其四个 JS 文件与 1.1.0 完全相同，表中据后者的公开锁文件及实际代码标记追溯。未单独提供 MIT 全文的五个内嵌包保留原包作者、许可字段和 README 声明，并附通用 MIT 条款。详见 docs/license-review.md。',
    '', '| 内联来源 | 组件与来源 | 版本 | 许可 |', '|---|---|---|---|',
    ...embedded.map(entry => '| [' + entry.parent + '](' + entry.lock + ') | [' + entry.name + '](' + entry.source + ') | ' + entry.version + ' | ' + entry.spdx + ' |')
  )
  if (report.browserFiles.length) rows.push(
    '', '### Windows 按需获取的预构建文件', '',
    '首次使用相关工具时从固定地址获取下列预构建文件并校验。内嵌的旧版 pako 和 tslib 也单独归档。原始文件摘要和共用的许可见 manifest.json 的 browserFiles。', '',
    ...report.browserFiles.map(p => '- [' + p.name + ' ' + p.version + '](' + p.url + ') · ' + p.file)
  )
  rows.push(
    '',
    '## 本机或按需安装的组件',
    '',
    '下列来源和版本可在「设置 → 组件」中查看。主程序 ZIP 不含这些外部二进制、模型和组件缓存。用户本机已有版本可能不同，应以实际构建和随附许可为准。',
    '',
    '| 组件与来源 | 版本 | 许可或核查范围 | 集成方式 |',
    '|---|---|---|---|',
    ...report.onDemand.map(entry => '| [' + entry.name + '](' + entry.source + ') | ' + entry.version +
      ' | ' + entry.license + ' | ' + entry.integration + ' |'),
    '',
    '### 再分发时应复核',
    '',
    '- sharp 的 Windows 绑定包含 LGPL 库。自带 DLL 时需处理库替换、对应源码、构建脚本和其他编解码库许可。Canvas 的 Skia、ICU 和 Rust 依赖单列核查。PDF.js 的字体、Adobe CMap、ICC 与 WASM 资源有各自条款。',
    '- FFmpeg 具体授权取决于构建选项。Pandoc、Tesseract、语音模型、识别数据及解包程序要按各自发行物核查。不要将含本地组件和用户数据的 Data 目录直接重新分发。',
    '- 源码目录 docs/license-review.md 与 docs/licenses/ 保存主要上游说明、原件和复核摘要。未将尚需逐项审核的外部原生代码视为已取得再分发许可。',
    ''
  )
  return lines(rows)
}

const inventory = await buildInventory()
const report = makeNotices(inventory.records)
const notices = [...report.included, ...report.onDemandPackages]
const npmRow = p => '- [' + p.name + ' ' + p.version + '](' + p.source + ') · ' + p.spdx
const index = Buffer.from(mobile ? ['# super-slime Android 许可清单','',
  '许可原文和版权声明可在设置中查看。首次使用相关工具时，程序下载所需组件，校验后保存在本机。','',
  '## 随包组件','',...report.included.map(npmRow),
  '','## 按需组件及其依赖','',
  '下列 npm 包仅用于按需获取的文件。与随包组件共用的声明见上表。','',...report.onDemandPackages.map(npmRow),
  '', '## 内嵌组件与补充声明', '',
  ...notices.flatMap(p => (p.embedded || []).map(dep => '- ' + p.name + ' 内的 [' + dep.name + ' ' + dep.version + '](' + dep.source + ') · ' + dep.spdx)),
  ...report.browserFiles.filter(p => p.sharedNotices?.length).map(p => '- ' + p.name + ' 浏览器发行物共用上表的 ' + p.sharedNotices.join('、') + ' 声明。'),
  ...(grouped.has('pdfjs-dist@6.5.438') ? ['- PDF.js 按需获取两个 JS 模块。另保留 Brotli、Opera、Glyph & Cog 及 JBIG2、OpenJPEG、qcms 的 JS 包装层声明。未附加独立字体、CMap、ICC、图标或 WASM 文件。'] : []),
  ...(grouped.has('gif.js@0.2.0') ? ['- gif.js 仅使用编码 Worker。LicenseRef-NeuQuant-1994 对应 Anthony Dekker 的完整版权声明。另附 GIFEncoder、LZWEncoder 作者说明和 browser-pack 的 MIT 全文。'] : []),
  ...(report.externalBrowser || []).filter(p => p.name === 'mediabunny').flatMap(p => ['', '## 单独获取的可选视频组件', '',
    '- [Mediabunny ' + p.version + '](' + p.source + ') 的上游许可为 ' + p.spdx + '。APK 不含其实现，使用时获取或从本地导入校验通过的原件。',
    '- 免费获取[对应提交](' + p.sourceCode + ')或[完整源码 ZIP](' + p.archive + ')，其中包含 src、shared 及构建脚本。原版权和 MPL 全文见外部组件参考声明。PCM 参考实现的再分发许可仍待核实。']),
  ...(report.externalBrowser?.some(p => ocrPackages.has(p.name)) ? ['', '## 单独获取的文字识别组件', '',
    'OCR 引擎和语言模型由用户按需获取或从本地导入。以下许可针对原始包，模型与编译依赖单独说明。', '',
    ...report.externalBrowser.filter(p => ocrPackages.has(p.name)).map(p =>
      '- [' + p.name + ' ' + p.version + '](' + p.source + ') · npm 声明 ' + p.declared + ' · [对应源码](' + p.sourceCode + ')'),
    '- 语言包的 MIT 字段不替代训练数据的原始条款。简体中文与英文模型来自 Apache-2.0 授权的 tessdata_best，经过整数化和压缩。参考声明另列转换来源与原作者。'] : []),
  ...(report.externalBrowser || []).filter(p => p.name === '@jitsi/rnnoise-wasm').flatMap(p => ['', '## 单独获取的语音降噪组件', '',
    '- [' + p.name + ' ' + p.version + '](' + p.sourceCode + ') 同步版内含 RNNoise 权重。音频降噪时按需获取或从本地导入原件。APK 不含降噪脚本、WASM 或模型。',
    '- Jitsi 声明 Apache-2.0 并保留原始 MIT 通知。Xiph 的 BSD-3-Clause 适用于代码，模型再分发授权尚待[上游澄清](https://github.com/xiph/rnnoise/issues/284)。请在许可范围内自行获取，在本机处理有权使用的音频，避免转发缓存、脚本和模型。']),
  ...(report.externalBrowser?.some(p => p.name === 'onnxruntime-web') ? ['', '## 单独获取的抠图和语音转写组件', '',
    'APK 不含下列引擎或权重。按需下载或从本地导入后，程序在本机校验和缓存。请仅在适用许可范围内使用有权处理的素材，勿将缓存再打包转发。', '',
    ...report.externalBrowser.filter(p => p.name === 'ggerganov/whisper.cpp' || mlAudit.packages[p.name]).map(p =>
      '- [' + p.name + ' ' + p.version + '](' + p.sourceCode + ') · ' + p.spdx),
    '- U²-Net 原始项目采用 Apache-2.0。镜像未声明独立模型许可，转换版本再分发条件尚待确认。',
    '- [ONNX Runtime 项目完整第三方声明](https://github.com/microsoft/onnxruntime/blob/v1.31.1/ThirdPartyNotices.txt) 包含不同平台和构建配置的依赖，请按所用发行物核查。'] : []),
  '','## 按需获取的预构建文件','',...report.onDemand.map(p=>'- ['+p.id+' '+p.version+']('+p.url+') · SHA-256 '+p.hash),''].join('\n') : markdown(report, inventory.modules.length))
generated.set('manifest.json', Buffer.from(JSON.stringify(report, null, 2) + '\n'))
generated.set('THIRD_PARTY_LICENSES.md', index)
if (mobile && checkOnly) {
  // Verify the original notices in the shipped page as well as the source files.
  const encoded = [read('LICENSE'), index, generated.get('THIRD_PARTY_NOTICES.txt'), read('mobile/plugins/text/NOTICE.txt')]
    .map(buf => buf.toString('utf8')).join('\n\n')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const fragment = '<div hidden id="notices">' + encoded + '</div>'
  assert.equal(sha(mobilePage), meta.entrySha256, 'Android 入口与构建清单不匹配')
  checkMobileFontNotices(mobilePage)
  assert(mobilePage.includes(fragment), mobileEntry + ' 关于页的许可或源码说明不完整，请重新构建')
}
if (!checkOnly) mkdirSync(out, {recursive: true})
function deliver(file, data) {
  if (!checkOnly && (!existsSync(file) || !read(file).equals(data))) writeFileSync(file, data)
  assert(read(file).equals(data), '生成内容与文件不一致 ' + file)
}
for (const [file, data] of generated) deliver(join(out, file), data)
if(!mobile)deliver(path('THIRD_PARTY_LICENSES.md'), index)
else deliver(path('docs/android-licenses.md'),index)
console.log((checkOnly ? '已核验' : '已生成') + ' ' + mode + ' 许可清单，' + inventory.modules.length + ' 个 npm 包版本，' +
  [...notices, ...(report.externalBrowser || [])].reduce((n, item) => n + item.notices.length, 0) +
  ' 项许可和声明，' + report.onDemand.length + ' 个按需来源。')
