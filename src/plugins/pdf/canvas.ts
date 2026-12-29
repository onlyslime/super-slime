import { createRequire } from 'node:module'

/**
 * On Windows, scanning every installed font can take minutes on the first PDF task.
 * PDF.js gets its own CMaps, standard fonts and embedded fonts. Avoid an unnecessary
 * system scan during synchronous module initialization and restore the worker env.
 */
function loadCanvas(): typeof import('@napi-rs/canvas') {
  const previous = process.env.DISABLE_SYSTEM_FONTS_LOAD
  try {
    process.env.DISABLE_SYSTEM_FONTS_LOAD = '1'
    return createRequire(import.meta.url)('@napi-rs/canvas')
  } finally {
    if (previous === undefined) delete process.env.DISABLE_SYSTEM_FONTS_LOAD
    else process.env.DISABLE_SYSTEM_FONTS_LOAD = previous
  }
}

export const { createCanvas } = loadCanvas()

/** Encode opaque pixels. Canvas premultiplies alpha, so it is only suitable for opaque source data here. */
export async function encodeOpaque(
  width: number, height: number, format: 'png' | 'jpeg',
  fill: (pixels: Uint8ClampedArray) => void,
) {
  const canvas = createCanvas(width, height)
  try {
    const context = canvas.getContext('2d')
    const image = context.createImageData(width, height)
    fill(image.data)
    context.putImageData(image, 0, 0)
    return format === 'png' ? await canvas.encode('png') : await canvas.encode('jpeg', 96)
  } finally {
    canvas.width = 1
    canvas.height = 1
  }
}
