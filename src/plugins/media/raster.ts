import { createWriteStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import type { Sharp } from 'sharp'
import type { Context, Field, Options, Plugin } from '../../shared/plugin.js'
import { color, each, ext, media, num, outputs, select, stem } from './shared.js'

export const raster = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'tif', 'tiff', 'gif']
export const stillHint = '按拍摄方向校正，动图和多页图像只取首帧。导出副本不保留 EXIF。'
let instance: typeof import('sharp').default | undefined
export async function sharpApi() {
  if (!instance) {
    instance = (await import('sharp')).default
    // The libvips operation cache can keep handles to completed files on Windows.
    if (process.platform === 'win32') instance.cache(false)
  }
  return instance
}
export const pixelLimit = 64_000_000
export const baseImage = { input: 'files', output: 'files', category: 'image', extensions: raster } as const
const formats = { webp: 'WebP', jpg: 'JPEG', png: 'PNG', avif: 'AVIF', tiff: 'TIFF' }
const keepFormat = select('format', '输出格式', { same: '跟随原图', ...formats }, 'same', 'GIF 首帧另存为 PNG')
const quality = (initial: number): Field => num('quality', '图像质量', initial, 1, 100, '数值越高，细节越丰富，文件通常越大。')
const sizeOptions = [
  num('width', '宽度（像素）', 1280, 0, 16384, '填 0 让宽度随高度变化'),
  num('height', '高度（像素）', 0, 0, 16384, '填 0 保持原始宽高比'),
]

export function limitPixels(width: number, height: number, limit = pixelLimit) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 65535 || height > 65535 || width * height > limit) {
    throw new Error(`图像尺寸超出限制，请缩小至 ${Math.round(limit / 10000)} 万像素内，单边不超过 65535 像素`)
  }
}

/** Correct orientation before all geometry. Do not use file URLs or external SVG resources. */
export async function openImage(file: string) {
  const sharp = await sharpApi()
  const image = sharp(file, { limitInputPixels: pixelLimit, failOn: 'error' })
  const meta = await image.metadata().catch(error => {
    const hint = /pixel limit|Image too large/i.test(String(error))
      ? '图片超过 6400 万像素，请先缩小尺寸'
      : '无法解码图片，请检查格式及文件完整性'
    throw new Error(hint, { cause: error })
  })
  if (!['jpeg', 'png', 'webp', 'heif', 'tiff', 'gif'].includes(meta.format)) {
    throw new Error('文件内容与支持的位图格式不符')
  }
  const swap = (meta.orientation ?? 1) >= 5
  const width = swap ? meta.height : meta.width
  const height = swap ? meta.width : meta.height
  limitPixels(width, height)
  return { image: image.autoOrient(), width, height, meta }
}

export async function writeImage(ctx: Context, image: Sharp, name: string): Promise<string> {
  ctx.signal.throwIfAborted()
  const target = ctx.output(name)
  await pipeline(image, createWriteStream(target, { flags: 'wx' }), { signal: ctx.signal })
  return target
}

function outputFormat(file: string, options: Options) {
  if (options.format && options.format !== 'same') return String(options.format)
  const source = ext(file)
  if (source === 'jpeg') return 'jpg'
  if (source === 'tif') return 'tiff'
  if (source === 'gif') return 'png'
  return source
}

export function encode(image: Sharp, type: string, quality: number, compact = false) {
  switch (type) {
    case 'jpg': return image.flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: compact })
    case 'webp': return image.webp({ quality, effort: compact ? 5 : 4 })
    case 'avif': return image.avif({ quality, effort: 4 })
    case 'png': return image.png(compact
      ? { compressionLevel: 9, palette: true, quality, effort: 7 }
      : { compressionLevel: 8 })
    case 'tiff': return image.tiff({ compression: 'lzw' })
    default: throw new Error('不支持此输出格式')
  }
}

export type Raster = Awaited<ReturnType<typeof openImage>>
export function transform(
  suffix: string, edit: (src: Raster, options: Options) => Sharp | Promise<Sharp>, compact = false,
) {
  return async (ctx: Context) => {
    const files = await each(ctx, async (file, tick) => {
      const src = await openImage(file)
      tick(0.12, `${src.width} × ${src.height}`)
      const image = await edit(src, ctx.options)
      const format = outputFormat(file, ctx.options)
      const name = `${stem(file)}_${suffix}.${format}`
      return writeImage(ctx, encode(image, format, Number(ctx.options.quality ?? 92), compact), name)
    })
    return outputs(files, compact ? ctx.files : undefined)
  }
}

export const transforms: Plugin[] = [
  media({
    ...baseImage, id: 'image.convert', name: '图片格式转换', icon: 'Image',
    description: '批量转换 JPG、PNG、WebP、AVIF 和 TIFF', keywords: ['转格式', 'JPEG', '图片互转', 'convert'],
    produces: Object.keys(formats),
    fields: [
      select('format', '输出格式', formats, 'webp', 'JPEG 透明区域将填充白色'),
      { ...quality(90), showIf: { key: 'format', value: ['webp', 'jpg', 'avif'] } },
    ],
    hint: stillHint,
    run: transform('转换', ({ image }) => image),
  }),
  media({
    ...baseImage, id: 'image.resize', name: '图片缩放', icon: 'Scaling',
    description: '修改分辨率，按比例缩放或填充指定尺寸', keywords: ['改尺寸', 'resize', '大小', '分辨率', '缩略图'],
    produces: Object.keys(formats),
    fields: [
      ...sizeOptions,
      select('fit', '缩放方式', {
        inside: '等比缩放至边界内', cover: '居中裁剪铺满', contain: '保留全图并留白', fill: '拉伸铺满',
      }, 'inside', '仅同时指定宽高时生效'),
      { type: 'checkbox', key: 'noEnlarge', label: '等比缩放时不放大较小的图片', default: true, showIf: { key: 'fit', value: 'inside' } },
      keepFormat,
    ],
    hint: stillHint,
    run: transform('缩放', ({ image, width, height }, opts) => {
      const w = Number(opts.width) || undefined
      const h = Number(opts.height) || undefined
      if (!w && !h) throw new Error('宽度和高度不能同时为 0')
      limitPixels(w ?? Math.max(1, Math.round(width * h! / height)), h ?? Math.max(1, Math.round(height * w! / width)))
      const fit = w && h ? opts.fit as 'inside' | 'cover' | 'contain' | 'fill' : 'inside'
      return image.resize({
        width: w, height: h, fit,
        withoutEnlargement: fit === 'inside' && opts.noEnlarge === true,
        background: '#ffffff',
      })
    }),
  }),
  media({
    ...baseImage, id: 'image.compress', name: '图片压缩', icon: 'Minimize2',
    description: '批量减小图片体积并比较导出前后的大小', keywords: ['瘦身', '压缩率', 'compress', '优化'],
    produces: ['webp', 'jpg', 'png', 'avif'],
    fields: [
      select('format', '输出格式', { webp: 'WebP', jpg: 'JPEG', png: 'PNG 索引色', avif: 'AVIF' }, 'webp'),
      quality(78),
      num('maxSide', '最长边（像素）', 0, 0, 8192, '填 0 保持原尺寸，不会放大较小的图片'),
    ],
    hint: '有损压缩，PNG 会转为索引色，JPEG 透明处补白。原图已高度压缩时副本可能更大。只处理首帧。',
    run: transform('压缩', ({ image }, opts) => {
      const side = Number(opts.maxSide)
      return side ? image.resize({width:side,height:side,fit:'inside',withoutEnlargement:true}) : image
    }, true),
  }),
  media({
    ...baseImage, id: 'image.crop', name: '图片裁剪', icon: 'Crop',
    description: '按中心或指定坐标批量截取矩形区域', keywords: ['crop', '裁切', '方图'],
    produces: Object.keys(formats),
    fields: [
      select('anchor', '裁剪起点', { center: '以中心为基准', offset: '相对左上角定位' }, 'center'),
      { ...num('left', '左侧偏移（像素）', 0, 0, 65534), showIf: { key: 'anchor', value: 'offset' } },
      { ...num('top', '顶部偏移（像素）', 0, 0, 65534), showIf: { key: 'anchor', value: 'offset' } },
      num('width', '宽度（像素）', 0, 0, 65535, '填 0 采用可用短边长度'),
      num('height', '高度（像素）', 0, 0, 65535, '宽高均为 0 时裁为最大正方形'),
      keepFormat,
    ],
    hint: stillHint,
    run: transform('裁剪', ({ image, width, height }, opts) => {
      const centered = opts.anchor === 'center'
      const x = Number(opts.left ?? 0), y = Number(opts.top ?? 0)
      const shorter = Math.min(width - x, height - y)
      const w = Number(opts.width) || shorter, h = Number(opts.height) || shorter
      if (shorter < 1 || x + w > width || y + h > height) {
        throw new Error(`裁剪区域超出原图 ${width} × ${height} 像素`)
      }
      return image.extract({
        width: w, height: h,
        left: centered ? Math.floor((width - w) / 2) : x,
        top: centered ? Math.floor((height - h) / 2) : y,
      })
    }),
  }),
  media({
    ...baseImage, id: 'image.rotate', name: '图片旋转与翻转', icon: 'RotateCw',
    description: '批量顺时针旋转、水平镜像或上下翻转', keywords: ['镜像', '翻转', 'rotate', 'flip'],
    produces: Object.keys(formats),
    fields: [
      select('turn', '方向', { 90: '顺时针 90°', 180: '旋转 180°', 270: '逆时针 90°', flop: '左右镜像', flip: '上下翻转' }, '90'),
      keepFormat,
    ],
    hint: stillHint,
    run: transform('旋转', ({ image }, opts) => opts.turn === 'flop' ? image.flop()
      : opts.turn === 'flip' ? image.flip() : image.rotate(Number(opts.turn))),
  }),
  media({
    ...baseImage, id: 'image.clean', name: '清除图片元数据', icon: 'Eraser',
    description: '移除 EXIF、定位、XMP 等信息并另存副本', keywords: ['清理', '隐私', 'GPS', 'metadata', 'EXIF'],
    produces: Object.keys(formats),
    fields: [keepFormat],
    hint: '像素会重新编码，PNG、TIFF 可减少有损重编码。只处理首帧，不会清除已画在图片上的内容。',
    run: transform('已清理', ({ image }) => image),
  }),
  media({
    ...baseImage, id: 'image.svg', name: 'SVG 转图片', icon: 'PenTool', extensions: ['svg'],
    description: '将本地矢量图标批量渲染为 PNG、WebP 或 JPEG', keywords: ['SVG', '栅格化', '矢量图', '图标'],
    produces: ['png', 'webp', 'jpg'],
    fields: [
      select('format', '输出格式', { png: 'PNG', webp: 'WebP', jpg: 'JPEG' }, 'png'),
      num('width', '目标宽度（像素）', 1024, 0, 8192, '填 0 使用 SVG 原始尺寸'),
      { ...color('background', '背景颜色', '#ffffff'), showIf: { key: 'format', value: 'jpg' } },
    ],
    hint: '支持自包含的 UTF-8 SVG，最大 10 MB。外部链接、脚本和自定义实体会被拒绝。',
    async run(ctx) {
      const sharp = await sharpApi()
      const files = await each(ctx, async file => {
        if ((await stat(file)).size > 10 * 1024 * 1024) throw new Error('SVG 文件超过 10 MB')
        const data = await readFile(file)
        const xml = new TextDecoder('utf-8', { fatal: true }).decode(data)
        if (/<!(?:doctype|entity)|<script\b|@import\b|(?:href\s*=|url\()(?!\s*['"]?\s*(?:#|data:image\/(?:png|jpe?g|webp);base64,))/i.test(xml)) {
          throw new Error('请移除 SVG 中的脚本、DOCTYPE 或外部引用')
        }
        const meta = await sharp(data, { limitInputPixels: pixelLimit }).metadata()
        if (meta.format !== 'svg') throw new Error('请输入有效 SVG 矢量图')
        const width = Number(ctx.options.width) || meta.width
        const height = Math.max(1, Math.round(width * meta.height / meta.width))
        limitPixels(width, height)
        const density = Math.min(100000, Math.max(1, Math.round(72 * width / meta.width)))
        const image = sharp(data, { limitInputPixels: pixelLimit, density }).resize(width, height, { fit: 'fill' })
        const format = String(ctx.options.format)
        if (format === 'jpg') image.flatten({ background: String(ctx.options.background) })
        return writeImage(ctx, format === 'jpg' ? image.jpeg({ quality: 94 }) : encode(image, format, 94), `${stem(file)}_渲染.${format}`)
      })
      return outputs(files)
    },
  }),
]
