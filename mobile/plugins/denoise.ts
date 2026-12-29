import { select } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'

const denoise: MobileTool = {
  ...batch({
    id: 'audio.denoise', name: '人声降噪', icon: 'MicVocal',
    description: '减轻讲话录音中的环境底噪，另存单声道 WAV',
    keywords: ['音频降噪', '录音', '人声', '语音', '环境噪声', 'RNNoise', 'denoise'],
    extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'weba'], produces: ['wav'], maxFiles: 3,
    fields: [select('strength', '降噪强度', [
      ['80', '均衡 · 混入 80% 降噪声音'], ['50', '轻度 · 保留一半原声'], ['100', '强力 · 只用降噪后声音'],
    ])],
    hint: '适合清晰的人声录音，可能削弱轻声和音乐。双声道会混合为单声道。输出 48 kHz、16 位 WAV。单份最多 60 秒、16 MB，每批最多 3 份、120 秒、32 MB。',
    run: async ctx => (await import('./denoise/run.js')).run(ctx),
  }, 32, 16),
  category: 'audio',
}
export default [denoise]
