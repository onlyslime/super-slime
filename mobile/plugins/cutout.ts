import { select } from '../../src/shared/fields.js'
import { color, images, tool } from './images/core.js'

export default [tool({
  ...images, id: 'image.cutout', name: '智能抠图', icon: 'ScanLine',
  description: '在本机提取照片主体，另存透明、白底或纯色背景 PNG',
  keywords: ['去背景', 'AI', '自动抠图', '主体分割', '背景移除', '换底色', '白底', 'rembg', 'remove background'],
  produces: ['png'], maxFiles: 3,
  fields: [
    select('background', '背景', [['clear', '透明'], ['white', '白色'], ['color', '指定颜色']]),
    { ...color('fill', '背景颜色', '#ffffff'), showIf: { key: 'background', value: 'color' } },
    select('edge', '边缘处理', [['soft', '柔和过渡'], ['clear', '干净利落']]),
  ],
  hint: '适合主体清晰的照片。细发丝和半透明物体可能有误差。仅处理首帧，不保留 EXIF。每张最多 20 MB、1280 万像素。每批最多 3 张、2400 万像素，输出合计不超过 32 MB。推理需要较多内存。',
  run: async ctx => (await import('./cutout/run.js')).run(ctx),
})]
