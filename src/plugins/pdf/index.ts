import type { Field, Plugin } from '../../shared/plugin.js'
import { number as numberField, select as pick } from '../../shared/fields.js'

const number = (key: string, label: string, value: number, min: number, max: number, extra: Partial<Field> = {}): Field =>
  ({ ...numberField(key, label, value, min, max), ...extra })
const when = (value: string, key = 'mode') => ({ showIf: { key, value } })
const pages: Field = {
  key: 'pages', label: '页码范围', type: 'text', placeholder: '全部页面',
  hint: '例如 1,3-5,末页，也可用「奇数页」或「偶数页」。',
}
const requiredPages: Field = { ...pages, required: true, placeholder: '例如 1,3-5' }
const color: Field = { key: 'color', label: '文字颜色', type: 'color', default: '#4b5563' }

const pdf = (info: Omit<Plugin, 'input' | 'output' | 'category'> & Partial<Pick<Plugin,'output'>>): Plugin => ({
  category: 'pdf', input: 'files', extensions: ['pdf'], output: 'files', produces: ['pdf'], version: '1.0.0', ...info,
})

const copyHint = '按页面生成副本。书签、交互表单和数字签名可能不保留。'

const documents = ['md', 'markdown', 'docx', 'txt', 'htm', 'html', 'pdf']
const encoding = pick('encoding', '文本文件编码', [
  ['auto', '自动检测'], ['utf8', 'UTF-8'], ['gb18030', 'GB18030 / GBK'], ['utf16le', 'UTF-16 LE'],
])

const plugins: Plugin[] = [
  pdf({
    id: 'pdf.merge', name: 'PDF 合并', icon: 'Files', description: '按文件顺序合为一份 PDF',
    keywords: ['merge', 'combine', '拼接'], minFiles: 2, hint: copyHint,
    run: async ctx => (await import('./pages.js')).merge(ctx),
  }),
  pdf({
    id: 'pdf.split', name: 'PDF 拆分', icon: 'Split', description: '每隔几页拆分，或自定义分组',
    keywords: ['split', '分割', '分页'], hint: copyHint,
    fields: [
      pick('mode', '拆分方式', [['count', '固定页数'], ['ranges', '自定义分组']]),
      number('size', '每份页数', 1, 1, 99999, when('count')),
      { key: 'groups', type: 'textarea', label: '页码分组', required: true, placeholder: '1-3;4,6;7-末页',
        hint: '每行或每个分号分隔一份 PDF。', ...when('ranges') },
    ],
    run: async ctx => (await import('./pages.js')).split(ctx),
  }),
  pdf({
    id: 'pdf.extract', name: 'PDF 提取与重排', icon: 'ListOrdered', description: '按指定页序另存，支持倒序和重复页',
    keywords: ['extract', 'reorder', '排序', '抽页', '页面提取'], hint: copyHint,
    fields: [{ ...requiredPages, label: '新页序', hint: '按填写顺序导出。可用 3,1,2,2 重复第 2 页，或 末页-1 倒序。' }],
    run: async ctx => (await import('./pages.js')).select(ctx),
  }),
  pdf({
    id: 'pdf.delete', name: 'PDF 删除页面', icon: 'FileMinus2', description: '排除选中页面并导出副本',
    keywords: ['remove', 'delete', '删页'], fields: [requiredPages], hint: copyHint,
    run: async ctx => (await import('./pages.js')).select(ctx, true),
  }),
  pdf({
    id: 'pdf.rotate', name: 'PDF 旋转', icon: 'RotateCw', description: '校正部分或全部页面的方向',
    keywords: ['rotate', '方向'],
    fields: [pages, pick('angle', '附加旋转角度', [['90', '顺时针 90°'], ['180', '旋转 180°'], ['270', '逆时针 90°']])],
    run: async ctx => (await import('./pages.js')).rotate(ctx),
  }),
  pdf({
    id: 'pdf.info', name: 'PDF 属性查看', icon: 'FileSearch', description: '查看页数、大小、作者和创建时间',
    keywords: ['metadata', 'info', '元数据'], output: 'table', produces: undefined,
    run: async ctx => (await import('./pages.js')).info(ctx),
  }),
  pdf({
    id: 'pdf.metadata', name: 'PDF 元数据编辑', icon: 'FilePenLine', description: '修改文档属性或清除 Info 与 XMP',
    keywords: ['metadata', '属性', '标题', '作者'], hint: '编辑时留空即保留原值。清除仅针对文档属性，不能移除正文、批注、附件中的个人信息。',
    fields: [
      pick('mode', '处理方式', [['edit', '编辑文档属性'], ['clear', '清除文档属性及 XMP']]),
      ...Object.entries({ title: '标题', author: '作者', subject: '主题', keywords: '关键词' }).map(([key, label]): Field =>
        ({ key, label, type: 'text', placeholder: key === 'keywords' ? '多个关键词用逗号分隔' : '保留原值', ...when('edit') })),
      { key: 'removeXmp', label: '一并移除原有 XMP，避免旧属性冲突', type: 'checkbox', default: false, ...when('edit') },
    ],
    run: async ctx => (await import('./pages.js')).metadata(ctx),
  }),
  pdf({
    id: 'pdf.number', name: 'PDF 添加页码', icon: 'Hash', description: '自定义格式、起始编号与位置',
    keywords: ['number', 'footer', '页脚', '编号'],
    fields: [
      pages, { key: 'format', label: '编号格式', type: 'text', default: '{n} / {total}', required: true,
        hint: '{n} 按选中顺序编号，{page} 原页码，{total} 文档总页数。' },
      number('start', '起始编号', 1, 0, 99999),
      pick('position', '位置', [['bottom-center', '底部居中'], ['bottom-right', '右下角'], ['bottom-left', '左下角'],
        ['top-center', '顶部居中'], ['top-right', '右上角'], ['top-left', '左上角']]),
      number('size', '字号 (pt)', 11, 5, 220), color,
    ],
    run: async ctx => (await import('./marks.js')).mark(ctx, false),
  }),
  pdf({
    id: 'pdf.watermark', name: 'PDF 添加水印', icon: 'Stamp', description: '批量添加半透明文字水印',
    keywords: ['watermark', '印章', '盖章'],
    fields: [
      { key: 'watermark', label: '水印文字', type: 'text', required: true, placeholder: '例如 仅供内部参考' },
      pick('layout', '水印布局', [['center', '居中'], ['grid', '平铺 · 每页 6 处'], ['dense', '密集平铺 · 每页 15 处']]),
      pages, number('size', '最大字号 (pt)', 46, 5, 220), number('opacity', '不透明度 (%)', 24, 1, 100),
      number('tilt', '倾斜角度 (°)', 32, -90, 90), color,
    ],
    run: async ctx => (await import('./marks.js')).mark(ctx, true),
  }),
  pdf({
    id: 'pdf.toImages', name: 'PDF 转图片', icon: 'FileImage', description: '按页导出 PNG、JPEG 或 WebP',
    keywords: ['pdf to image', '渲染', '截图', 'jpg', 'png'], produces: ['png', 'jpg', 'webp'],
    fields: [
      pages, pick('format', '图片格式', [['png', 'PNG · 无损'], ['jpg', 'JPEG'], ['webp', 'WebP']]),
      number('dpi', '渲染精度 (DPI)', 144, 36, 600),
      number('quality', '图片质量 (%)', 90, 20, 100, { showIf: { key: 'format', value: ['jpg', 'webp'] } }),
    ],
    run: async ctx => (await import('./raster.js')).toImages(ctx),
  }),
  pdf({
    id: 'pdf.fromImages', name: '图片转 PDF', icon: 'Images', description: '自动校正图片方向并合成多页文档',
    keywords: ['image to pdf', '照片', '扫描', '图册'], extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'tif', 'tiff'],
    fields: [
      pick('paper', '纸张尺寸', [['a4', 'A4 · 自动横竖'], ['fit', '适应原图 · 96 DPI'], ['letter', 'Letter · 自动横竖']]),
      number('margin', '页边距 (pt)', 18, 0, 120, { showIf: { key: 'paper', value: ['a4', 'letter'] } }),
      pick('format', '图片编码', [['jpeg', 'JPEG · 白底'], ['png', 'PNG · 保留透明']]),
      number('quality', '图片质量 (%)', 90, 20, 100, when('jpeg', 'format')),
    ],
    hint: '一张图片一页。多页 TIFF 只读取第 1 页。',
    run: async ctx => (await import('./raster.js')).fromImages(ctx),
  }),
  pdf({
    id: 'pdf.compress', name: 'PDF 压缩', icon: 'FileArchive', description: '优化内部数据或缩小扫描件',
    keywords: ['compress', '减小', '瘦身', '体积'],
    fields: [
      pick('mode', '压缩模式', [
        ['structure', '优化结构 · 保留文字'], ['photos', '缩小内嵌照片 · 保留文字'], ['scan', '扫描件重采样 · 转为图片'],
      ]),
      number('longEdge', '图片最长边 (px)', 2000, 320, 8192, { ...when('photos'), hint: '只重编码适合的 RGB 图片，保留原有页面结构。' }),
      number('dpi', '渲染精度 (DPI)', 110, 36, 300, when('scan')),
      number('quality', 'JPEG 质量 (%)', 72, 20, 100, { showIf: { key: 'mode', value: ['scan', 'photos'] } }),
      { key: 'onlySmaller', label: '体积未减小时输出原样副本', type: 'checkbox', default: true },
    ],
    hint: '扫描件模式会将页面转成图片，文字将无法选中，链接和表单失效。已压缩的文档可能无法继续缩小。',
    run: async ctx => (await import('./raster.js')).compress(ctx),
  }),
  pdf({
    id: 'pdf.text', name: 'PDF 提取文字', icon: 'TextSelect', description: '将文字层导出为 UTF-8 文本',
    keywords: ['extract text', 'txt', '文本', '复制'], produces: ['txt'],
    fields: [pages, { key: 'pageBreak', label: '保留分页符', type: 'checkbox', default: false }],
    hint: '适用于带文字层的 PDF。扫描文档请用 OCR 识别。',
    run: async ctx => (await import('./extract.js')).extractText(ctx),
  }),
  pdf({
    id: 'pdf.images', name: 'PDF 提取图片', icon: 'ImageDown', description: '按原像素导出页面内嵌位图',
    keywords: ['extract images', '图片提取', '原图', 'png'], produces: ['png'],
    fields: [pages, number('minSize', '最短边至少 (px)', 1, 1, 5000)],
    hint: '解码为 PNG。同一页重复引用的图片只保存一次，矢量图与遮罩不单独导出。',
    run: async ctx => (await import('./extract.js')).extractImages(ctx),
  }),
  pdf({
    id: 'pdf.compare', name: 'PDF 文字对比', icon: 'FileDiff', description: '对照两个版本，标记增删行',
    keywords: ['compare', 'text diff', '差异', '比较'], output: 'diff', produces: undefined,
    minFiles: 2, maxFiles: 2, hint: '第一份作为原版，第二份作为新版。仅比较文字层，扫描件可用视觉对比。',
    fields: [{ key: 'ignoreWhitespace', label: '忽略每行首尾的空格', type: 'checkbox', default: true }],
    run: async ctx => (await import('./extract.js')).compare(ctx),
  }),
  pdf({
    id: 'pdf.visual', name: 'PDF 视觉对比', icon: 'ScanSearch', description: '逐页标色并导出画面差异报告',
    keywords: ['visual diff', '像素', '扫描件', '比较'], minFiles: 2, maxFiles: 2,
    hint: '按页码从左上角对齐。红色标记原版更深处，青色标记新版更深处。像素阈值越小越敏感。',
    fields: [
      pick('layout', '报告布局', [['side', '原版、新版与差异并排'], ['overlay', '仅差异图']]),
      number('dpi', '对比精度 (DPI)', 96, 36, 180), number('threshold', '像素阈值 (%)', 8, 0, 60),
    ],
    run: async ctx => (await import('./visual.js')).visual(ctx),
  }),
  pdf({
    id: 'pdf.ocr', name: 'PDF 与图片 OCR', icon: 'ScanText', description: '离线识别扫描件，导出文字或可搜索 PDF',
    keywords: ['tesseract', '图文识别', '文字识别', '图片转文字'], engines: ['tesseract'],
    extensions: ['pdf', 'png', 'jpg', 'jpeg', 'tif', 'tiff', 'webp'], produces: ['txt', 'pdf'],
    fields: [
      pick('format', '导出格式', [['txt', '纯文本 TXT'], ['pdf', '可搜索 PDF · 重建页面']]),
      pick('language', '识别语言', [
        ['chi_sim+eng', '简体中文和英语'], ['eng', '英语'], ['chi_sim', '简体中文'], ['chi_tra', '繁体中文'],
        ['jpn', '日语'], ['kor', '韩语'], ['deu', '德语'], ['fra', '法语'],
      ]),
      pick('psm', '版面模式', [['3', '自动分析'], ['6', '单个文本块'], ['11', '稀疏文字'], ['7', '一行文字']]),
      { ...pages, label: 'PDF 页码范围' }, number('dpi', '识别精度 (DPI)', 200, 72, 400),
    ],
    hint: '需安装对应 Tesseract 语言包。页码范围仅用于 PDF。可搜索副本会重新渲染页面，原表单和链接不保留。',
    run: async ctx => (await import('./ocr.js')).ocr(ctx),
  }),
  {
    id: 'document.convert', name: '文档格式转换', category: 'document', icon: 'FileType', version: '1.0.0',
    description: '将 Markdown、Word、HTML 等批量导出',
    keywords: ['markdown to word', '文档转 PDF', 'html', 'md', 'docx', '导出', '转换器'],
    input: 'files', extensions: documents, output: 'files', produces: ['docx', 'html', 'pdf', 'md'],
    fields: [
      pick('target', '目标格式', [['docx', 'Word (.docx)'], ['html', 'HTML 网页'], ['pdf', 'PDF · A4 重排'], ['md', 'Markdown']]),
      encoding, { key: 'images', label: '保留嵌入的位图', type: 'checkbox', default: true },
      { key: 'footer', label: '添加页码', type: 'checkbox', default: false, ...when('pdf', 'target') },
    ],
    hint: '按标题、正文和表格重新排版。PDF 输入仅读取文字层，不加载外部图片。旧版 .doc 请先另存为 .docx。',
    run: async ctx => (await import('./documents.js')).convert(ctx),
  },
  {
    id: 'document.extract', name: '文档提取正文', category: 'document', icon: 'FileText', version: '1.0.0',
    description: '从 Word、HTML、PDF 等提取纯文本',
    keywords: ['文档提取文字', 'txt', 'extract text', '文本提取', '文字提取'], fields: [encoding],
    input: 'files', extensions: documents, output: 'files', produces: ['txt'],
    hint: '每份文档导出一个 UTF-8 文本文件。文本编码设置仅用于文本、网页及 Markdown 输入。',
    run: async ctx => (await import('./documents.js')).convert(ctx, true),
  },
  {
    id: 'document.pandoc', name: 'Pandoc 文档转换', category: 'document', icon: 'BookOpenText', version: '1.0.0',
    description: '在电子书、Office 与标记文本间转换',
    keywords: ['epub', 'odt', 'rtf', 'docx', 'gfm', 'rst', 'org'], engines: ['pandoc'],
    input: 'files', extensions: ['md', 'markdown', 'htm', 'html', 'docx', 'odt', 'epub', 'rst', 'org', 'rtf'],
    output: 'files', produces: ['docx', 'odt', 'rtf', 'epub', 'rst', 'org', 'md', 'txt'],
    fields: [pick('target', '目标格式', [
      ['docx', 'Word (.docx)'], ['odt', 'OpenDocument (.odt)'], ['rtf', 'RTF 富文本'], ['epub', 'EPUB 3 电子书'],
      ['rst', 'reStructuredText'], ['org', 'Org 模式'], ['md', 'GitHub Markdown'], ['txt', '纯文本'],
    ])],
    hint: '仅使用 Pandoc 沙箱读写文档，不运行过滤器或 PDF 引擎。外部资源及部分高级格式可能丢失。',
    run: async ctx => (await import('./documents.js')).pandoc(ctx),
  },
]

export default plugins
