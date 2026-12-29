// Verify the raster signature and reject very large dimensions before a decoder can allocate a bitmap.
export async function rasterInfo(file: File, checkSize: (width: number, height: number) => void) {
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, 1024 * 1024)).arrayBuffer())
  const data = new DataView(bytes.buffer)
  const ascii = (start: number, count: number) => String.fromCharCode(...bytes.subarray(start, start + count))
  const little24 = (i: number) => bytes[i] | bytes[i + 1] << 8 | bytes[i + 2] << 16
  const type = (format: 'jpg' | 'png' | 'webp' | 'gif', width: number, height: number) => {
    checkSize(width, height)
    if (format === 'png' && data.getUint32(4) !== 0x0d0a1a0a) throw new Error('无法读取图片，请检查 PNG 文件是否完整')
    return { format, width, height }
  }
  if (bytes.length >= 24 && data.getUint32(0) === 0x89504e47 && ascii(12, 4) === 'IHDR') {
    return type('png', data.getUint32(16), data.getUint32(20))
  }
  if (bytes.length >= 10 && /^(GIF87a|GIF89a)$/.test(ascii(0, 6))) {
    return type('gif', data.getUint16(6, true), data.getUint16(8, true))
  }
  if (bytes.length >= 25 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4)
    if (chunk === 'VP8X' && bytes.length >= 30) return type('webp', 1 + little24(24), 1 + little24(27))
    if (chunk === 'VP8L') return type('webp', 1 + (data.getUint16(21, true) & 0x3fff), 1 + (data.getUint32(21, true) >>> 14 & 0x3fff))
    if (chunk === 'VP8 ' && bytes.length >= 30) return type('webp', data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff)
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2
    while (i < bytes.length - 9 && bytes[i] === 0xff) {
      while (bytes[i] === 0xff) i++
      if (i >= bytes.length - 8) break
      const marker = bytes[i++]
      if (marker === 0xda || marker === 0xd9) break
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
      const count = data.getUint16(i)
      if (count < 2) break
      if (count >= 7 && marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return type('jpg', data.getUint16(i + 5), data.getUint16(i + 3))
      }
      i += count
    }
    throw new Error('无法读取 JPEG 尺寸，请检查图片是否完整或头部信息过大')
  }
  throw new Error('无法读取图片尺寸，请选择有效的 JPEG、PNG、WebP 或 GIF 图片')
}
