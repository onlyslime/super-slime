import { createHash } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import model from '../../shared/subject-model.json'
import { baseImage, limitPixels, openImage, sharpApi, writeImage } from './raster.js'
import { color, each, media, outputs, select, stem, withScratch } from './shared.js'

export const cutout = media({
  ...baseImage, id: 'image.cutout', name: '智能抠图', icon: 'ScanLine',
  description: '自动提取照片主体，生成透明 PNG 或更换底色',
  keywords: ['去背景', 'AI', '自动抠图', '主体分割', '背景移除', '换底色', 'rembg', 'remove background'],
  produces: ['png'], engines: ['u2netp'],
  fields: [
    select('background', '背景', { clear: '透明', color: '指定颜色' }, 'clear'),
    { ...color('fill', '背景颜色', '#ffffff'), showIf: { key: 'background', value: 'color' } },
    select('edge', '边缘处理', { soft: '柔和过渡', clear: '干净利落' }, 'soft'),
  ],
  hint: '使用 Windows 11 自带的 Windows ML 在本机处理，适合主体清晰的单张或多张照片。细小发丝和半透明物体可能有误差。每张最多 2,400 万像素。',
  async run(ctx) {
    const path = ctx.engine('u2netp')
    const spec = model.assets[0]
    if ((await stat(path)).size !== spec.size ||
        createHash('sha256').update(await readFile(path)).digest('hex') !== spec.sha256) {
      throw Error('抠图模型校验未通过，请在「设置 → 组件」重新安装 U²-NetP')
    }
    const sharp = await sharpApi()
    const files = await each(ctx, (file, tick) => withScratch(ctx, async dir => {
      const { image, width, height } = await openImage(file)
      limitPixels(width, height, 24_000_000)
      tick(0.08, '识别图像方向')
      const pixels = await image.clone().flatten({ background: '#ffffff' }).toColourspace('srgb')
        .resize(320, 320, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().raw().toBuffer()
      const input = join(dir, 'input.rgb'), output = join(dir, 'mask.gray')
      await writeFile(input, pixels, { flag: 'wx', signal: ctx.signal })
      tick(0.2, '提取主体')
      await ctx.exec('matte', [path, input, output], { timeout: 120000, maxBuffer: 1024 * 1024 })
      const mask = await readFile(output)
      if (mask.length !== 320 * 320) throw Error('无法读取主体蒙版')
      tick(0.68, '细化轮廓')
      const layer = sharp(mask, { raw: { width: 320, height: 320, channels: 1 } })
        .resize(width, height, { fit: 'fill', kernel: 'cubic' }).greyscale()
      if (ctx.options.edge === 'clear') layer.linear(1.6, -76.5)
      const alpha = await layer.raw().toBuffer()
      ctx.signal.throwIfAborted()
      // Preserve existing transparency and work in unpremultiplied sRGB.
      const rgba = await image.toColourspace('srgb').ensureAlpha().raw().toBuffer()
      if (rgba.length !== width * height * 4 || alpha.length !== width * height) throw Error('图片通道与蒙版尺寸不一致')
      for (let i = 0, j = 3; i < alpha.length; i++, j += 4)
        rgba[j] = Math.round(rgba[j] * alpha[i] / 255)
      tick(0.85, '导出 PNG')
      const result = sharp(rgba, { raw: { width, height, channels: 4 } })
      if (ctx.options.background === 'color') result.flatten({ background: String(ctx.options.fill) })
      return writeImage(ctx, result.png(), stem(file) + '_抠图.png')
    }))
    return outputs(files)
  },
})
