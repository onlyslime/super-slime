import { setImmediate as yieldToQueue } from 'node:timers/promises'
import { colorKey } from '../../shared/chroma.js'
import { basename, join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { OverlayOptions } from 'sharp'
import type { Plugin } from '../../shared/plugin.js'
import { baseImage, limitPixels, openImage, raster, sharpApi, stillHint, transform, writeImage } from './raster.js'
import { color, each, media, num, outputs, select, stem } from './shared.js'

/** Limit cold-start cost on Windows installations with thousands of fonts. */
function canvasForText(text: string) {
  const previous = process.env.DISABLE_SYSTEM_FONTS_LOAD
  let canvas: typeof import('@napi-rs/canvas')
  try {
    if (process.platform === 'win32') process.env.DISABLE_SYSTEM_FONTS_LOAD = '1'
    canvas = createRequire(import.meta.url)('@napi-rs/canvas')
  } finally {
    if (previous === undefined) delete process.env.DISABLE_SYSTEM_FONTS_LOAD
    else process.env.DISABLE_SYSTEM_FONTS_LOAD = previous
  }
  if (process.platform === 'win32') {
    const fonts = canvas.GlobalFonts
    const dir = join(process.env.SystemRoot || 'C:\\Windows', 'Fonts')
    const chinese = /\p{Script=Han}|[\u3000-\u303f]/u.test(text)
    const alias = chinese ? 'super-slimeCJK' : 'super-slimeLatin'
    const choices = chinese ? ['msyh.ttc', 'Deng.ttf', 'simhei.ttf', 'NotoSansSC-VF.ttf'] : ['segoeui.ttf', 'arial.ttf']
    if (!fonts.has(alias) && !choices.some(name => fonts.registerFromPath(join(dir, name), alias))) {
      throw new Error('请安装相应的 Windows 字体后再添加文字水印')
    }
    if (/\p{Extended_Pictographic}/u.test(text) && !fonts.has('super-slimeEmoji')) {
      fonts.registerFromPath(join(dir, 'seguiemj.ttf'), 'super-slimeEmoji')
    }
    return { createCanvas: canvas.createCanvas, family: `"${alias}", "super-slimeEmoji", sans-serif` }
  }
  return { createCanvas: canvas.createCanvas, family: 'sans-serif' }
}

const watermark = media({
  ...baseImage, id: 'image.watermark', name: '图片水印', icon: 'Stamp',
  description: '批量叠加文字水印，自定义位置、颜色和透明度', keywords: ['版权', '署名', '水印', 'watermark'],
  produces: ['png', 'jpg', 'webp', 'avif', 'tiff'],
  fields: [
    { key: 'text', type: 'text', label: '水印内容', default: 'super-slime', required: true, placeholder: '例如 © 我的工作室' },
    select('position', '水印位置', { se: '右下角', sw: '左下角', ne: '右上角', nw: '左上角', center: '居中' }, 'se'),
    num('size', '字号（像素）', 36, 6, 512, '内容过长时自动缩小'),
    num('opacity', '不透明度（%）', 78, 1, 100),
    color('color', '文字颜色', '#ffffff'),
    { type: 'checkbox', key: 'shadow', label: '添加柔和阴影，增强浅色背景下的可读性', default: true },
    num('margin', '边距（像素）', 24, 0, 800, '大幅留白时将限制为短边的 20%'),
  ],
  hint: stillHint,
  run: transform('水印', async ({ image, width, height }, opts) => {
    const text = String(opts.text).trim()
    if (!text || text.length > 128 || /[\x00-\x1f]/.test(text)) throw new Error('请输入 1 到 128 个字符的单行水印')
    if (Math.min(width, height) < 8) throw new Error('图像太小，无法放置可见水印')
    const { createCanvas, family } = canvasForText(text)
    const margin = Math.min(Math.floor(Math.min(width, height) / 5), Number(opts.margin))
    // Measure actual system glyphs before allocating an overlay. No user text is parsed as markup.
    const probe = createCanvas(1, 1).getContext('2d')
    const font = `${opts.size}px ${family}`
    probe.font = font
    const metrics = probe.measureText(text)
    const padding = Math.ceil(Number(opts.size) / 8)
    const w = Math.ceil(metrics.width + 2 * padding)
    const h = Math.ceil(metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent + 2 * padding)
    const scale = Math.min(1, (width - 2 * margin) / w, (height - 2 * margin) / h, 16384 / w)
    const info = { width: Math.ceil(w * scale), height: Math.ceil(h * scale) }
    const canvas = createCanvas(info.width, info.height)
    const brush = canvas.getContext('2d')
    brush.scale(scale, scale)
    brush.globalAlpha = Number(opts.opacity) / 100
    brush.font = font
    brush.fillStyle = String(opts.color)
    if (opts.shadow) {
      brush.shadowColor = 'rgba(0,0,0,0.55)'
      brush.shadowBlur = padding * scale
      brush.shadowOffsetY = padding * scale / 3
    }
    brush.fillText(text, padding, padding + metrics.actualBoundingBoxAscent)
    const data = await canvas.encode('png')
    const pos = String(opts.position)
    const left = pos === 'center' ? Math.floor((width - info.width) / 2) : pos.endsWith('e') ? width - info.width - margin : margin
    const top = pos === 'center' ? Math.floor((height - info.height) / 2) : pos.startsWith('s') ? height - info.height - margin : margin
    return image.composite([{ input: data, left, top }])
  }),
})

const joinImages = media({
  ...baseImage, id: 'image.join', name: '图片拼接', icon: 'GalleryVerticalEnd',
  description: '将多张图片按顺序拼成长图或横幅', keywords: ['合并', '长截图', '拼图', 'join', 'stitch'],
  minFiles: 2, maxFiles: 120, produces: ['png'],
  fields: [
    select('direction', '拼接方向', { vertical: '从上到下', horizontal: '从左到右' }, 'vertical'),
    num('side', '统一宽度或高度（像素）', 0, 0, 8192, '纵向统一宽度，横向统一高度。填 0 采用最小原图尺寸'),
    num('gap', '图片间距（像素）', 0, 0, 512),
    color('background', '背景颜色', '#ffffff'),
  ],
  hint: '以列表顺序为准，支持最多 120 张图片。透明区域填充背景色，动图只取首帧。',
  async run(ctx) {
    const sharp = await sharpApi()
    const vertical = ctx.options.direction === 'vertical'
    const gap = Number(ctx.options.gap)
    const inputs: { file: string; w: number; h: number }[] = []
    for (const file of ctx.files) {
      ctx.signal.throwIfAborted()
      const { width, height } = await openImage(file)
      inputs.push({ file, w: width, h: height })
    }
    const side = Number(ctx.options.side) || Math.min(...inputs.map(i => vertical ? i.w : i.h))
    const layouts = inputs.map(({ file, w, h }) => ({
      file, width: vertical ? side : Math.max(1, Math.round(side * w / h)),
      height: vertical ? Math.max(1, Math.round(side * h / w)) : side,
    }))
    const length = layouts.reduce((acc, item) => acc + (vertical ? item.height : item.width) + gap, -gap)
    const width = vertical ? side : length, height = vertical ? length : side
    limitPixels(width, height, 48_000_000)
    const overlays: OverlayOptions[] = []
    let offset = 0
    for (const [i, item] of layouts.entries()) {
      ctx.signal.throwIfAborted()
      ctx.progress(0.8 * i / inputs.length, `拼接 ${i + 1}/${inputs.length}`)
      const { image } = await openImage(item.file)
      const data = await image.resize(item.width, item.height, { fit: 'fill' }).png().toBuffer()
      overlays.push({ input: data, top: vertical ? offset : 0, left: vertical ? 0 : offset })
      offset += (vertical ? item.height : item.width) + gap
    }
    ctx.progress(0.85, `导出 ${width} × ${height}`)
    const output = sharp({ create: { width, height, channels: 3, background: String(ctx.options.background) } })
      .composite(overlays).png()
    return outputs([await writeImage(ctx, output, `${stem(ctx.files[0])}_拼接.png`)])
  },
})

const makeGif = media({
  ...baseImage, id: 'image.gif', name: '图片制作 GIF', icon: 'Clapperboard',
  description: '将多张静态图按顺序合成为 GIF 动画', keywords: ['动图', '帧动画', 'animation', 'GIF'],
  minFiles: 2, maxFiles: 100, produces: ['gif'],
  fields: [
    num('width', '画面宽度（像素）', 640, 8, 2048, '按首图比例确定高度，不放大首图'),
    num('delay', '每帧停留（毫秒）', 400, 20, 60000, 'GIF 以 10 毫秒为单位取整', 10),
    num('loop', '播放次数', 0, 0, 65535, '填 0 无限循环'),
    color('background', '留白颜色', '#ffffff'),
  ],
  hint: '按列表顺序等比缩放，保留全图。最多 100 帧，总计不超过 3600 万像素。',
  async run(ctx) {
    const sharp = await sharpApi()
    const first = await openImage(ctx.files[0])
    const width = Math.min(first.width, Number(ctx.options.width))
    const height = Math.max(1, Math.round(width * first.height / first.width))
    const frameSize = width * height * 4
    if (width * height * ctx.files.length > 36_000_000 || height > 8192) throw new Error('请减少帧数或画面宽度，动图画面过大')
    const raw = Buffer.alloc(frameSize * ctx.files.length)
    for (const [i, file] of ctx.files.entries()) {
      ctx.signal.throwIfAborted()
      ctx.progress(0.78 * i / ctx.files.length, `准备第 ${i + 1}/${ctx.files.length} 帧`)
      const { image } = i ? await openImage(file) : first
      const pixels = await image.resize(width, height, { fit: 'contain', background: String(ctx.options.background) })
        .flatten({ background: String(ctx.options.background) }).toColourspace('srgb').ensureAlpha().raw().toBuffer()
      if (pixels.length !== frameSize) throw new Error('无法读取完整 GIF 帧')
      pixels.copy(raw, i * frameSize)
    }
    ctx.progress(0.8, '正在编码 GIF')
    const image = sharp(raw, { raw: { width, height: height * ctx.files.length, channels: 4, pageHeight: height } })
      .gif({
        delay: Array<number>(ctx.files.length).fill(Math.round(Number(ctx.options.delay) / 10) * 10),
        loop: Number(ctx.options.loop), keepDuplicateFrames: true,
      })
    return outputs([await writeImage(ctx, image, `${stem(ctx.files[0])}_动画.gif`)])
  },
})

const chromaKey = media({
  ...baseImage, id: 'image.remove-bg', name: '纯色背景移除', icon: 'Scan',
  description: '按颜色抠除白底、绿幕等单色背景，保留透明度', keywords: ['去底', '抠图', '透明背景', 'chroma key'],
  produces: ['png'],
  fields: [
    color('key', '背景颜色', '#ffffff'),
    num('tolerance', '颜色容差（%）', 5, 1, 100),
    num('blend', '柔化边缘（%）', 3, 0, 100),
  ],
  hint: '颜色接近背景的主体区域也会变透明。适合纯色背景，只处理首帧。',
  async run(ctx) {
    const sharp = await sharpApi()
    const key = colorKey(String(ctx.options.key), Number(ctx.options.tolerance), Number(ctx.options.blend))
    const files = await each(ctx, async (file, tick) => {
      const { image, width, height } = await openImage(file)
      const data = await image.toColourspace('srgb').ensureAlpha().raw().toBuffer()
      if (data.length !== width * height * 4) throw Error('无法转换图片颜色通道')
      const block = 4 * 1024 * 1024
      for (let offset = 0; offset < data.length; offset += block) {
        tick(0.15 + 0.65 * offset / data.length, '处理透明背景')
        key(data.subarray(offset, offset + block))
        await yieldToQueue(undefined, { signal: ctx.signal })
      }
      const out = sharp(data, {raw: {width, height, channels: 4}})
      return writeImage(ctx, out.png(), stem(file) + '_透明.png')
    })
    return outputs(files)
  },
})

const createQR = media({
  id: 'image.qrcode', name: '二维码生成', category: 'image', icon: 'QrCode',
  description: '把文字、网址或多行内容转成 PNG 或 SVG', keywords: ['二维码', 'QR code', '生成器'],
  input: 'text', output: 'files', produces: ['png', 'svg'],
  placeholder: '输入文字或网址', sample: 'super-slime · 离线工具箱',
  fields: [
    select('format', '输出格式', { png: 'PNG 位图', svg: 'SVG 矢量图' }, 'png'),
    num('width', '边长（像素）', 512, 128, 2048),
    select('level', '容错级别', { L: '低 · 约 7%', M: '中 · 约 15%', Q: '较高 · 约 25%', H: '高 · 约 30%' }, 'M'),
    color('dark', '码点颜色', '#101828'),
    { key: 'lines', label: '每行生成一个二维码，跳过空行', type: 'checkbox', default: false },
  ],
  hint: '使用白色背景。建议保留较高对比度，长文本可降低容错级别。内容仅在本机编码。',
  async run(ctx) {
    const QRCode = (await import('qrcode')).default
    if (!ctx.text.trim()) throw new Error('请输入二维码内容')
    const messages = ctx.options.lines ? ctx.text.split(/\r\n|\n|\r/).filter(line => line.trim()) : [ctx.text]
    if (messages.length > 200) throw new Error('每批最多 200 个二维码')
    const dark = String(ctx.options.dark)
    const [r, g, b] = [1, 3, 5].map(i => parseInt(dark.slice(i, i + 2), 16))
    if (0.299 * r + 0.587 * g + 0.114 * b > 170) throw new Error('码点颜色过浅，请选择深色')
    const format = String(ctx.options.format)
    const opts = {
      width: Number(ctx.options.width), margin: 4, color: { dark, light: '#ffffff' },
      errorCorrectionLevel: ctx.options.level as 'L' | 'M' | 'Q' | 'H',
    }
    const files: string[] = []
    let image: string | undefined
    for (const [index, message] of messages.entries()) {
      ctx.signal.throwIfAborted()
      ctx.progress(index / messages.length, `编码 ${index + 1}/${messages.length}`)
      if (Buffer.byteLength(message) > 7100) throw new Error(`第 ${index + 1} 项内容过长，请拆分后再生成`)
      let data: Buffer | string
      try {
        const modules = QRCode.create(message, opts).modules.size + 8
        if (modules * 2 > opts.width) throw new RangeError()
        data = format === 'png'
          ? await QRCode.toBuffer(message, { ...opts, type: 'png' })
          : await QRCode.toString(message, { ...opts, type: 'svg' })
      } catch (err) {
        if (err instanceof RangeError) throw new Error('二维码边长太小，请增大输出尺寸或缩短输入')
        throw new Error(`第 ${index + 1} 项内容过长，请拆分或降低容错级别`, { cause: err })
      }
      const output = ctx.output(`二维码_${String(index + 1).padStart(3, '0')}.${format}`)
      await writeFile(output, data, { flag: 'wx', signal: ctx.signal })
      files.push(output)
      if (!index) {
        const preview = format === 'png' && opts.width <= 512 ? data as Buffer :
          await QRCode.toBuffer(message, { ...opts, width: 512 })
        image = `data:image/png;base64,${preview.toString('base64')}`
      }
    }
    return { ...await outputs(files), image }
  },
})

const scanQR = media({
  id: 'image.scan', category: 'image', name: '二维码识别', icon: 'ScanLine',
  description: '从本地图片读取二维码内容，支持批量识别', keywords: ['扫码', '解码', 'QR', 'scan'],
  input: 'files', extensions: raster, output: 'text',
  hint: '每张图提取一个二维码，不会自动打开识别出的链接。动图取首帧。',
  async run(ctx) {
    const jsQR = (await import('jsqr')).default
    const results = await each(ctx, async file => {
      const { image, width, height } = await openImage(file)
      for (const size of [1280, 3072]) {
        ctx.signal.throwIfAborted()
        const { data, info } = await image.clone()
          .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
          .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        const code = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), info.width, info.height)
        if (code) return code.data || new TextDecoder().decode(Uint8Array.from(code.binaryData))
        if (Math.max(width, height) <= size) break
      }
      return null
    })
    const count = results.filter(v => v !== null).length
    if (!count) throw new Error('未发现可读取的二维码，请选择更清晰、边缘完整的图片')
    const text = results.length === 1 ? results[0]! : results.map((v, i) =>
      `${basename(ctx.files[i])}\t${v ?? '未识别'}`).join('\n')
    return { text, summary: `成功识别 ${count}/${results.length} 张图片` }
  },
})

export const graphics: Plugin[] = [watermark, joinImages, makeGif, chromaKey, createQR, scanQR]
