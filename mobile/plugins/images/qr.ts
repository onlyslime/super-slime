import { checkbox, number, select } from '../../../src/shared/fields.js'
import type { MobileTool } from '../../plugin.js'
import { check, color, each, images, Outputs, rgb, tool, yieldTask } from './core.js'
import { box, decode, encode, fill, place, preview, surface } from './canvas.js'

const create = tool({
  id: 'image.qrcode', name: '二维码生成', icon: 'QrCode',
  description: '文字、网址和多行内容生成 PNG 或 SVG 二维码',
  input: 'text', output: 'files', produces: ['png', 'svg'], keywords: ['QR', '二维码', '生成器', '网址'],
  sample: 'super-slime · 离线工具箱', placeholder: '输入要保存到二维码中的文字或网址',
  fields: [
    select('format', '输出格式', [['png', 'PNG 位图'], ['svg', 'SVG 矢量图']]),
    number('width', '边长（像素）', 512, 128, 1536),
    select('level', '容错级别', [['L', '低 · 约 7%'], ['M', '中 · 约 15%'], ['Q', '较高 · 约 25%'], ['H', '高 · 约 30%']], 'M'),
    color('dark', '码点颜色', '#101828'), checkbox('lines', '每行生成一张，忽略空行'),
  ],
  hint: '内容在本机编码。建议选择深色码点，最多 32 张。请用识别工具核对输出内容再分享。',
  async run(ctx) {
    if (!ctx.text.trim()) throw new Error('请输入二维码内容')
    if (ctx.text.length > 65536) throw new Error('内容过长，请分批编码')
    const messages = ctx.options.lines ? ctx.text.split(/\r\n|\n|\r/).filter(line => line.trim()) : [ctx.text]
    if (messages.length > 32) throw new Error('每次最多生成 32 张二维码')
    const { default: qr } = await import('qrcode')
    const dark = String(ctx.options.dark)
    const [r, g, b] = rgb(dark)
    if (r * 0.299 + g * 0.587 + b * 0.114 > 170) throw new Error('码点颜色太浅，请改为较深的颜色')
    const width = Number(ctx.options.width)
    const options = {
      width, margin: 4, errorCorrectionLevel: ctx.options.level as 'L' | 'M' | 'Q' | 'H',
      color: { light: '#ffffff', dark },
    }
    const out = new Outputs()
    for (const [index, message] of messages.entries()) {
      ctx.progress(index / messages.length, `生成二维码 ${index + 1}/${messages.length}`)
      await yieldTask(ctx)
      const name = '二维码_' + String(index + 1).padStart(3, '0')
      let size: number
      try {
        if (new TextEncoder().encode(message).length > 7100) throw new Error()
        size = qr.create(message, options).modules.size
      } catch { throw new Error(`第 ${index + 1} 项内容过长，请拆分或降低容错级别`) }
      if (2 * (size + 8) > width) throw new Error('二维码边长太小，请增大尺寸或缩短内容')
      const svg = ctx.options.format === 'svg'
      if (svg) {
        const data = await qr.toString(message, { ...options, type: 'svg' })
        out.add(name + '.svg', new Blob([data], { type: 'image/svg+xml' }))
      }
      if (!svg || !out.image) {
        await surface({ width, height: width }, async g => {
          await qr.toCanvas(g.canvas, message, options)
          check(ctx)
          if (svg) out.image = await preview(g.canvas)
          else await encode(ctx, out, g.canvas, name, 'png')
        })
      }
    }
    return out.done()
  },
})

const scan = tool({
  ...images, id: 'image.scan', name: '二维码识别', icon: 'ScanLine', output: 'text',
  description: '从相册或本地截图中批量读取二维码', keywords: ['QR', '扫码', '二维码识别', '解码'],
  hint: '每张图片提取一个二维码。只显示内容，不会自动打开网址。建议保留完整白边，动图仅识别首帧。',
  async run(ctx) {
    const { default: jsQR } = await import('jsqr')
    const messages = await each(ctx, file => decode(ctx, file, async source => {
      for (const side of [1024, 1664]) {
        await yieldTask(ctx)
        const size = box(source, side, side)
        const result = await surface(size, async g => {
          fill(g)
          place(g, source)
          const data = g.getImageData(0, 0, size.width, size.height)
          const code = jsQR(data.data, size.width, size.height)
          return code ? code.data || new TextDecoder().decode(Uint8Array.from(code.binaryData)) : null
        }, true)
        if (result !== null) return result
        if (Math.max(source.width, source.height) <= side) break
      }
      return null
    }))
    const count = messages.filter(msg => msg !== null).length
    if (!count) throw new Error('未发现清晰完整的二维码，请裁剪照片后重试')
    const text = messages.length === 1 ? messages[0]! : messages.map((v, i) => `${ctx.files[i].name}\t${v ?? '未识别'}`).join('\n')
    return { text, summary: `成功识别 ${count}/${messages.length} 张图片` }
  },
})

export const codes: MobileTool[] = [create, scan]
