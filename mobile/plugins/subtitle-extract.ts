import { number, select } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'

const extract: MobileTool = {
  ...batch({
    id: 'video.subtitle-extract', name: '视频提取字幕', icon: 'Subtitles',
    description: '将视频内可读取的文字字幕分轨另存为 SRT 或 WebVTT',
    keywords: ['内封字幕', '软字幕', '提取文本', 'SRT', 'VTT', 'mov_text', 'subtitle', 'WebM', 'MKV'],
    extensions: ['webm', 'mkv', 'mp4', 'm4v', 'mov'], produces: ['srt', 'vtt'], maxFiles: 3,
    fields: [
      select('format', '输出格式', [['srt', 'SRT'], ['vtt', 'WebVTT']]),
      select('mode', '字幕轨道', [['all', '全部可读取的文字轨'], ['one', '按序号选择一轨']]),
      { ...number('track', '字幕轨序号', 1, 1, 12), showIf: { key: 'mode', value: 'one' },
        hint: '按文件中字幕轨道的顺序从 1 开始，含图片字幕。' },
    ],
    hint: '读取 WebM / MKV 和常见 MP4 文字字幕，保留时间与正文。样式、图片字幕、加密轨和画面中的硬字幕不支持。每份最多 32 MB，每批最多 3 份、64 MB。',
    run: async ctx => (await import('./subtitles/extract.js')).extract(ctx),
  }, 64, 32),
  category: 'video',
}
export default [extract]
