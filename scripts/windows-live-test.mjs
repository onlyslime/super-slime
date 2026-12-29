// Opt in to real CDN reads. Check the package against local dependency pins.
// Use an isolated profile. Never execute the downloaded bytes.
import assert from 'node:assert/strict'
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {readPackage} from './ready.mjs'
import {windowsVendors, windowsFonts} from './vendor-windows.mjs'
import {Features} from '../src/main/features.ts'
import {closure} from '../src/shared/modules.ts'

if (process.argv.length !== 3 || process.argv[2] !== '--live') {
  throw Error('联网核对需要显式运行 node --import tsx scripts/windows-live-test.mjs --live')
}
const {files} = await readPackage()
const lib = JSON.parse(files.get('main/library.json'))
const providers = [...Object.values(await windowsVendors()), ...await windowsFonts()]
const pinned = new Map(providers.map(part => [part.remote, part.hash]))
const remote = Object.values(lib.parts).filter(part => part.remote)
assert.deepEqual(new Map(remote.map(part => [part.remote, part.hash])), pinned)
assert.equal(remote.length, pinned.size)
await mkdir('artifacts', {recursive:true})
const dir = await mkdtemp(resolve('artifacts', '按需联网 验收-'))
for (const sub of ['main', 'modules']) await mkdir(join(dir, sub))
for (const [name, bytes] of files) {
  if (name === 'main/library.json' || name.startsWith('modules/')) {
    await writeFile(join(dir, name), bytes, {flag:'wx'})
  }
}
const start = () => new Features(join(dir, 'main'), join(dir, 'Data'), () => '')
const actions = Object.keys(lib.initial).map(id => [id])
// Two additional imports are requested only for specific output options.
for (const [id, provider] of [['pdf.watermark','fontkit'], ['document.convert','docx']]) {
  const part = Object.values(lib.parts).find(p => p.imports.includes('vendor/' + provider + '.cjs'))
  assert.ok(part, provider)
  actions.push([id, part.path])
}

const request = globalThis.fetch
const received = new Set()
let allowed = new Set()
let attempts = 0
let offline = false
try {
  globalThis.fetch = async (url, init) => {
    attempts++
    assert.ok(!offline && pinned.has(url.href) && allowed.has(url.href), '工具请求了无关或已缓存的组件')
    assert.equal(url.origin, 'https://cdn.jsdelivr.net')
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    assert.equal(init.body, undefined)
    assert.equal(init.method ?? 'GET', 'GET')
    const result = await request(url, init)
    if (result.ok) {
      assert.ok(!received.has(url.href), '组件重复下载')
      received.add(url.href)
    }
    return result
  }
  const first = start()
  assert.deepEqual(first.state().cached, [])
  assert.equal(attempts, 0)
  for (const [id, target] of actions) {
    const names = closure(lib, target ? [target] : lib.initial[id])
    const needed = names.map(name => lib.parts[name].remote).filter(Boolean)
    allowed = new Set(needed.filter(url => !received.has(url)))
    const before = received.size
    await first.ensure(id, AbortSignal.timeout(120000), target)
    assert.equal(received.size - before, allowed.size, id)
    if (allowed.size) console.log(id, '首次获取', allowed.size)
  }
  assert.deepEqual(received, new Set(pinned.keys()))
  const ids = Object.keys(lib.initial).sort()
  assert.deepEqual(first.state().cached.sort(), ids)
  const actual = attempts
  offline = true
  const next = start()
  assert.deepEqual(next.state().damaged, [])
  assert.deepEqual(next.state().cached.sort(), ids)
  for (const [id, target] of actions) await next.ensure(id, AbortSignal.timeout(15000), target)
  assert.equal(attempts, actual)
  console.log(ids.length, '个工具入口，另测两项按格式加载。请求', actual, '次，校验', received.size,
    '个组件共', remote.reduce((n, p) => n + p.bytes, 0), '字节。重新创建加载器后网络请求 0 次。')
  console.log('隔离缓存', dir)
} finally {
  globalThis.fetch = request
}
