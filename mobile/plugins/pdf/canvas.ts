type Surface = HTMLCanvasElement | OffscreenCanvas
type Paint = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export function surface(width: number, height: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  if (typeof document === 'undefined') throw new Error('当前浏览器不支持离线画布，请更新浏览器或系统 WebView')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function paint(canvas: Surface): Paint {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法创建画布，请降低图像尺寸或释放内存')
  return context
}

export function release(canvas: Surface) {
  canvas.width = 1
  canvas.height = 1
}

export async function encode(canvas: Surface, type: 'image/png' | 'image/jpeg' | 'image/webp', quality = 0.85) {
  const blob = 'convertToBlob' in canvas
    ? await canvas.convertToBlob({ type, quality })
    : await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality))
  if (!blob?.size || blob.type !== type) throw new Error('无法生成图片，请尝试降低图像尺寸')
  return blob
}
