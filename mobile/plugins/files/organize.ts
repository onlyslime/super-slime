import { checkbox, number, select, textField } from '../../../src/shared/fields.js'
import { batch, blocked, MiB, turn } from './shared.js'
import { size } from './search.js'
import { writeZip } from './archive.js'
import { maxRows, metadata, metadataInput, nameParts, native, sourceHint } from '../folder/metadata.js'

// The name is always a basename. webkitRelativePath and URI holders are unused.
export function parts(file: File) {
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error('无法读取文件大小 · ' + file.name)
  return nameParts(file.name)
}

function month(file: File) {
  const date = new Date(file.lastModified)
  const year = date.getFullYear()
  if (!file.lastModified || !Number.isFinite(year) || year < 1 || year > 9999) return '日期未知'
  return String(year).padStart(4, '0') + '-' + String(date.getMonth() + 1).padStart(2, '0')
}

function extensions(value: string) {
  const tokens = value.normalize('NFKC').trim().split(/[\s,;、]+/u).filter(Boolean)
  if (value.trim() && !tokens.length) throw new Error('请输入有效的扩展名')
  return new Set(tokens.map(token => {
    if (token === '无扩展名') return ''
    const ext = token.replace(/^\./, '').toLowerCase()
    if (!ext || ext.length > 64 || /[.\\/:*?"<>|\p{Cc}\p{Cf}\p{Cs}]/u.test(ext)) {
      throw new Error('请只填写最后一段扩展名，例如 txt、.pdf 或 无扩展名')
    }
    return ext
  }))
}

export const search = batch({
  id: 'file.search', name: '快速文件搜索', icon: 'FolderSearch', output: 'table', ...metadataInput,
  description: native ? '在本机目录或所选文件中按名称、扩展名和大小筛选' : '在所选文件中按名称、扩展名和大小筛选',
  keywords: ['文件筛选', '文件名查找', '后缀', '大小', 'search', 'find'],
  fields: [
    { ...textField('query', '文件名包含', '', false), placeholder: '可选，如 期末报告' },
    { ...textField('ext', '扩展名', '', false), placeholder: '可选，如 pdf, docx, 无扩展名' },
    number('minKiB', '最小体积（KB）', 0, 0, 1073741824, .01),
    number('maxKiB', '最大体积（KB）', 0, 0, 1073741824, .01),
    checkbox('matchCase', '文件名区分大小写'),
    select('sort', '结果排序', [['order', native ? '原始顺序' : '选择顺序'], ['name', '名称顺序'], ['size', '从大到小']]),
  ],
  hint: sourceHint + '只匹配文件名，扩展名取末段，用空格或逗号分隔。1 KB 为 1,024 字节，含边界。体积填 0 不限。' +
    (native ? '最多返回前 256 项。设大小条件会跳过大小未知的文件。' : ''),
  async run(ctx) {
    const { options } = ctx
    const suffixes = extensions(String(options.ext))
    const low = Number(options.minKiB) * 1024, high = Number(options.maxKiB) * 1024
    if (high && high < low) throw new Error('最大体积不能小于最小体积')
    const fold = (s: string) => options.matchCase ? s : s.toLowerCase()
    const keyword = fold(String(options.query).normalize('NFKC').trim())
    const { files, directory, warning, step } = await metadata(ctx)
    const hits: { file: typeof files[number]; index: number; ext: string }[] = []
    let unknown = 0
    for (const [i, file] of files.entries()) {
      if (i && i % 64 === 0) await step(i, '筛选文件')
      const { name, ext } = nameParts(file.name)
      if (suffixes.size && !suffixes.has(ext)) continue
      if (keyword && !fold(name).includes(keyword)) continue
      if (file.bytes === null) {
        unknown++
        if (low || high) continue
      } else if (file.bytes < low || (high && file.bytes > high)) continue
      hits.push({ file, index: i + 1, ext })
    }
    if (options.sort === 'size') hits.sort((a, b) => (b.file.bytes ?? -1) - (a.file.bytes ?? -1))
    if (options.sort === 'name') {
      const collator = new Intl.Collator('zh-CN', { numeric: true })
      hits.sort((a, b) => collator.compare(a.file.name, b.file.name))
    }
    const capped = hits.length > maxRows
    const scope = [warning && '部分结果', capped && `前 ${maxRows} 项`].filter(Boolean).join(' · ')
    const rows = hits.slice(0, maxRows).map(({ file, index, ext }) => [
      index, file.path, file.bytes === null ? '未知' : size(file.bytes), file.bytes, ext || '无扩展名',
      ...(directory ? [] : [month(ctx.files[index - 1])]), ...(scope ? [scope] : []),
    ])
    const columns = ['序号', directory ? '相对路径' : '文件名', '大小', '字节数', '扩展名',
      ...(directory ? [] : ['修改月份']), ...(scope ? ['范围'] : [])]
    return {
      table: { columns, rows },
      summary: [`${directory ? '本机目录' : '已选'} ${files.length} 份`, `${hits.length} 份符合条件`,
        capped && `仅列前 ${maxRows} 项`, unknown && `${low || high ? '跳过' : '含'} ${unknown} 个大小未知的文件`, warning].filter(Boolean).join(' · '),
    }
  },
})

const groups: Record<string, string> = {
  图片: 'jpg jpeg png gif tif tiff svg webp avif heic heif bmp ico dng raw psd jxl',
  文档: 'pdf txt md markdown rst doc docx odt xls xlsx ods csv tsv ppt pptx rtf epub mobi tex pages numbers key',
  视频: 'mp4 avi mkv mov flv m4v webm mpg mpeg ts wmv 3gp m2ts',
  音频: 'wav mp3 ogg flac aac opus m4a wma aiff amr mid midi',
  压缩包: 'zip 7z rar gz tgz tar bz2 xz zst cab',
  代码与数据: 'js jsx tsx json jsonl py html htm css xml yaml yml c cpp cs go sh rs java sql log toml ini',
}
const types = new Map(Object.entries(groups).flatMap(([group, names]) => names.split(' ').map(ext => [ext, group] as const)))

function folder(file: File, mode: string) {
  const { ext } = parts(file)
  if (mode === 'month') return month(file)
  if (mode === 'extension') {
    if (!ext) return '无扩展名'
    const label = '格式_' + ext
    return ext.length <= 64 && !blocked(label) ? label : '特殊扩展名'
  }
  return types.get(ext) ?? '其他'
}

export const classify = batch({
  id: 'file.classify', name: '文件分类整理', icon: 'FolderKanban', produces: ['zip'],
  description: '将所选文件按类别、扩展名或修改月份放入一份 ZIP 副本',
  keywords: ['分类', '整理', '归档', '目录', 'organize', 'zip'],
  fields: [
    select('mode', '分类依据', [['type', '常用类型'], ['extension', '扩展名'], ['month', '修改月份']]),
    textField('name', '压缩包名称', '分类整理'),
    select('level', '压缩方式', [['1', '快速'], ['6', '标准'], ['0', '仅存储']]),
  ],
  hint: '最多 64 份，合计 28 MB。常用类型由扩展名判断，月份取设备提供的本地时间。同一分类中的重名副本自动编号。仅创建 ZIP，原件位置和内容不变。',
  async run(ctx) {
    const folders = ctx.files.map(f => folder(f, String(ctx.options.mode)))
    ctx.progress(0, '整理目录')
    await turn(ctx.signal)
    const { name, blob, paths } = await writeZip(ctx, folders)
    const rows = paths.map((path, i) => [i + 1, ctx.files[i].name, path])
    return {
      outputs: [{ name, blob }],
      table: { columns: ['序号', '原文件名', 'ZIP 内路径'], rows },
      summary: `${paths.length} 份文件 · ${new Set(folders).size} 个分类 · ZIP 共 ${(blob.size / MiB).toFixed(2)} MB`,
    }
  },
}, 28)
