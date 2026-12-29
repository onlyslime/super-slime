import { select } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'

const subtitles: MobileTool = {
  ...batch({
    id: 'video.subtitle-add', name: '视频合并字幕', icon: 'Captions',
    description: '将一份 VTT 或 SRT 封入 WebM，保留画面与声音原编码',
    keywords: ['字幕合并', '内封字幕', '外部字幕', '软字幕', 'WebVTT', 'SRT', 'subtitle'],
    extensions: ['webm', 'srt', 'vtt'], minFiles: 2, maxFiles: 2, produces: ['webm'],
    fields: [select('language', '字幕语言', [
      ['zho', '中文'], ['eng', '英语'], ['jpn', '日语'], ['kor', '韩语'], ['und', '未指定'],
    ])],
    hint: '选一个 WebM（VP8 或 VP9，可有一条 Opus 音轨）和一份 UTF-8 纯文本字幕。视频最多 60 秒、24 MB，字幕最多 128 KB、300 条。只保留新字幕，需播放器支持 WebM 内封 WebVTT。其他视频可先转成 WebM。',
    run: async ctx => (await import('./subtitles/run.js')).run(ctx),
  }, 25, 24),
  category: 'video',
}
export default [subtitles]
