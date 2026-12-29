import { colorKey } from '../../../src/shared/chroma.js'
import { checkbox, number, select, textField } from '../../../src/shared/fields.js'
import type { Options } from '../../../src/shared/plugin.js'
import type { MobileContext, MobileTool } from '../../plugin.js'
import { box, decode, dimensions, encode, fill, outputType, place, surface, type Size, type Source } from './canvas.js'
import { color, each, format, formats, images, Outputs, quality, stem, still, tool, yieldTask, type Tick } from './core.js'

interface RenderPlan extends Size {
  draw?: (g: CanvasRenderingContext2D, ctx: MobileContext, tick: Tick) => void | Promise<void>
  read?: boolean
}

function transform(
  suffix: string, plan: (source: Source, options: Options) => RenderPlan = source => source, compress = false,
) {
  return async (ctx: MobileContext) => {
    const result = new Outputs()
    await each(ctx, (file, _, tick) => decode(ctx, file, async source => {
      tick(0.15, `${source.width} × ${source.height}`)
      const selected = outputType(ctx, source)
      const task = plan(source, ctx.options)
      await surface(task, async g => {
        if (selected === 'jpg') fill(g)
        if (task.draw) await task.draw(g, ctx, tick)
        else place(g, source)
        tick(0.82, '保存副本')
        await encode(ctx, result, g.canvas, stem(file) + '_' + suffix, selected, Number(ctx.options.quality ?? 92))
      }, task.read)
    }))
    return result.done(compress ? ctx.files.reduce((n, f) => n + f.size, 0) : undefined)
  }
}
const types = ['jpg', 'png', 'webp']
const convert = tool({
  ...images, id: 'image.convert', name: '图片格式转换', icon: 'Image',
  description: '将手机图片批量转成 JPEG、PNG 或 WebP', keywords: ['图片互转', '格式转换', 'jpg', 'png', 'webp'],
  fields: [format('png'), quality], produces: types, hint: 'JPEG 透明处填白色。' + still,
  run: transform('转换'),
})
const compress = tool({
  ...images, id: 'image.compress', name: '图片压缩', icon: 'Minimize2',
  description: '调整质量和最长边，比较压缩前后的大小', keywords: ['压缩率', '减小', '瘦身', 'compress'],
  fields: [
    select('format', '输出格式', formats.filter(([type]) => type !== 'png')),
    number('quality', '图像质量', 80, 1, 100),
    { ...number('maxSide', '最长边（像素）', 1920, 0, 8192), hint: '填 0 保持原尺寸，不会放大图片' },
  ],
  produces: ['jpg', 'webp'], hint: '有损压缩，原图已经压缩时副本可能更大。JPEG 透明处补白。' + still,
  run: transform('压缩', (source, options) => {
    const side = Number(options.maxSide)
    return side ? box(source, side, side) : source
  }, true),
})
const resize = tool({
  ...images, id: 'image.resize', name: '图片缩放', icon: 'Scaling',
  description: '等比调整分辨率、裁满画面或补白边', keywords: ['尺寸', '分辨率', '大小', '缩略图', 'resize'],
  fields: [
    number('width', '宽度（像素）', 1280, 0, 8192), number('height', '高度（像素）', 0, 0, 8192),
    select('fit', '缩放方式', [['inside', '等比缩放至边界内'], ['cover', '居中裁剪铺满'], ['contain', '保留全图并留白'], ['fill', '拉伸铺满']]),
    { ...checkbox('noEnlarge', '等比缩放时不放大小图', true), showIf: { key: 'fit', value: 'inside' } }, format(),
  ],
  produces: types, hint: '一边填 0 按比例计算该边，填入宽高后可选择缩放方式。' + still,
  run: transform('缩放', (source, options) => {
    const w = Number(options.width), h = Number(options.height)
    if (!w && !h) throw new Error('宽高至少填写一项')
    const mode = w && h ? options.fit : 'inside'
    if (mode === 'inside') return box(source, w || Infinity, h || Infinity, !options.noEnlarge)
    return {
      width: w, height: h,
      draw(g) {
        if (mode === 'contain') fill(g)
        place(g, source, mode === 'contain' || mode === 'cover' ? mode : 'fill')
      },
    }
  }),
})
const crop = tool({
  ...images, id: 'image.crop', name: '图片裁剪', icon: 'Crop',
  description: '截取居中方图或按指定坐标裁剪', keywords: ['截图', '方形', '裁切', 'crop'],
  fields: [
    select('anchor', '裁剪起点', [['center', '居中裁剪'], ['offset', '相对左上角定位']]),
    { ...number('left', '左侧偏移（像素）', 0, 0, 8191), showIf: { key: 'anchor', value: 'offset' } },
    { ...number('top', '顶部偏移（像素）', 0, 0, 8191), showIf: { key: 'anchor', value: 'offset' } },
    number('width', '宽度（像素）', 0, 0, 8192), number('height', '高度（像素）', 0, 0, 8192), format(),
  ],
  produces: types, hint: '填 0 使用剩余区域的短边长度。宽高都填 0 时裁成最大方图。' + still,
  run: transform('裁剪', (source, options) => {
    const x = Number(options.left ?? 0), y = Number(options.top ?? 0)
    const side = Math.min(source.width - x, source.height - y)
    const width = Number(options.width) || side, height = Number(options.height) || side
    const left = options.anchor === 'center' ? Math.floor((source.width - width) / 2) : x
    const top = options.anchor === 'center' ? Math.floor((source.height - height) / 2) : y
    if (side < 1 || left < 0 || top < 0 || left + width > source.width || top + height > source.height) {
      throw new Error(`裁剪区域超出图片范围 ${source.width} × ${source.height}`)
    }
    return { width, height, draw(g) { g.drawImage(source.element, left, top, width, height, 0, 0, width, height) } }
  }),
})
const rotate = tool({
  ...images, id: 'image.rotate', name: '图片旋转与翻转', icon: 'RotateCw',
  description: '批量旋转、左右镜像或上下翻转', keywords: ['旋转', '翻转', '镜像', 'rotate', 'flip'],
  fields: [
    select('turn', '方向', [['90', '顺时针 90°'], ['180', '旋转 180°'], ['270', '逆时针 90°'], ['flop', '左右镜像'], ['flip', '上下翻转']]),
    format(),
  ],
  produces: types, hint: still,
  run: transform('旋转', (source, options) => {
    const turn = options.turn
    const swap = turn === '90' || turn === '270'
    const width = swap ? source.height : source.width, height = swap ? source.width : source.height
    return {
      width, height,
      draw(g) {
        g.translate(width / 2, height / 2)
        if (turn === 'flop' || turn === 'flip') g.scale(turn === 'flop' ? -1 : 1, turn === 'flip' ? -1 : 1)
        else g.rotate(Number(turn) * Math.PI / 180)
        g.drawImage(source.element, -source.width / 2, -source.height / 2)
      },
    }
  }),
})
const clean = tool({
  ...images, id: 'image.clean', name: '清除图片元数据', icon: 'Eraser',
  description: '重绘副本，移除原图中的 EXIF 和定位信息', keywords: ['清理', '隐私', 'GPS', 'EXIF', 'metadata'],
  fields: [format()], produces: types, hint: '会重新编码，不清除已经绘制到画面上的信息。' + still,
  run: transform('已清理'),
})
const watermark = tool({
  ...images, id: 'image.watermark', name: '图片水印', icon: 'Stamp',
  description: '添加中文文字水印，调整位置、字号与透明度', keywords: ['署名', '版权', '水印', 'watermark'],
  fields: [
    textField('text', '水印内容', 'super-slime'),
    select('position', '位置', [['se', '右下角'], ['sw', '左下角'], ['ne', '右上角'], ['nw', '左上角'], ['center', '居中']]),
    number('size', '字号（像素）', 36, 6, 512), number('opacity', '不透明度（%）', 78, 1, 100),
    color('color', '文字颜色', '#ffffff'), number('margin', '边距（像素）', 24, 0, 800),
    checkbox('shadow', '添加阴影增强可读性', true),
  ],
  produces: types, hint: '使用设备本地字体，长文字会自动缩小。' + still,
  run: transform('水印', (source, options) => {
    const text = String(options.text).trim()
    if (!text || text.length > 128 || /[\x00-\x1f]/.test(text)) throw new Error('请输入 1 到 128 个字符的单行文字')
    if (Math.min(source.width, source.height) < 10) throw new Error('图片太小，无法添加水印')
    return {
      width: source.width, height: source.height,
      draw(g) {
        place(g, source)
        const margin = Math.min(Math.floor(Math.min(source.width, source.height) / 5), Number(options.margin))
        const width = source.width - 2 * margin, height = source.height - 2 * margin
        const font = (size: number) => `${size}px system-ui, sans-serif`
        const requested = Number(options.size)
        g.font = font(requested)
        const measured = g.measureText(text)
        const size = requested * Math.min(1, width / Math.max(1, measured.width), height / (requested * 1.2))
        if (size < 4) throw new Error('水印过长，请缩短文字或选择更大的图片')
        g.font = font(size)
        g.fillStyle = String(options.color)
        g.globalAlpha = Number(options.opacity) / 100
        const pos = String(options.position)
        const x = pos === 'center' ? source.width / 2 : pos.endsWith('e') ? source.width - margin : margin
        const y = pos === 'center' ? source.height / 2 : pos.startsWith('s') ? source.height - margin - size * 0.6 : margin + size * 0.6
        g.textAlign = pos === 'center' ? 'center' : pos.endsWith('e') ? 'right' : 'left'
        g.textBaseline = 'middle'
        if (options.shadow) {
          g.shadowColor = 'rgba(0,0,0,.6)'
          g.shadowBlur = Math.min(24, size / 7)
          g.shadowOffsetY = size / 20
        }
        g.fillText(text, x, y, width)
      },
    }
  }),
})

const removeBackground = tool({
  ...images, id: 'image.remove-bg', name: '纯色背景移除', icon: 'Scan',
  description: '按颜色抠出白底或绿幕，导出透明 PNG', keywords: ['抠图', '透明背景', '去底', 'chroma key'],
  fields: [color('key', '背景颜色', '#ffffff'), number('tolerance', '颜色容差（%）', 5, 1, 100), number('blend', '边缘柔化（%）', 3, 0, 100)],
  produces: ['png'], hint: '仅适合单色背景。主体中颜色接近背景的区域也会透明。' + still,
  async run(ctx) {
    const key = colorKey(String(ctx.options.key), Number(ctx.options.tolerance), Number(ctx.options.blend))
    return transform('透明', source => ({
      width: source.width, height: source.height, read: true,
      async draw(g, context, tick) {
        place(g, source)
        const strip = Math.max(1, Math.floor(262144 / source.width))
        for (let top = 0; top < source.height; top += strip) {
          tick(0.2 + 0.6 * top / source.height, '处理透明背景')
          await yieldTask(context)
          const area = g.getImageData(0, top, source.width, Math.min(strip, source.height - top))
          key(area.data)
          g.putImageData(area, 0, top)
        }
      },
    }))({ ...ctx, options: { ...ctx.options, format: 'png' } })
  },
})

const joinImages = tool({
  ...images, id: 'image.join', name: '图片拼接', icon: 'GalleryVerticalEnd',
  description: '按顺序将图片拼成竖向长图或横向拼图', keywords: ['拼图', '拼接', '长图', '合并', 'join'],
  minFiles: 2, maxFiles: 8, produces: ['png'],
  fields: [
    select('direction', '拼接方向', [['vertical', '从上到下'], ['horizontal', '从左到右']]),
    { ...number('side', '统一宽度或高度（像素）', 0, 0, 4096), hint: '竖向指定宽度，横向指定高度。填 0 自动适应屏幕和画布限制' },
    number('gap', '图片间距（像素）', 0, 0, 256), color('background', '背景色', '#ffffff'),
  ],
  hint: '每次最多 8 张。按顺序逐张解码，透明区域使用背景色。' + still,
  async run(ctx) {
    const vertical = ctx.options.direction === 'vertical', gap = Number(ctx.options.gap)
    const sizes: Size[] = []
    for (const [i, file] of ctx.files.entries()) {
      ctx.progress(0.25 * i / ctx.files.length, `读取尺寸 ${i + 1}/${ctx.files.length}`)
      await yieldTask(ctx)
      sizes.push(await decode(ctx, file, async ({ width, height }) => ({ width, height })))
    }
    const ratios = sizes.map(({ width: w, height: h }) => vertical ? h / w : w / h)
    const gapTotal = gap * (sizes.length - 1)
    const maxSide = Math.floor((8192 - gapTotal - sizes.length) / ratios.reduce((a, b) => a + b, 0))
    const side = Number(ctx.options.side) || Math.max(1, Math.min(maxSide, 1024, ...sizes.map(s => vertical ? s.width : s.height)))
    const spans = ratios.map(ratio => Math.max(1, Math.round(ratio * side)))
    const length = spans.reduce((sum, item) => sum + item, gapTotal)
    const size = dimensions(vertical ? side : length, vertical ? length : side)
    return surface(size, async g => {
      fill(g, String(ctx.options.background))
      let offset = 0
      for (const [i, file] of ctx.files.entries()) {
        ctx.progress(0.25 + 0.65 * i / ctx.files.length, `拼接 ${i + 1}/${ctx.files.length}`)
        await yieldTask(ctx)
        await decode(ctx, file, async source => {
          if (vertical) g.drawImage(source.element, 0, offset, side, spans[i])
          else g.drawImage(source.element, offset, 0, spans[i], side)
        })
        offset += spans[i] + gap
      }
      const result = new Outputs()
      await encode(ctx, result, g.canvas, stem(ctx.files[0]) + '_拼接', 'png')
      return result.done()
    })
  },
})

export const editors: MobileTool[] = [convert, compress, resize, crop, rotate, joinImages, watermark, removeBackground, clean]
