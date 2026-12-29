import { number, select } from '../../src/shared/fields.js'
import type { Field } from '../../src/shared/plugin.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'
import type { Action } from './film/plan.js'

const format = select('format', '输出格式', [['mp4', 'MP4 · H.264 / AAC'], ['webm', 'WebM · VP9 / Opus']])
const bounds = ' 每份最多 60 秒、32 MB。保留单条音轨，设备缺少所需编解码器时会停止并提示。'
const edge = (key: string, label: string, initial = 0) => number(key, label + '（像素）', initial, 0, 1920, 2)
function film(action: Action, name: string, icon: string, description: string, extras: Field[], hint: string, keywords: string[]): MobileTool {
  return {
    ...batch({
      id: 'video.' + action, name, icon, description, keywords,
      extensions: ['mp4', 'm4v', 'webm', 'mov', 'mkv'], maxFiles: 3, produces: ['mp4', 'webm'],
      fields: [...extras, format], hint: hint + bounds,
      run: async ctx => (await import('./film/process.js')).runFilm(ctx, action),
    }, 64, 32), category: 'video',
  }
}

const tools: MobileTool[] = [
  film('convert', '视频格式转换', 'Video', '批量将本地短视频转为 MP4 或 WebM', [],
    '支持常见 H.264、VP8、VP9 短片。原片无声时保留无声。', ['转码', 'MP4', 'WebM', 'H264', 'VP9', 'convert']),
  {
    ...batch({
      id: 'video.merge', name: '视频合并', icon: 'Clapperboard',
      description: '按列表顺序合并同规格短片，保留原编码和声音',
      keywords: ['视频拼接', '合并片段', '无损合并', 'concat', 'merge'],
      extensions: ['mp4', 'm4v', 'webm'], minFiles: 2, maxFiles: 3, produces: ['mp4', 'webm'],
      hint: '选 2 至 3 段，合计最多 60 秒、24 MB。全部为 MP4（H.264）或全部为 WebM（同为 VP8 或 VP9）。分辨率、方向、编码参数须相同，全部无声或均带同规格单条音轨（MP4 用 AAC，WebM 用 Opus）。仅保留音视频。规格不符可先统一转换。',
      run: async ctx => (await import('./film/merge.js')).merge(ctx),
    }, 24, 24), category: 'video',
  },
  film('compress', '视频压缩', 'Minimize2', '降低目标码率，可同时限制分辨率并比较体积', [
    select('ratio', '目标视频码率', [['55', '均衡 · 约保留 55%'], ['35', '体积优先 · 约保留 35%'], ['75', '清晰优先 · 约保留 75%']]),
    select('maxSide', '最长边（像素）', [['1280', '1280'], ['854', '854'], ['640', '640'], ['0', '保持原尺寸']]),
  ], '按原片估算码率，输出体积受画面与编码器影响。已高度压缩的视频可能变大。', ['压缩率', '瘦身', '码率', '缩小']),
  film('trim', '视频裁剪片段', 'Scissors', '按开始时间和时长截取一段视频', [
    number('start', '开始时间（秒）', 0, 0, 60, .01),
    { ...number('duration', '截取时长（秒）', 5, 0, 60, .01), hint: '填 0 截取到片尾' },
  ], '片段至少 0.25 秒。超出片尾会自动截短，实际边界取决于帧和音频采样。', ['剪辑', '截取', '剪切', 'trim', 'cut']),
  film('speed', '视频倍速', 'Gauge', '加快或放慢视频，声音随速度变调', [
    select('rate', '播放倍速', [
      ['1.5', '1.5 倍 · 加快'], ['2', '2 倍 · 加快'], ['1.25', '1.25 倍 · 加快'],
      ['0.75', '0.75 倍 · 放慢'], ['0.5', '0.5 倍 · 放慢'],
    ]),
  ], '加速后声音会变高，慢放后声音会变低。保留原帧，不插帧。变速后时长须在 0.25 至 60 秒内，平均帧率不超过 60 帧/秒。', ['快进', '变速', '慢动作', '加速', '慢放', 'speed']),
  film('resize', '视频分辨率调整', 'Maximize2', '按比例缩放，或适配指定画幅', [
    edge('width', '宽度', 720), edge('height', '高度'),
    select('fit', '同时指定宽高时', [['contain', '保留完整画面，补齐黑边'], ['cover', '居中裁切铺满'], ['stretch', '拉伸铺满']]),
  ], '宽高使用偶数，一边填 0 时按原比例计算。输出长边最多 1920，短边最多 1080。', ['缩放', '分辨率', 'resize', '黑边']),
  film('crop', '视频画面裁切', 'Crop', '截取画面局部，支持居中或指定左上角', [
    edge('width', '裁切宽度'), edge('height', '裁切高度'),
    select('origin', '画面位置', [['center', '居中'], ['custom', '指定左上角']]),
    { ...number('x', '左侧距离（像素）', 0, 0, 1920), showIf: { key: 'origin', value: 'custom' } },
    { ...number('y', '顶部距离（像素）', 0, 0, 1920), showIf: { key: 'origin', value: 'custom' } },
  ], '裁切宽高使用偶数。填 0 使用剩余区域的短边，默认截取居中正方形。', ['裁剪', '裁切', '去黑边', 'crop']),
]

export default tools
