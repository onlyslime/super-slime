import { checkbox, number, select } from '../../../src/shared/fields.js'
import type { MobileContext, MobileTool } from '../../plugin.js'
import { box, decode, fill, header, place, surface, type Size } from './canvas.js'
import { check, each, images, sizeText, tool, yieldTask } from './core.js'

const labels: Record<string, string> = {
  Make: '设备品牌', Model: '设备型号', Software: '软件', Artist: '作者', Copyright: '版权', ImageDescription: '描述',
  DateTimeOriginal: '拍摄时间', CreateDate: '创建时间', ModifyDate: '修改时间', LensModel: '镜头型号',
  FocalLength: '焦距', FNumber: '光圈', ExposureTime: '曝光时间（秒）', ISO: '感光度 ISO',
  ExposureBiasValue: '曝光补偿', Flash: '闪光灯', WhiteBalance: '白平衡', Orientation: '原始拍摄方向',
  latitude: '纬度', longitude: '经度', GPSAltitude: '海拔',
}

const exif = tool({
  ...images, id: 'image.exif', name: '图片信息与 EXIF', icon: 'Camera',
  description: '查看尺寸、体积、拍摄时间和设备信息', keywords: ['照片', '相机', 'EXIF', 'GPS', '元数据', 'metadata'],
  fields: [checkbox('gps', '显示可能包含隐私的 GPS 坐标')], output: 'table',
  hint: '默认隐藏 GPS。仅查看本地副本，照片中的设备和作者信息仍可能涉及隐私。',
  async run(ctx) {
    const exifr = await import('exifr')
    const groups = await each(ctx, async file => {
      const rows = await decode(ctx, file, async source => [
        [file.name, '格式', source.format.toUpperCase()],
        [file.name, '显示尺寸', `${source.width} × ${source.height} px`],
        [file.name, '文件大小', sizeText(file.size)],
      ])
      const tags = await exifr.parse(file, {
        gps: ctx.options.gps === true, reviveValues: false, makerNote: false, userComment: false, xmp: false,
      }).catch(() => undefined) as Record<string, unknown> | undefined
      for (const [key, label] of Object.entries(labels)) {
        if (/gps|latitude|longitude/i.test(key) && !ctx.options.gps) continue
        const value = tags?.[key]
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          rows.push([file.name, label, String(value).slice(0, 512)])
        }
      }
      if (rows.length === 3) rows.push([file.name, 'EXIF', '未读取到可显示的拍摄信息'])
      return rows
    })
    return { table: { columns: ['图片', '属性', '值'], rows: groups.flat() }, summary: `已查看 ${groups.length} 张图片` }
  },
})

interface Swatch { hex: string; rgb: string; pct: string }
const swatch = (r: number, g: number, b: number, fraction: number): Swatch => ({
  hex: '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase(),
  rgb: `${r}, ${g}, ${b}`, pct: (fraction * 100).toFixed(1) + '%',
})

// Count fixed sRGB bins on a bounded thumbnail, keeping the true mean RGB of each bin.
function palette(data: Uint8ClampedArray, max: number): Swatch[] {
  const buckets = new Map<number, { count: number; red: number; green: number; blue: number }>()
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i], green = data[i + 1], blue = data[i + 2]
    const bin = (red >> 4) * 256 + (green >> 4) * 16 + (blue >> 4)
    const item = buckets.get(bin) ?? { count: 0, red: 0, green: 0, blue: 0 }
    item.count++
    item.red += red
    item.green += green
    item.blue += blue
    buckets.set(bin, item)
  }
  return [...buckets.values()].sort((a, b) => b.count - a.count).slice(0, max).map(({ count, red, green, blue }) =>
    swatch(Math.round(red / count), Math.round(green / count), Math.round(blue / count), count * 4 / data.length))
}

const colors = tool({
  ...images, id: 'image.palette', name: '图片取色', icon: 'Palette',
  description: '提取主色板或读取指定像素的 HEX 和 RGB', keywords: ['色卡', '调色板', '颜色', '色值', 'palette', '取色器'],
  output: 'table',
  fields: [
    select('mode', '取色方式', [['palette', '提取主色板'], ['point', '指定像素坐标']]),
    { ...number('count', '最多提取颜色数', 6, 2, 16), showIf: { key: 'mode', value: 'palette' } },
    { ...number('x', '横坐标 X', 0, 0, 8191), showIf: { key: 'mode', value: 'point' } },
    { ...number('y', '纵坐标 Y', 0, 0, 8191), showIf: { key: 'mode', value: 'point' } },
  ],
  hint: '左上角坐标为 (0, 0)。色板按缩略图分组估算，透明区域按白色计算。坐标取色保留透明度。',
  async run(ctx) {
    let image: string | undefined
    const point = ctx.options.mode === 'point'
    const result = await each(ctx, (file, index) => decode(ctx, file, async source => {
      const size = point ? { width: 1, height: 1 } : box(source, 192, 192)
      const colors = await surface(size, async g => {
        if (point) {
          const x = Number(ctx.options.x), y = Number(ctx.options.y)
          if (x >= source.width || y >= source.height) throw new Error(`坐标超出画面 ${source.width} × ${source.height}`)
          g.imageSmoothingEnabled = false
          g.drawImage(source.element, x, y, 1, 1, 0, 0, 1, 1)
          const [r, green, b, a] = g.getImageData(0, 0, 1, 1).data
          return [swatch(r, green, b, a / 255)]
        }
        fill(g)
        place(g, source)
        return palette(g.getImageData(0, 0, size.width, size.height).data, Number(ctx.options.count))
      }, true)
      if (!index) {
        image = await surface({ width: 512, height: 70 }, async g => {
          colors.forEach((item, i) => {
            g.fillStyle = item.hex
            g.fillRect(Math.floor(i * 512 / colors.length), 0, Math.ceil(512 / colors.length), 70)
          })
          return g.canvas.toDataURL()
        })
      }
      return colors.map(item => [file.name, item.hex, item.rgb, item.pct])
    }))
    return {
      table: { columns: ['图片', 'HEX', 'RGB', point ? '不透明度' : '色彩占比'], rows: result.flat() }, image,
      summary: `处理 ${result.length} 张图片 · ${point ? '按坐标取色' : '预览首张色板'}`,
    }
  },
})

async function thumbnail(ctx: MobileContext, file: File, target?: Size) {
  return decode(ctx, file, async source => {
    const size = target ?? box(source, 900, 900)
    return surface(size, async g => {
      fill(g)
      place(g, source, 'contain')
      return g.getImageData(0, 0, size.width, size.height)
    }, true)
  })
}

const compare = tool({
  ...images, id: 'image.compare', name: '图片相似度对比', icon: 'Columns2',
  description: '比较缩略图像素相似度，标红差异区域', keywords: ['对比', '差异', '相似度', 'pixelmatch'],
  minFiles: 2, maxFiles: 2, output: 'image', fields: [number('threshold', '差异容差（%）', 10, 0, 100)],
  hint: '比较首帧缩略图。首图决定宽高比，第二张保留画面并留白，透明区域按白色计算。',
  async run(ctx) {
    const { default: pixelmatch } = await import('pixelmatch')
    const a = await thumbnail(ctx, ctx.files[0])
    ctx.progress(0.35, '读取第二张图片')
    const b = await thumbnail(ctx, ctx.files[1], a)
    const { width, height } = a
    await yieldTask(ctx)
    return surface(a, async g => {
      const diff = g.createImageData(width, height)
      const changed = pixelmatch(a.data, b.data, diff.data, width, height, {
        threshold: Number(ctx.options.threshold) / 100, includeAA: true, alpha: 0.3,
      })
      g.putImageData(diff, 0, 0)
      const score = (100 * (1 - changed / (width * height))).toFixed(2)
      return {
        image: g.canvas.toDataURL(), summary: `像素相似度 ${score}% · 红色为变化区域`,
        text: `比较尺寸 ${width} × ${height}\n差异像素 ${changed} / ${width * height}\n像素相似度 ${score}%`,
      }
    })
  },
})

async function sameBytes(ctx: MobileContext, a: File, b: File) {
  if (a.size !== b.size) return false
  const chunk = 128 * 1024
  for (let start = 0; start < a.size; start += chunk) {
    check(ctx)
    const [left, right] = await Promise.all([a, b].map(async file => new Uint8Array(await file.slice(start, start + chunk).arrayBuffer())))
    if (left.length !== right.length || left.some((v, i) => right[i] !== v)) return false
  }
  return true
}
const duplicates = tool({
  ...images, id: 'image.duplicates', name: '重复图片查找', icon: 'Copy',
  description: '按文件大小分组并逐段比对，找出内容完全相同的图片',
  keywords: ['重图', '图片去重', '重复图片', 'duplicate'], minFiles: 2, output: 'table',
  hint: '仅查找整个文件字节完全一致的图片。元数据不同的文件会分开，结果只列出文件名，不移动或删除原件。',
  async run(ctx) {
    const groups: File[][] = []
    await each(ctx, async file => {
      await header(file)
      for (const group of groups) {
        if (await sameBytes(ctx, group[0], file)) { group.push(file); return }
      }
      groups.push([file])
    })
    const matches = groups.filter(items => items.length > 1)
    const rows = matches.flatMap((items, index) => items.map(file => [index + 1, file.name, sizeText(file.size)]))
    return { table: { columns: ['分组', '图片名称', '文件大小'], rows }, summary: `找到 ${matches.length} 组重复图片，共 ${rows.length} 张` }
  },
})

export const inspectors: MobileTool[] = [exif, colors, compare, duplicates]
