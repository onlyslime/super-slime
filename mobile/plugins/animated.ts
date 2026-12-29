import { number } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'
import { color, format, images, quality, tool } from './images/core.js'

const gifLimits = '单帧最多 52 万像素，高度最多 1080，整批最多 1200 万像素、16 MB。'
const raster = tool({
  id: 'image.svg', name: 'SVG 转图片', icon: 'PenTool', input: 'files', extensions: ['svg'], maxFiles: 6,
  description: '将本地静态矢量图标渲染为 PNG、WebP 或 JPEG',
  keywords: ['SVG', '栅格化', '矢量图', '图标'], output: 'files', produces: ['png', 'webp', 'jpg'],
  fields: [
    format('png'),
    { ...number('width', '目标宽度（像素）', 1024, 0, 4096), hint: '填 0 采用原始尺寸或 viewBox 比例' },
    quality,
    { ...color('background', '背景颜色', '#ffffff'), showIf: { key: 'format', value: 'jpg' } },
  ],
  hint: '支持 UTF-8 静态图形、文字与本地渐变。请移除链接、脚本、嵌入图片、样式表和滤镜。每份最多 512 KB、600 万像素，每批最多 6 份。',
  run: async ctx => (await import('./animated/svg.js')).raster(ctx),
})
const photoGif = tool({
  ...images, id: 'image.gif', name: '图片制作 GIF', icon: 'Clapperboard', minFiles: 2, maxFiles: 24,
  description: '多张图片按列表顺序合成动画，等比缩放并补齐留白',
  keywords: ['动图', '帧动画', 'animation', 'GIF'], produces: ['gif'],
  fields: [
    { ...number('width', '画面宽度（像素）', 480, 8, 720), hint: '沿用首张图片的比例，不放大首张' },
    { ...number('delay', '每帧停留（毫秒）', 400, 40, 5000, 10), hint: '按 10 毫秒取整' },
    { ...number('loop', '播放次数', 0, 0, 100), hint: '填 0 无限循环' },
    color('background', '留白颜色', '#ffffff'),
  ],
  hint: '选择 2 至 24 张图片，动图输入仅读首帧。每轮最多 30 秒，原图合计最多 7200 万像素。' + gifLimits,
  run: async ctx => (await import('./animated/make.js')).photos(ctx),
})
const videoGif: MobileTool = {
  ...batch({
    id: 'video.gif', name: '视频转 GIF', icon: 'Film', maxFiles: 3,
    description: '选择短片段，按指定帧率导出无声循环动图',
    keywords: ['GIF', '动图', '表情包', '视频片段'], extensions: ['mp4', 'm4v', 'webm', 'mov', 'ogv'], produces: ['gif'],
    fields: [
      number('start', '开始时间（秒）', 0, 0, 900, .01),
      number('duration', '截取时长（秒）', 3, .2, 8, .1),
      number('width', '目标宽度（像素）', 384, 16, 720),
      number('fps', '每秒帧数', 8, 1, 15),
    ],
    hint: '每份视频最长 15 分钟、64 MB，选段最长 8 秒。单份 2 至 60 帧，每批最多 90 帧。定位可能取到邻近帧。' + gifLimits,
    run: async ctx => (await import('./animated/make.js')).videos(ctx),
  }, 120, 64),
  category: 'video',
}
const animated: MobileTool[] = [raster, photoGif, videoGif]
export default animated
