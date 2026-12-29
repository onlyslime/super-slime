import { basename } from 'node:path'
import { stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import type { Plugin } from '../../shared/plugin.js'
import { baseImage, openImage, sharpApi } from './raster.js'
import { each, media, mib, num } from './shared.js'

const tags: Record<string, string> = {
  Make: '设备品牌', Model: '设备型号', Software: '创作软件', Artist: '作者', Copyright: '版权',
  Description: '描述', ImageDescription: '图像描述', DateTimeOriginal: '拍摄时间', CreateDate: '创建时间',
  ModifyDate: '修改时间', LensModel: '镜头型号', FocalLength: '焦距', FNumber: '光圈', ISO: '感光度 ISO',
  ExposureTime: '曝光时间（秒）', ExposureBiasValue: '曝光补偿', Flash: '闪光灯', Orientation: '拍摄方向',
  WhiteBalance: '白平衡', latitude: '纬度', longitude: '经度', GPSAltitude: '海拔',
}

const metadata = media({
  ...baseImage, id: 'image.exif', name: '图片信息与 EXIF', icon: 'Camera',
  description: '查看尺寸、拍摄时间、镜头、光圈等元数据', keywords: ['EXIF', 'GPS', '相机', '拍摄参数', 'metadata'],
  output: 'table', maxFiles: 100,
  fields: [{ key: 'gps', label: '显示可能包含隐私的 GPS 坐标', type: 'checkbox', default: false }],
  hint: '默认隐藏 GPS 字段。设备可能自动写入姓名、序列号等信息，分享时请留意。',
  async run(ctx) {
    const { default: exifr } = await import('exifr')
    const entries = await each(ctx, async file => {
      const { meta, width, height } = await openImage(file)
      const name = basename(file)
      const rows: string[][] = [
        [name, '格式', meta.format.toUpperCase()],
        [name, '显示尺寸', `${width} × ${height} px`],
        [name, '文件大小', mib((await stat(file)).size)],
        [name, '颜色空间', meta.space],
        [name, '透明通道', meta.hasAlpha ? '有' : '无'],
        [name, '帧数或页数', String(meta.pages ?? 1)],
        [name, 'EXIF 数据', meta.exif?.length ? '有' : '无'],
      ]
      if (meta.exif?.length) {
        const props = await exifr.parse(file, { gps: ctx.options.gps === true, reviveValues: false })
          .catch(() => { rows.push([name, '解析提示', 'EXIF 数据不完整或格式不支持']) })
        for (const [tag, val] of Object.entries(props ?? {})) {
          if (!ctx.options.gps && /gps|latitude|longitude/i.test(tag)) continue
          if (!['number', 'string', 'boolean'].includes(typeof val)) continue
          rows.push([name, Object.hasOwn(tags, tag) ? tags[tag] : tag, String(val).slice(0, 1024)])
          if (rows.length >= 128) break
        }
      }
      return rows
    })
    return { table: { columns: ['文件', '属性', '值'], rows: entries.flat() }, summary: `已读取 ${entries.length} 张图片` }
  },
})

const palette = media({
  ...baseImage, id: 'image.palette', name: '图片取色', icon: 'Palette',
  description: '提取主要色板、HEX 色值、RGB 与颜色占比', keywords: ['提取颜色', '色卡', '配色', '主色', 'palette'],
  output: 'table', maxFiles: 200, fields: [num('count', '最多提取颜色数', 6, 2, 16)],
  hint: '缩略图经调色板量化统计，百分比为近似值。透明区域按白色计算，动图只取首帧。',
  async run(ctx) {
    const sharp = await sharpApi()
    let image: string | undefined
    const rows = await each(ctx, async (file, _, index) => {
      const { image: source } = await openImage(file)
      const quantized = await source.resize({ width: 256, height: 256, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' }).toColourspace('srgb')
        .png({ palette: true, colours: Number(ctx.options.count), dither: 0, effort: 5 }).toBuffer()
      const pixels = await sharp(quantized).removeAlpha().toColourspace('srgb').raw().toBuffer()
      const histogram = new Map<number, number>()
      for (let i = 0; i < pixels.length; i += 3) {
        const rgb = pixels.readUIntBE(i, 3)
        histogram.set(rgb, (histogram.get(rgb) ?? 0) + 1)
      }
      const swatches = [...histogram.entries()].sort((a, b) => b[1] - a[1]).slice(0, Number(ctx.options.count))
        .map(([rgb, count]) => ({
          hex: `#${rgb.toString(16).padStart(6, '0').toUpperCase()}`,
          rgb: `${rgb >> 16}, ${rgb >> 8 & 255}, ${rgb & 255}`,
          coverage: `${(300 * count / pixels.length).toFixed(1)}%`,
        }))
      if (index === 0) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="80">${swatches.map(({ hex }, i) =>
          `<rect width="${Math.ceil(768 / swatches.length)}" height="80" x="${Math.floor(i * 768 / swatches.length)}" fill="${hex}"/>`).join('')}</svg>`
        const png = await sharp(Buffer.from(svg)).png().toBuffer()
        image = `data:image/png;base64,${png.toString('base64')}`
      }
      return swatches.map(s => [basename(file), s.hex, s.rgb, s.coverage])
    })
    return {
      table: { columns: ['文件', 'HEX', 'RGB', '占比'], rows: rows.flat() }, image,
      summary: rows.length === 1 ? `提取到 ${rows[0].length} 种主色` : `已处理 ${rows.length} 张图片 · 预览显示首张色板`,
    }
  },
})

const compare = media({
  ...baseImage, id: 'image.compare', name: '图片相似度对比', icon: 'Columns2',
  description: '对比两张图片的像素差异，标红有变化的区域', keywords: ['对比', '相似度', 'diff', 'pixelmatch'],
  output: 'image', minFiles: 2, maxFiles: 2, fields: [num('threshold', '差异容差（%）', 10, 0, 100)],
  hint: '比较缩略图上的匹配像素占比。以首图比例为准，另一张等比留白。透明区域按白色计算，动图只比较首帧。',
  async run(ctx) {
    const pixelmatch = (await import('pixelmatch')).default
    const sharp = await sharpApi()
    const first = await openImage(ctx.files[0]), second = await openImage(ctx.files[1])
    const ratio = Math.min(1, 1024 / Math.max(first.width, first.height))
    const width = Math.max(1, Math.round(first.width * ratio)), height = Math.max(1, Math.round(first.height * ratio))
    const [a, b] = await each(ctx, async (_, __, i) => (i ? second : first).image
      .resize({ width, height, fit: 'contain', background: '#ffffff' })
      .flatten({ background: '#ffffff' }).toColourspace('srgb').ensureAlpha().raw().toBuffer())
    const diff = Buffer.alloc(width * height * 4)
    const changed = pixelmatch(a, b, diff, width, height, { threshold: Number(ctx.options.threshold) / 100, includeAA: true, alpha: 0.3 })
    const png = await sharp(diff, { raw: { width, height, channels: 4 } }).png().toBuffer()
    const similarity = `${(100 * (1 - changed / (width * height))).toFixed(2)}%`
    return {
      image: `data:image/png;base64,${png.toString('base64')}`,
      summary: `像素相似度 ${similarity} · 差异 ${changed} / ${width * height} 像素`,
      text: `像素相似度 ${similarity}\n比较尺寸 ${width} × ${height}\n差异像素 ${changed}\n红色为变化区域`,
    }
  },
})

const duplicates = media({
  ...baseImage, id: 'image.duplicates', name: '重复图片查找', icon: 'Copy',
  description: '忽略元数据，按校正方向后的完整像素查找重复图', keywords: ['去重', '查重', '相同图片', 'duplicate'],
  output: 'table', minFiles: 2,
  hint: '仅列出有相同尺寸和 RGB、透明通道的静态图像。跳过动图和多页文件，不移动或删除原图。',
  async run(ctx) {
    const groups = new Map<string, string[]>()
    let skipped = 0
    await each(ctx, async file => {
      const { image, width, height, meta } = await openImage(file)
      if ((meta.pages ?? 1) > 1) { skipped++; return }
      const hash = createHash('sha256').update(`${width}x${height}:`)
      await pipeline(image.toColourspace('srgb').ensureAlpha().raw(), hash, { signal: ctx.signal })
      const key = hash.digest('hex')
      const entries = groups.get(key) ?? []
      entries.push(file)
      groups.set(key, entries)
    })
    const hits = [...groups.values()].filter(group => group.length > 1)
    const rows = hits.flatMap((group, index) => group.map(file => [index + 1, basename(file), file]))
    return {
      summary: `找到 ${hits.length} 组重复图，共 ${rows.length} 张${skipped ? ` · 已跳过 ${skipped} 张多帧图片` : ''}`,
      table: { columns: ['分组', '文件名', '完整路径'], rows },
    }
  },
})

export const inspectImages: Plugin[] = [metadata, palette, compare, duplicates]
