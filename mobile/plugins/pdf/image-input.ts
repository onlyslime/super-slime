import { rasterInfo } from '../images/header.js'

export function validateSize(width: number, height: number, name: string) {
  if (!width || !height || width > 16384 || height > 16384 || width * height > 24_000_000) {
    throw new Error(`${name} 尺寸过大或无效，请先缩小到 2400 万像素内`)
  }
}

// Input is reduced to a smaller page bitmap before PDF encoding, so a long
// screenshot may legitimately exceed the image editor's 8192 px canvas edge.
export async function checkPdfImage(file: File) {
  const { format } = await rasterInfo(file, (w, h) => validateSize(w, h, file.name))
  if (format === 'gif') throw new Error('图片转 PDF 只支持 JPEG、PNG 或 WebP')
}
