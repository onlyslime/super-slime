import { pixelLimit } from '../images/canvas.js'

export function countCutoutPixels(total: number, pixels: number) {
  if (pixels > pixelLimit) throw new Error('单张最多 1280 万像素，请先使用图片缩放工具')
  if (total + pixels > 24_000_000) throw new Error('整批最多 2400 万像素，请分批处理')
  return total + pixels
}
