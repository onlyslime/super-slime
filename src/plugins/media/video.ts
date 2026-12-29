import { constants } from 'node:fs'
import { copyFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Plugin } from '../../shared/plugin.js'
import { convertAudio, recognize } from './audio.js'
import {
  baseVideo, crf, evenPad, ffmpeg, input, inspectAv, mapVideo, probe, range, segment,
  stripMetadata, transcode, videoCodec, videoHint, type Details,
} from './engine.js'
import { each, media, num, outputs, select, stem, withScratch } from './shared.js'

const mp4 = { ...baseVideo, produces: ['mp4'], hint: videoHint }
const preset = select('preset', '编码速度', { veryfast: '优先速度', fast: '平衡', slow: '优先压缩率' }, 'fast')
const down = (n: number) => Math.floor(n / 2) * 2
function dimensions(w: number, h: number) {
  if (!w || !h || w % 2 || h % 2 || w > 8192 || h > 8192 || w * h > 34_000_000) {
    throw new Error('视频宽高须为 2 至 8192 的偶数，画面不超过 3400 万像素')
  }
}
function fit(w: number, h: number, crop = false) {
  dimensions(w, h)
  const scale = `scale=${w}:${h}:force_original_aspect_ratio=${crop ? 'increase' : 'decrease'}:force_divisible_by=2`
  const frame = crop ? `crop=${w}:${h}` : `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`
  return `${scale},${frame},setsar=1`
}

const convert = media({
  ...baseVideo, id: 'video.convert', name: '视频格式转换', icon: 'Video',
  description: '批量转为 MP4、MOV、MKV 或 WebM', keywords: ['转码', '封装', 'H264', 'VP9', 'convert'],
  produces: ['mp4', 'mkv', 'mov', 'webm'], hint: videoHint,
  fields: [
    select('format', '输出格式', {
      mp4: 'MP4 · H.264 + AAC', mkv: 'MKV · H.264 + AAC', mov: 'MOV · H.264 + AAC', webm: 'WebM · VP9 + Opus',
    }, 'mp4'),
    crf(21),
    { ...preset, showIf: { key: 'format', value: ['mp4', 'mkv', 'mov'] } },
  ],
  run: transcode('video', (ctx, data) => ({
    name: `转换.${ctx.options.format}`,
    args: [
      ...input(data.file), ...mapVideo, '-vf', evenPad,
      ...videoCodec(String(ctx.options.format), Number(ctx.options.crf), String(ctx.options.preset ?? 'fast')),
    ],
  })),
})

const compress = media({
  ...mp4, id: 'video.compress', name: '视频压缩', icon: 'Minimize2',
  description: '调整 H.264 压缩强度和最长边，比较输出体积', keywords: ['缩小', '瘦身', '压缩率', 'compress'],
  fields: [
    crf(28), preset,
    select('maxSide', '最长边（像素）', { 0: '不限制', 854: '854', 1280: '1280', 1920: '1920', 2560: '2560', 3840: '3840' }, '1920'),
  ],
  hint: '输出 MP4。低码率或已高度压缩的片源，副本可能更大。' + videoHint,
  run: transcode('video', (ctx, data) => {
    const max = Number(ctx.options.maxSide)
    const scale = max && Math.max(data.width, data.height) > max
      ? `scale=${max}:${max}:force_original_aspect_ratio=decrease:force_divisible_by=2` : evenPad
    return {
      name: '压缩.mp4', args: [
        ...input(data.file), ...mapVideo, '-vf', scale, ...videoCodec('mp4', Number(ctx.options.crf), String(ctx.options.preset)),
      ],
    }
  }, true),
})

const trim = media({
  ...mp4, id: 'video.trim', name: '视频裁剪片段', icon: 'Scissors',
  description: '指定起点和时长，精确截取 MP4 片段', keywords: ['剪辑', '截取', '剪切', 'trim', 'cut'],
  fields: range,
  run: transcode('video', (ctx, data) => {
    const { start, length, expected } = segment(ctx, data.videoDuration)
    return {
      name: '片段.mp4', duration: expected,
      args: [...input(data.file, start, length), ...mapVideo, '-vf', evenPad, ...videoCodec()],
    }
  }),
})

const crop = media({
  ...mp4, id: 'video.crop', name: '视频画面裁切', icon: 'Crop',
  description: '按宽高和位置裁剪画面，去除黑边或截取局部', keywords: ['裁切', '裁剪', '去黑边', 'crop'],
  fields: [
    num('width', '宽度（像素）', 0, 0, 8192, '请输入偶数，0 表示使用可用短边', 2),
    num('height', '高度（像素）', 0, 0, 8192, '宽高均为 0 时截取正方形', 2),
    select('origin', '画面位置', { center: '居中', custom: '相对左上角定位' }, 'center'),
    { ...num('x', '左侧距离（像素）', 0, 0, 8192), showIf: { key: 'origin', value: 'custom' } },
    { ...num('y', '顶部距离（像素）', 0, 0, 8192), showIf: { key: 'origin', value: 'custom' } },
  ],
  run: transcode('video', (ctx, data) => {
    const cx = Number(ctx.options.x ?? 0), cy = Number(ctx.options.y ?? 0)
    const side = down(Math.min(data.width - cx, data.height - cy))
    const w = Number(ctx.options.width) || side, h = Number(ctx.options.height) || side
    const x = ctx.options.origin === 'center' ? Math.floor((data.width - w) / 2) : cx
    const y = ctx.options.origin === 'center' ? Math.floor((data.height - h) / 2) : cy
    if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > data.width || y + h > data.height) throw new Error('裁切区域超出视频尺寸')
    dimensions(w, h)
    return {
      name: '裁切.mp4',
      args: [...input(data.file), ...mapVideo, '-vf', `crop=${w}:${h}:${x}:${y}:exact=1`, ...videoCodec()],
    }
  }),
})

const resize = media({
  ...mp4, id: 'video.resize', name: '视频分辨率调整', icon: 'Maximize2',
  description: '按比例改变画面大小，也可居中裁剪或补黑边', keywords: ['分辨率', '大小', '缩放', 'resize'],
  fields: [
    num('width', '宽度（像素）', 1280, 0, 8192, '宽高使用偶数，一边填 0 自动计算该边', 2),
    num('height', '高度（像素）', 0, 0, 8192, undefined, 2),
    select('fit', '缩放方式', { contain: '保留全画面，补齐黑边', cover: '居中裁剪铺满', stretch: '拉伸铺满' }, 'contain',
      '仅在同时指定宽高时生效'),
  ],
  run: transcode('video', (ctx, data) => {
    const w = Number(ctx.options.width), h = Number(ctx.options.height)
    if (!w && !h) throw new Error('宽度和高度不能同时为 0')
    const width = w || Math.max(2, 2 * Math.round(h * data.width / data.height / 2))
    const height = h || Math.max(2, 2 * Math.round(w * data.height / data.width / 2))
    dimensions(width, height)
    const scale = ctx.options.fit === 'stretch' || !w || !h
      ? `scale=${width}:${height},setsar=1` : fit(width, height, ctx.options.fit === 'cover')
    return { name: '缩放.mp4', args: [...input(data.file), ...mapVideo, '-vf', scale, ...videoCodec()] }
  }),
})

const speed = media({
  ...mp4, id: 'video.speed', name: '视频倍速', icon: 'Gauge',
  description: '将播放速度调为 0.25 至 4 倍，保持音高', keywords: ['加速', '慢放', '快进', '变速', 'speed'],
  fields: [num('rate', '播放倍速', 1.5, 0.25, 4, '小于 1 为慢放，大于 1 为加速', 0.05)],
  run: transcode('video', (ctx, data) => {
    const rate = Number(ctx.options.rate)
    const tempo = rate >= 0.5 && rate <= 2 ? `atempo=${rate}` : `atempo=${Math.sqrt(rate)},atempo=${Math.sqrt(rate)}`
    return {
      name: '变速.mp4', duration: data.duration / rate,
      args: [
        ...input(data.file), ...mapVideo, '-vf', `setpts=(PTS-STARTPTS)/${rate},${evenPad}`,
        ...(data.audio ? ['-af', tempo] : []), ...videoCodec(),
      ],
    }
  }),
})

const merge = media({
  ...mp4, id: 'video.merge', name: '视频合并', icon: 'Clapperboard',
  description: '按顺序拼接片段，自动适配分辨率和音轨', keywords: ['拼接', '合并', 'concat', 'merge'],
  minFiles: 2, maxFiles: 16,
  fields: [
    select('fps', '输出帧率', { 24: '24 fps', 25: '25 fps', 30: '30 fps', 60: '60 fps' }, '30'),
    { key: 'mute', label: '移除全部音轨', type: 'checkbox', default: false },
  ],
  hint: '最多 16 段，统一至首段视频的画面大小，比例不同时补黑边。缺少音轨的片段补静音。',
  async run(ctx) {
    const sources: Details[] = []
    for (const [i, file] of ctx.files.entries()) {
      ctx.progress(0.1 * i / ctx.files.length, `读取第 ${i + 1} 段`)
      sources.push(await probe(ctx, file, 'video'))
    }
    const w = down(sources[0].width), h = down(sources[0].height)
    const audio = !ctx.options.mute && sources.some(s => s.audio)
    const graph: string[] = [], labels: string[] = [], inputs: string[] = []
    let duration = 0
    for (const [i, source] of sources.entries()) {
      if (source.videoDuration <= 0) throw new Error(`无法确定第 ${i + 1} 段时长，请先转换为 MP4`)
      inputs.push(...input(source.file))
      graph.push(`[${i}:${source.video!.index}]${fit(w, h)},setpts=PTS-STARTPTS,fps=${ctx.options.fps},format=yuv420p[v${i}]`)
      labels.push(`[v${i}]`)
      duration += source.videoDuration
      if (audio) {
        const track = source.audio ? `[${i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad`
          : 'anullsrc=r=48000:cl=stereo'
        graph.push(`${track},asetpts=PTS-STARTPTS,atrim=duration=${source.videoDuration}[a${i}]`)
        labels.push(`[a${i}]`)
      }
    }
    graph.push(`${labels.join('')}concat=n=${sources.length}:v=1:a=${audio ? 1 : 0}[v]${audio ? '[a]' : ''}`)
    const out = ctx.output(`${stem(ctx.files[0])}_合并.mp4`)
    await ffmpeg(ctx, [
      ...inputs, '-filter_complex', graph.join(';'), '-map', '[v]', ...(audio ? ['-map', '[a]'] : []), ...videoCodec(), out,
    ], v => ctx.progress(0.1 + 0.89 * v, '正在拼接视频'), duration)
    return outputs([out])
  },
})

const frame = media({
  ...baseVideo, id: 'video.frame', name: '视频抽帧', icon: 'ImagePlay',
  description: '截取指定时刻，或按间隔导出一组图片', keywords: ['提取帧', '截图', '封面', 'frame'],
  produces: ['png', 'jpg'],
  fields: [
    select('mode', '抽帧方式', { one: '指定时刻', interval: '按间隔连续抽帧' }, 'one'),
    range[0],
    { ...num('interval', '抽帧间隔（秒）', 2, 0.1, 3600, undefined, 0.1), showIf: { key: 'mode', value: 'interval' } },
    { ...num('limit', '每个视频最多抽取', 20, 1, 500), showIf: { key: 'mode', value: 'interval' } },
    select('format', '图片格式', { png: 'PNG', jpg: 'JPEG' }, 'png'),
  ],
  hint: '每个视频最多抽取 500 帧，单次任务最多生成 2000 张。长视频建议使用 JPEG 以节省空间。',
  async run(ctx) {
    const format = String(ctx.options.format), count = Number(ctx.options.limit ?? 1)
    const interval = Number(ctx.options.interval ?? 0)
    if (count * ctx.files.length > 2000) throw new Error('单次抽帧最多输出 2000 张，请减少视频数或每段上限')
    const files = await each(ctx, (file, tick) => withScratch(ctx, async dir => {
      const data = await probe(ctx, file, 'video')
      const { start, expected } = segment(ctx, data.videoDuration)
      const filters = interval ? ['-vf', `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${interval})'`, '-fps_mode', 'vfr'] : []
      await ffmpeg(ctx, [
        ...input(file, start), '-map', '0:V:0', '-an', '-sn', '-dn', ...filters, '-frames:v', String(count),
        ...(format === 'jpg' ? ['-q:v', '2'] : []), '-threads', '2', `frame-%06d.${format}`,
      ], tick, interval ? Math.min(count * interval, expected || Infinity) : 0, dir)
      const names = (await readdir(dir)).filter(x => /^frame-\d+\.(png|jpg)$/.test(x)).sort()
      if (!names.length) throw new Error('指定时刻没有可解码的画面，请将起始时间提前')
      const paths: string[] = []
      for (const name of names) {
        ctx.signal.throwIfAborted()
        const out = ctx.output(`${stem(file)}_帧${name.slice(6)}`)
        await copyFile(join(dir, name), out, constants.COPYFILE_EXCL)
        paths.push(out)
      }
      return paths
    }))
    return outputs(files.flat())
  },
})

const gif = media({
  ...baseVideo, id: 'video.gif', name: '视频转 GIF', icon: 'Film',
  description: '选择片段和帧率，生成优化调色板的循环动图', keywords: ['GIF', '表情包', '动图', '视频片段'],
  produces: ['gif'],
  fields: [
    range[0], num('duration', '截取时长（秒）', 5, 0.1, 60, undefined, 0.1),
    num('width', '目标宽度（像素）', 480, 16, 1280, '保持宽高比，不放大原视频'),
    num('fps', '每秒帧数', 12, 1, 25),
  ],
  hint: '最多 60 秒，总像素预算为 9600 万。较长片段可降低帧率和宽度。',
  run: transcode('video', (ctx, data) => {
    const { start, length, expected } = segment(ctx, data.videoDuration)
    const width = Math.min(data.width, Number(ctx.options.width))
    const height = Math.max(1, Math.round(width * data.height / data.width))
    if (width * height * Math.ceil(expected * Number(ctx.options.fps)) > 96_000_000 || height > 8192) {
      throw new Error('动图过大，请减小宽度、时长或帧率')
    }
    const filter = `fps=${ctx.options.fps},scale=${width}:${height}:flags=lanczos,split[base][pal];[pal]palettegen[p];[base][p]paletteuse=dither=sierra2_4a`
    return {
      name: '动图.gif', duration: expected,
      args: [...input(data.file, start, length), '-map', '0:V:0', '-an', '-sn', '-dn', '-vf', filter, '-loop', '0'],
    }
  }),
})

const addSubtitle = media({
  ...baseVideo, id: 'video.subtitle-add', name: '视频合并字幕', icon: 'Captions',
  description: '将 UTF-8 文本字幕封装为可开关的 MKV 软字幕', keywords: ['字幕封装', '合并', '外置字幕', 'srt', 'vtt', 'ass'],
  produces: ['mkv'],
  fields: [
    { key: 'subtitle', label: '字幕文件', type: 'file', required: true, extensions: ['srt', 'vtt', 'ass', 'ssa'] },
    select('language', '字幕语言标记', { chi: '中文', eng: '英语', jpn: '日语', kor: '韩语', und: '未指定' }, 'chi'),
  ],
  hint: '复制首条视频和全部音轨，只封装选定的外部字幕，统一转为 SRT。原字幕样式与原有内封字幕不保留。',
  run: transcode('video', (ctx, data) => ({
    name: '带字幕.mkv',
    args: [
      ...input(data.file), ...input(String(ctx.options.subtitle), 0, 0, true), '-map', '0:V:0', '-map', '0:a?', '-map', '1:s:0',
      ...stripMetadata, '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'srt', '-disposition:s:0', 'default',
      '-metadata:s:s:0', `language=${ctx.options.language}`,
    ],
  })),
})

const extractSubtitle = media({
  ...baseVideo, id: 'video.subtitle-extract', name: '视频提取字幕', icon: 'Subtitles',
  description: '从内封文字轨导出 SRT、WebVTT 或 ASS', keywords: ['字幕提取', '字幕导出', 'subtitle'],
  produces: ['srt', 'vtt', 'ass'],
  fields: [
    num('track', '第几条字幕轨', 1, 1, 128, '只对字幕轨计数，从 1 开始'),
    select('format', '输出格式', { srt: 'SRT', vtt: 'WebVTT', ass: 'ASS' }, 'srt'),
  ],
  hint: '仅支持文字字幕。画面上的硬字幕和 PGS 等位图字幕不能直接提取。',
  run: transcode('video', (ctx, data) => {
    const idx = Number(ctx.options.track) - 1, track = data.subtitles[idx]
    if (!track) throw new Error(`文件内共有 ${data.subtitles.length} 条字幕轨，无法提取所选轨道`)
    if (/pgs|dvb_subtitle|dvd_subtitle|xsub/.test(track.codec_name ?? '')) throw new Error('所选字幕为位图格式，无法转换为文本')
    const format = String(ctx.options.format)
    return {
      name: `字幕${idx + 1}.${format}`,
      args: [...input(data.file), '-map', `0:s:${idx}`, '-c:s', format === 'vtt' ? 'webvtt' : format],
    }
  }),
})

export const videoTools: Plugin[] = [
  convert, compress, trim, crop, merge, convertAudio('video'), frame, gif, speed, resize,
  addSubtitle, extractSubtitle, inspectAv('video'), recognize('video'),
]
