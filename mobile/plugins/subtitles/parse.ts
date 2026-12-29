import { extension } from '../files/shared.js'

export interface Cue { start: number; end: number; text: string }
export function subtitlePair(files: File[]) {
  const file = files.find(f => extension(f) === 'webm')
  const text = files.find(f => ['srt', 'vtt'].includes(extension(f)))
  if (files.length !== 2 || !file || !text) throw new Error('请选择一个 WebM 视频和一份 VTT 或 SRT 字幕')
  if (!file.size) throw new Error('视频文件不能为空')
  return { file, text }
}
const problem = (n: number, reason: string) => new Error(`第 ${n} 条字幕${reason}`)

function milliseconds(value: string, srt: boolean, n: number) {
  const parts = srt
    ? /^(\d{2}):([0-5]\d):([0-5]\d),(\d{3})$/.exec(value)
    : /^(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(value)
  if (!parts) throw problem(n, '时间格式不正确，请使用标准毫秒时间码')
  return ((Number(parts[1] ?? 0) * 60 + Number(parts[2])) * 60 + Number(parts[3])) * 1000 + Number(parts[4])
}

export function stamp(ms: number) {
  return new Date(ms).toISOString().slice(11, 23)
}

export async function parse(file: File): Promise<Cue[]> {
  if (!file.size || file.size > 128 * 1024) throw new Error('字幕不能为空，最多 128 KB')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
  catch { throw new Error('请将字幕转换为 UTF-8 编码后重试') }
  text = text.replace(/\r\n?/g, '\n').trimEnd()
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) throw new Error('字幕含无效控制字符')
  const srt = extension(file) === 'srt'
  if (!srt) {
    const header = /^WEBVTT[ \t]*\n[ \t]*\n+/.exec(text)
    if (!header) throw new Error('WebVTT 字幕应以 WEBVTT 和一个空行开头')
    text = text.slice(header[0].length)
  }
  const blocks = text.trim().split(/\n(?:[ \t]*\n)+/)
  if (blocks.length > 300) throw new Error('每份字幕最多 300 条')
  let previous = 0
  return blocks.map((block, i) => {
    const lines = block.split('\n'), n = i + 1
    if (/^\d{1,9}$/.test(lines[0].trim())) lines.shift()
    const times = /^(\S+)[ \t]+-->[ \t]+(\S+)$/.exec(lines.shift()?.trim() ?? '')
    if (!times) throw problem(n, '缺少时间码或含有样式，请使用纯文本字幕')
    const start = milliseconds(times[1], srt, n), end = milliseconds(times[2], srt, n)
    if (start < previous || end <= start) throw problem(n, '时间无效，请按顺序排列且避免重叠')
    const body = lines.join('\n').trim()
    if (!body || body.length > 1024 || /[<>]/.test(body)) throw problem(n, '应为 1 至 1024 个字符的纯文本，不能含标签或尖括号')
    const text = body.replace(/&(?!(?:amp|nbsp|lrm|rlm|lt|gt);)/g, '&amp;')
    previous = end
    return { start, end, text }
  })
}

export function webvtt(cues: Cue[]) {
  return 'WEBVTT\n\n' + cues.map(cue =>
    stamp(cue.start) + ' --> ' + stamp(cue.end) + '\n' + cue.text,
  ).join('\n\n') + '\n'
}
