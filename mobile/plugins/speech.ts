import { select } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'

function speech(kind: 'audio' | 'video'): MobileTool {
  const video = kind === 'video'
  return {
    ...batch({
      id: kind + '.transcribe', name: video ? '视频语音转字幕' : '音频转文字', icon: video ? 'Captions' : 'Mic',
      description: video ? '在本机识别短视频中的人声，导出带时间的字幕或文字' : '在本机转写短录音，导出文字或带时间的字幕',
      keywords: ['语音识别', '听写', '录音转文字', '字幕', '语音转写', 'ASR', 'Whisper', 'speech'],
      extensions: video ? ['mp4', 'm4v', 'webm', 'mov', 'ogv'] : ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'weba'],
      maxFiles: 1, produces: ['txt', 'srt', 'vtt'],
      fields: [
        { ...select('language', '讲话语言', [
          ['auto', '自动检测'], ['zh', '中文'], ['en', '英语'], ['ja', '日语'], ['ko', '韩语'],
          ['fr', '法语'], ['de', '德语'], ['es', '西班牙语'], ['it', '意大利语'], ['pt', '葡萄牙语'],
        ]), hint: '短句建议手动选择语言，中文结果可能包含繁体字。' },
        select('format', '导出格式', [['txt', 'TXT 纯文本'], ['srt', 'SRT 字幕'], ['vtt', 'WebVTT 字幕']], video ? 'srt' : 'txt'),
      ],
      hint: '实验功能。一次一份清晰的单人讲话，1 至 30 秒、最多 16 MB。' +
        (video ? '请使用音画同步且等长的片段。' : '') +
        '离线模型和引擎约 35 MB，运行时需约 615 MB 线性内存，低内存设备可能中断。文字和时间码需人工校对。',
      run: async ctx => (await import('./speech/run.js')).run(ctx, kind),
    }, 16, 16),
    category: kind,
  }
}
export default [speech('audio'), speech('video')]
