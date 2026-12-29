import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, release } from 'node:os'
import { resolve, join } from 'node:path'
import sharp from 'sharp'
import { cutout } from '../src/plugins/media/cutout.js'
import { installPackage, removePackage } from '../src/main/installer.js'
import { Engines } from '../src/main/engines.js'
import { executeStep } from '../src/main/execution.js'
import { execute } from './harness.js'

const matte = resolve('dist/main/matte.exe')
const source = process.env.SUPER_SLIME_TEST_MATTE ?? resolve('.cache/engines')
const available = process.platform === 'win32' && Number(release().split('.')[2]) >= 22000 &&
  existsSync(matte) && existsSync(join(source, 'u2netp.onnx'))
const fixture = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="540" height="360"><defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="#88abc5"/><stop offset="1" stop-color="#e5f2ff"/></linearGradient></defs><rect width="540" height="360" fill="url(#sky)"/><circle cx="270" cy="180" r="114" fill="#c13122"/><circle cx="226" cy="133" r="20" fill="#ffcabb"/></svg>')

test('智能抠图 · 缺少模型、损坏权重与取消在启动推理前退出', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'super-slime 抠图 校验 '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const src = join(dir, '输入 样本.png'), bad = join(dir, '错误 权重.onnx')
  await sharp(fixture).png().toFile(src)
  await writeFile(bad, Buffer.alloc(4574861))
  await assert.rejects(execute(cutout, {dir, files: [src]}), /u2netp/)
  const job = {dir, files: [src], engines: {u2netp: bad, matte}}
  await assert.rejects(execute(cutout, job), /模型校验/)
  await assert.rejects(execute(cutout, job, AbortSignal.abort()), /abort|取消/i)
})

test('智能抠图 · 安装、离线重启、批量提取、指定底色与回收进程', { skip: !available }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'super-slime 本地 主体 '))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const manager = new Engines(dir, () => ({}))
  const control = new AbortController()
  await installPackage(manager.root, 'u2netp', control.signal, () => {}, source)
  const engines = { ...new Engines(dir, () => ({})).resolve(), matte }
  const first = join(dir, '一 号.png'), second = join(dir, '二 号.jpg')
  await sharp(fixture).png().toFile(first)
  await sharp(fixture).withMetadata({orientation:6}).jpeg().toFile(second)
  const files = [first, second]
  const originals = await Promise.all(files.map(file => readFile(file)))
  const active = new Set<number>(), steps: number[] = []
  const result = await executeStep(cutout, {files,engines}, dir, dir, {
    signal: control.signal, log(){}, progress(value){steps.push(value)},
    child(pid, alive) { if (alive) active.add(pid); else active.delete(pid) },
  })
  assert.equal(active.size, 0)
  assert.equal(steps.at(-1), 1)
  assert.equal(result.files?.length, 2)
  for (const [index, path] of result.files!.entries()) {
    const {info, data} = await sharp(path).raw().toBuffer({resolveWithObject:true})
    assert.deepEqual([info.width,info.height,info.channels], index ? [360,540,4] : [540,360,4])
    assert.ok(data[3] < 20, '移除角落背景')
    assert.ok(data[4 * (info.height / 2 * info.width + info.width / 2) + 3] > 235, '保留圆形中心')
    assert.deepEqual(await readFile(files[index]), originals[index])
  }
  const color = await execute(cutout, {dir, files:[first], engines, options:{background:'color',fill:'#f0a13d',edge:'clear'}})
  const {info,data} = await sharp(color.files![0]).raw().toBuffer({resolveWithObject:true})
  assert.equal(info.channels, 3)
  assert.deepEqual([...data.subarray(0,3)], [240,161,61])
  assert.notEqual(color.files![0],result.files![0])
  await removePackage(manager.root, 'u2netp')
  assert.ok(!manager.scan().find(x=>x.id==='u2netp')!.path)
})
