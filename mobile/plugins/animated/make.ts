import type { MobileContext, MobileOutput } from '../../plugin.js'
import { inspect, mediaEvent } from '../av.js'
import { extension, turn, unique } from '../files/shared.js'
import { decode, fill, place, surface, type Source } from '../images/canvas.js'
import { extensions, stem } from '../images/core.js'
import { budget, frameSize, Movie, result } from './gif.js'

async function drawPhoto(ctx: MobileContext, file: File, draw: (source: Source) => Promise<void>) {
  // Abort a delayed fallback image element. Native bitmap results settling
  // after a timeout still pass through decode's close() block.
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      ctx.signal.throwIfAborted()
      const stop = (err: Error) => { controller.abort(); reject(err) }
      abort = () => stop(ctx.signal.reason ?? new DOMException('已取消', 'AbortError'))
      ctx.signal.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => stop(new Error('图片解码超过 12 秒，请缩小原图')), 12000)
      decode({ ...ctx, signal: controller.signal }, file, async source => {
        clearTimeout(timer)
        if (abort) ctx.signal.removeEventListener('abort', abort)
        await draw(source)
      }).then(resolve, reject)
    })
  } finally {
    if (abort) ctx.signal.removeEventListener('abort', abort)
    clearTimeout(timer)
  }
}

export async function photos(ctx: MobileContext) {
  const count = ctx.files.length, delay = Math.round(Number(ctx.options.delay) / 10) * 10
  if (count * delay > 30000) throw new Error('每轮动画最多 30 秒，请减少图片或缩短每帧停留时间')
  const left = budget()
  let sourcePixels = 0
  const active: { movie?: Movie } = {}
  try {
    for (const [index, file] of ctx.files.entries()) {
      if (!extensions.includes(extension(file))) throw new Error('请选择有效的 JPEG、PNG、WebP 或 GIF 图片')
      ctx.progress(index / count, `读取第 ${index + 1}/${count} 张图片`)
      await turn(ctx.signal)
      try {
        await drawPhoto(ctx, file, async source => {
          if ((sourcePixels += source.width * source.height) > 72_000_000) throw new Error('原图合计超过 7200 万像素，请减少数量或先缩小图片')
          const movie = active.movie ??= new Movie(ctx.signal, frameSize(source, Number(ctx.options.width), count, left),
            count, Number(ctx.options.loop), left)
          await surface(movie.size, async g => {
            fill(g, String(ctx.options.background))
            place(g, source, 'contain')
            ctx.progress((index + .35) / count, `编码第 ${index + 1}/${count} 帧`)
            await movie.frame(g, delay)
          }, true)
        })
      } catch (err) {
        ctx.signal.throwIfAborted()
        throw new Error(file.name + ' · ' + (err instanceof Error ? err.message : '读取图片失败'))
      }
    }
    const encoded = active.movie!.finish()
    const name = unique(ctx.files)(stem(ctx.files[0]) + '_动画.gif')
    return await result(ctx, [{ name, blob: encoded.blob }], encoded, count)
  } finally { active.movie?.close() }
}

export async function videos(ctx: MobileContext) {
  const outputs: MobileOutput[] = [], allocate = unique(ctx.files), left = budget()
  const start = Number(ctx.options.start), duration = Number(ctx.options.duration), fps = Number(ctx.options.fps)
  let cover: { poster?: string; pixels: number } | undefined, shortened = false, frames = 0
  for (const [index, file] of ctx.files.entries()) {
    if (!file.size) throw new Error('不能读取空视频')
    const tick = (v: number, label: string) => ctx.progress((index + v) / ctx.files.length, file.name + ' · ' + label)
    tick(0, '读取本地视频')
    try {
      await inspect(file, 'video', ctx.signal, 900, async (element, meta) => {
        if (start >= meta.seconds) throw new Error('开始时间已超出视频时长')
        const length = Math.min(duration, meta.seconds - start)
        if (length < duration - .005) shortened = true
        const count = Math.round(length * fps)
        const size = frameSize(meta, Number(ctx.options.width), count, left)
        const movie = new Movie(ctx.signal, size, count, 0, left)
        try {
          await surface(size, async g => {
            const units = Math.round(length * 100)
            for (let i = 0; i < count; i++) {
              tick(i / count, `定位第 ${i + 1}/${count} 帧`)
              await turn(ctx.signal)
              const time = start + length * i / count
              if (time > 0) await mediaEvent(element, 'seeked', ctx.signal, () => { element.currentTime = time })
              if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await mediaEvent(element, 'loadeddata', ctx.signal)
              if (element.videoWidth !== meta.width || element.videoHeight !== meta.height) {
                throw new Error('暂不支持中途改变分辨率的视频')
              }
              fill(g, '#000000')
              g.drawImage(element, 0, 0, size.width, size.height)
              tick((i + .5) / count, `编码第 ${i + 1}/${count} 帧`)
              // Distribute centisecond rounding so total delay equals the whole segment.
              const delay = Math.round((i + 1) * units / count) - Math.round(i * units / count)
              await movie.frame(g, delay * 10)
            }
          }, true)
          const encoded = movie.finish()
          cover ??= encoded
          frames += count
          outputs.push({ name: allocate(stem(file) + '_动图.gif'), blob: encoded.blob })
        } finally { movie.close() }
      })
    } catch (err) {
      ctx.signal.throwIfAborted()
      throw new Error(file.name + ' · ' + (err instanceof Error ? err.message : '读取视频失败'))
    }
  }
  const done = await result(ctx, outputs, cover!, frames)
  if (shortened) done.summary += ' · 短片已按实际剩余时长截取'
  return done
}
