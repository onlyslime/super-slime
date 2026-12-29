import type { MobileContext } from '../../plugin.js'
import { extension, unique } from '../files/shared.js'
import { check, extensions, Outputs, stem, yieldTask } from '../images/core.js'
import { decode, encode, fill, place, surface, type Size } from '../images/canvas.js'
import { countCutoutPixels } from './limits.js'
import { masks } from './client.js'

const grid = { width: 320, height: 320 }
const invalid = () => new Error('图片缺少可分辨的主体，请选择背景对比更清晰的图片')

async function prepare(ctx: MobileContext) {
  const frames: Uint8ClampedArray<ArrayBuffer>[] = [], sizes: Size[] = []
  let total = 0
  for (const [i, file] of ctx.files.entries()) {
    ctx.progress(.01 + .11 * i / ctx.files.length, `${i + 1}/${ctx.files.length} · 读取图片方向和尺寸`)
    await yieldTask(ctx)
    try {
      if (!extensions.includes(extension(file))) throw new Error('请选择 JPEG、PNG、WebP 或 GIF 文件')
      await decode(ctx, file, async source => {
        const { width, height } = source
        total = countCutoutPixels(total, width * height)
        sizes.push({ width, height })
        await surface(grid, async g => {
          // Flatten only this small inference input. Compositing below uses the
          // unmodified source and preserves its existing alpha.
          fill(g)
          place(g, source)
          const data = g.getImageData(0, 0, grid.width, grid.height).data
          let contrast = false
          for (let i = 4; i < data.length; i += 4) {
            if (Math.abs(data[i] - data[0]) > 1 || Math.abs(data[i + 1] - data[1]) > 1 || Math.abs(data[i + 2] - data[2]) > 1) {
              contrast = true
              break
            }
          }
          if (!contrast) throw invalid()
          frames.push(new Uint8ClampedArray(data))
        }, true)
      })
    } catch (error) {
      check(ctx)
      throw new Error(file.name + ' · ' + (error instanceof Error ? error.message : '图片读取失败'))
    }
  }
  return { sizes, frames }
}

async function composite(ctx: MobileContext, file: File, size: Size, mask: Uint8ClampedArray, out: Outputs, name: string) {
  await surface(size, async g => {
    await decode(ctx, file, async source => {
      if (source.width !== size.width || source.height !== size.height) throw new Error('图片已变化，请重新选择')
      place(g, source)
    })
    check(ctx)
    await surface(grid, async layer => {
      const alpha = layer.createImageData(grid.width, grid.height)
      for (let i = 0; i < mask.length; i++) alpha.data[4 * i + 3] = mask[i]
      layer.putImageData(alpha, 0, 0)
      g.globalCompositeOperation = 'destination-in'
      g.drawImage(layer.canvas, 0, 0, size.width, size.height)
    })
    if (ctx.options.background !== 'clear') {
      g.globalCompositeOperation = 'destination-over'
      fill(g, ctx.options.background === 'white' ? '#ffffff' : String(ctx.options.fill))
    }
    g.globalCompositeOperation = 'source-over'
    await encode(ctx, out, g.canvas, name, 'png')
  })
}

export async function run(ctx: MobileContext) {
  // Keep full-size bitmaps and the WASM inference heap out of the same phase.
  // Only 320 × 320 tensors cross the worker boundary, in source order.
  const { frames, sizes } = await prepare(ctx)
  const alpha = await masks(ctx, frames)
  const out = new Outputs(), allocate = unique(ctx.files)
  for (const [i, file] of ctx.files.entries()) {
    ctx.progress(.71 + .28 * i / ctx.files.length, `${i + 1}/${ctx.files.length} · 合成 PNG 副本`)
    await yieldTask(ctx)
    try {
      const name = allocate(Array.from(stem(file)).slice(0, 42).join('') + '_抠图.png')
      await composite(ctx, file, sizes[i], alpha[i], out, name.slice(0, -4))
    } catch (error) {
      check(ctx)
      throw new Error(file.name + ' · ' + (error instanceof Error ? error.message : '图片合成失败，请降低分辨率'))
    }
  }
  return out.done()
}
