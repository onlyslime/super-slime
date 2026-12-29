import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import plugins from '../src/plugins/media/index.js'
import type { Options } from '../src/shared/plugin.js'
import { execute } from './harness.js'

const plugin = (id: string) => {
  const found = plugins.find(p => p.id === 'image.' + id)
  assert.ok(found, id)
  return found
}
const dir = await mkdtemp(join(tmpdir(), 'super-slime 图片 验收 '))
const red = join(dir, '红 色.png'), blue = join(dir, '蓝 色.png'), oriented = join(dir, '方向 测试.jpg')
const duplicate = join(dir, '相同 像素.png'), corrupt = join(dir, '错误 图片.png')
const svg = join(dir, '矢量 图标.svg')
const snapshot = new Map<string, Buffer>()
const run = (id: string, files: string[], options: Options = {}, text = '') =>
  execute(plugin(id), { files, options, text, dir, engines: {} })
async function produced(id: string, files: string[], options: Options = {}, text = '') {
  const result = await run(id, files, options, text)
  assert.ok(result.files?.length, id)
  for (const file of result.files) {
    assert.equal(dirname(file), dir)
    assert.ok(!snapshot.has(file))
    assert.ok((await readFile(file)).length)
  }
  return result.files
}
async function pixel(file: string, x: number, y: number) {
  return [...await sharp(file).ensureAlpha().extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer()]
}
async function dimensions(file: string) {
  const meta = await sharp(file).metadata()
  return [meta.width, meta.height]
}

before(async () => {
  const image = sharp({ create: { width: 160, height: 90, channels: 4, background: '#ff0000' } })
  await image.clone().png().toFile(red)
  await image.clone().withExif({ IFD0: { Artist: 'super-slime' } }).png().toFile(duplicate)
  await image.clone().withMetadata({ orientation: 6 }).withExifMerge({ IFD0: { Artist: 'super-slime', Make: 'Offline' } })
    .jpeg({ quality: 98 }).toFile(oriented)
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#0000ff' } }).png().toFile(blue)
  await writeFile(corrupt, 'invalid')
  await writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="#00ff00"/></svg>')
  for (const file of [red, blue, duplicate, oriented, corrupt, svg]) snapshot.set(file, await readFile(file))
})

after(async () => {
  try {
    for (const [file, original] of snapshot) assert.deepEqual(await readFile(file), original, '原文件保持不变')
  } finally {
    sharp.cache(false)
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('image.convert · 多格式解码、批量、混合路径及重名保护', async () => {
  for (const [format, expected] of Object.entries({ webp: 'webp', png: 'png', jpg: 'jpeg', avif: 'heif', tiff: 'tiff' })) {
    const targets = await produced('convert', [red, blue], { format })
    assert.equal(targets.length, 2)
    for (const [i, file] of targets.entries()) {
      assert.equal((await sharp(file).metadata()).format, expected)
      assert.deepEqual(await dimensions(file), i ? [80, 80] : [160, 90])
      assert.ok((await pixel(file, 0, 0))[i ? 2 : 0] > 220)
    }
  }
  const [again] = await produced('convert', [red], { format: 'png' })
  assert.match(again, /\(2\)\.png$/)
})

test('image.resize / crop / rotate · 等比、裁切、方向信息与边界校验', async () => {
  const [small] = await produced('resize', [red], { width: 80, height: 0 })
  assert.deepEqual(await dimensions(small), [80, 45])
  const [padded] = await produced('resize', [red], { width: 80, height: 80, fit: 'contain' })
  assert.deepEqual(await dimensions(padded), [80, 80])
  assert.deepEqual(await pixel(padded, 0, 0), [255, 255, 255, 255])
  const [autoOrient] = await produced('resize', [oriented], { width: 45 })
  assert.deepEqual(await dimensions(autoOrient), [45, 80])
  const [cropped] = await produced('crop', [red], { width: 60, height: 30, anchor: 'offset', left: 40, top: 16 })
  assert.deepEqual(await dimensions(cropped), [60, 30])
  const [rotated] = await produced('rotate', [red], { turn: '90' })
  assert.deepEqual(await dimensions(rotated), [90, 160])
  const [reoriented] = await produced('rotate', [oriented], { turn: '90' })
  assert.deepEqual(await dimensions(reoriented), [160, 90])
  await assert.rejects(run('resize', [red], { width: 0, height: 0 }), /宽度/)
  await assert.rejects(run('crop', [red], { width: 500 }), /超出/)
  await assert.rejects(run('convert', [corrupt]), /无法解码/)
  await assert.rejects(run('resize', [red], { width: 1.3 }))
})

test('image.compress · 最长边、保持比例和不放大较小的图片', async () => {
  const [a,b]=await produced('compress',[red,blue],{format:'webp',quality:80,maxSide:96})
  assert.deepEqual(await dimensions(a),[96,54])
  assert.deepEqual(await dimensions(b),[80,80])
  const [original]=await produced('compress',[red],{format:'jpg',maxSide:0})
  assert.deepEqual(await dimensions(original),[160,90])
})

test('image.compress / watermark · 工作流逐步输出和中文水印实际像素', async () => {
  const [small] = await produced('resize', [red], { width: 120 })
  const [next] = await produced('convert', [small], { format: 'png' })
  const [compressed] = await produced('compress', [next], { format: 'webp', quality: 70 })
  assert.equal((await sharp(compressed).metadata()).format, 'webp')
  const [result] = await produced('watermark', [compressed], {
    text: '中文 & <测试>', color: '#ffffff', position: 'se', size: 14, opacity: 100, margin: 5,
  })
  assert.deepEqual(await dimensions(result), await dimensions(compressed))
  const pixels = await sharp(result).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const green = (y0: number, y1: number) => {
    let count = 0
    for (let y = y0; y < y1; y++) for (let x = 0; x < pixels.info.width; x++) {
      if (pixels.data[(y * pixels.info.width + x) * 3 + 1] > 120) count++
    }
    return count
  }
  assert.equal(green(0, 12), 0)
  assert.ok(green(30, pixels.info.height) > 20)
  await assert.rejects(run('watermark', [red], { text: '   ' }))
  const [indexed] = await produced('compress', [red], { format: 'png' })
  assert.ok((await sharp(indexed).metadata()).isPalette)
})

test('image.exif / clean · 拍摄者、方向校正与元数据清理', async () => {
  const info = await run('exif', [red, oriented])
  assert.ok(info.table?.rows.some(row => row[1] === '作者' && row[2] === 'super-slime'))
  const [out] = await produced('clean', [oriented])
  const meta = await sharp(out).metadata()
  assert.equal(meta.exif, undefined)
  assert.equal(meta.xmp, undefined)
  assert.equal(meta.orientation, undefined)
  assert.deepEqual([meta.width, meta.height], [90, 160])
})

test('image.join / gif · 图片顺序、间距、每帧尺寸及播放时长', async () => {
  const [joined] = await produced('join', [red, blue], { side: 80, gap: 3 })
  assert.deepEqual(await dimensions(joined), [80, 128])
  assert.deepEqual(await pixel(joined, 0, 2), [255, 0, 0, 255])
  assert.deepEqual(await pixel(joined, 0, 46), [255, 255, 255, 255])
  assert.deepEqual(await pixel(joined, 0, 60), [0, 0, 255, 255])
  const [gif] = await produced('gif', [red, blue], { width: 80, delay: 230, loop: 0 })
  const meta = await sharp(gif, { animated: true }).metadata()
  assert.equal(meta.pages, 2)
  assert.equal(meta.pageHeight, 45)
  assert.deepEqual(meta.delay, [230, 230])
  const last = await sharp(gif, { page: 1 }).extract({ left: 40, top: 20, width: 1, height: 1 }).raw().toBuffer()
  assert.ok(last[2] > 235 && last[0] < 20)
})

test('image.svg · 矢量图渲染与外部资源拒绝', async () => {
  const [file] = await produced('svg', [svg], { width: 128 })
  assert.deepEqual(await dimensions(file), [128, 64])
  assert.deepEqual(await pixel(file, 60, 30), [0, 255, 0, 255])
  const external = join(dir, '外部引用.svg')
  await writeFile(external, '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.invalid/x.png"/></svg>')
  await assert.rejects(run('svg', [external]), /外部引用/)
  const local = join(dir, '内部引用.svg')
  await writeFile(local, `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><defs><linearGradient id="c">
    <stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
    <rect fill="url('#c')" width="8" height="8"/></svg>`)
  const [gradient] = await produced('svg', [local], { width: 8 })
  assert.ok((await pixel(gradient, 0, 0))[0] > 200)
  assert.ok((await pixel(gradient, 7, 0))[2] > 200)
})

test('image.palette / compare / duplicates · 色值、差异预览及跨元数据重复查找', async () => {
  const colors = await run('palette', [red, blue])
  assert.deepEqual(colors.table?.rows.map(r => r[1]), ['#FF0000', '#0000FF'])
  assert.match(colors.image ?? '', /^data:image\/png;base64,/)
  const equal = await run('compare', [red, duplicate])
  assert.match(equal.summary ?? '', /100\.00%/)
  const different = await run('compare', [red, blue])
  assert.doesNotMatch(different.summary ?? '', /100\.00%/)
  assert.ok(different.image)
  const marked = Buffer.from(different.image.split(',')[1], 'base64')
  assert.equal((await sharp(marked).metadata()).width, 160)
  const groups = await run('duplicates', [red, duplicate, blue])
  assert.deepEqual(groups.table?.rows.map(r => r[2]), [red, duplicate])
  const noGroups = await run('duplicates', [red, blue])
  assert.equal(noGroups.table?.rows.length, 0)
})

test('image.qrcode / scan · 中文、表情、批量、二维码 SVG 和错误输入', async () => {
  const message = '本地二维码 😀 & <测试>'
  const [png] = await produced('qrcode', [], {}, message)
  assert.equal((await run('scan', [png])).text, message)
  const [vector] = await produced('qrcode', [], { format: 'svg' }, message)
  assert.equal(extname(vector), '.svg')
  const [rendered] = await produced('svg', [vector], { width: 512 })
  assert.equal((await run('scan', [rendered])).text, message)
  const batch = await produced('qrcode', [], { lines: true }, '第一行\n\n第二行')
  assert.equal(batch.length, 2)
  const decoded = await run('scan', [...batch, red])
  assert.match(decoded.text ?? '', /第一行[\s\S]+第二行[\s\S]+未识别/)
  await assert.rejects(run('qrcode', [], {}, ''))
  await assert.rejects(run('qrcode', [], { dark: '#ffffff' }, 'a'), /过浅/)
  await assert.rejects(run('scan', [red]), /未发现/)
})

test('image.remove-bg · 去除纯色背景并保留原有透明度', async () => {
  const alpha = join(dir, '透明 图层.png')
  await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.5 } } }).png().toFile(alpha)
  const [removed, retained, partial] = await produced('remove-bg', [red, blue, alpha], { key: '#ff0000' })
  assert.equal((await pixel(removed, 0, 0))[3], 0)
  assert.equal((await pixel(retained, 0, 0))[3], 255)
  assert.ok(Math.abs((await pixel(partial, 0, 0))[3] - 128) <= 1)
})

test('媒体工具 · 任务取消、缺少组件、文件数量和重复路径', async () => {
  assert.equal(plugin('remove-bg').engines, undefined, '纯色抠除不依赖视频引擎')
  await assert.rejects(execute(plugin('cutout'), { files: [red], dir, engines: {} }), /u2netp/)
  await assert.rejects(run('compare', [red]))
  await assert.rejects(run('join', [red]))
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(execute(plugin('resize'), { files: [red], dir }, aborted.signal))
  const alias = join(dir, "测 试'[#%03d].png")
  await copyFile(red, alias)
  const result = await produced('resize', [alias, alias], { width: 16 })
  assert.equal(new Set(result).size, 2)
  assert.deepEqual(await readFile(alias), snapshot.get(red))
})
