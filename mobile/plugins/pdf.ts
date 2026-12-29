import type { Field } from '../../src/shared/plugin.js'
import { checkbox, number, select, textField } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { pdfLimits } from './pdf/shared.js'

const pages: Field = {
  key: 'pages', type: 'text', label: '页码范围', placeholder: '全部页面',
  hint: '例如 1,3-5,末页。还可用奇数页、偶数页、末页-1。',
}
const requiredPages = { ...pages, required: true, placeholder: '例如 1,3-5' }
const color: Field = { key: 'color', type: 'color', label: '文字颜色', default: '#475569' }
const when = (mode: string) => ({ showIf: { key: 'mode', value: mode } })
const copy = '按页创建副本。原书签、签名和交互表单可能无法保留。'
const position = select('position', '页码位置', [
  ['bottom-center', '底部居中'], ['bottom-right', '右下角'], ['bottom-left', '左下角'],
  ['top-center', '顶部居中'], ['top-right', '右上角'], ['top-left', '左上角'],
])

type Info = Pick<MobileTool, 'name' | 'icon' | 'description'> &
  Partial<Pick<MobileTool, 'extensions' | 'keywords' | 'fields' | 'minFiles' | 'maxFiles' | 'hint' | 'output' | 'produces'>>

/** Reader tools use PDF.js independently of the pdf-lib editing tools. */
function tool(id: string, info: Info): MobileTool {
  const reader = ['pdf.toImages', 'pdf.text', 'pdf.compare', 'pdf.images', 'pdf.visual'].includes(id)
  return {
    id, category: 'pdf', version: '1.0.0', input: 'files', extensions: ['pdf'], maxFiles: 32, ...pdfLimits(id),
    output: 'files', produces: info.output && info.output !== 'files' ? undefined : ['pdf'], ...info,
    run: async ctx => reader ? (await import('./pdf/reader.js')).execute(id, ctx)
      : (await import('./pdf/actions.js')).execute(id, ctx),
  }
}

const tools: MobileTool[] = [
  tool('pdf.merge', {
    name: 'PDF 合并', description: '按文件顺序合成一份 PDF', icon: 'Files', minFiles: 2,
    keywords: ['merge', '拼接', 'combine'], hint: copy,
  }),
  tool('pdf.split', {
    name: 'PDF 拆分', description: '按固定页数或章节分组拆分', icon: 'Split', keywords: ['split', '分割', '分页'],
    fields: [
      select('mode', '拆分方式', [['count', '固定页数'], ['ranges', '自定义分组']]),
      { ...number('size', '每份页数', 1, 1, 400), ...when('count') },
      { key: 'groups', type: 'textarea', label: '分组页码', required: true, ...when('ranges'),
        placeholder: '1-3;4,6;7-末页', hint: '每行或每个分号分隔一份。' },
    ],
    hint: '每次最多导出 80 份。' + copy,
  }),
  tool('pdf.extract', {
    name: 'PDF 提取与重排', description: '按指定页序导出，可倒序和重复', icon: 'ListOrdered',
    keywords: ['extract', 'reorder', '排序', '抽页'], hint: copy,
    fields: [{ ...requiredPages, label: '新页序', hint: '例如 3,1,2,2 会导出四页，其中第 2 页出现两次。' }],
  }),
  tool('pdf.delete', {
    name: 'PDF 删除页面', description: '排除指定页面并导出副本', icon: 'FileMinus2', keywords: ['delete', '删页'],
    fields: [requiredPages], hint: copy,
  }),
  tool('pdf.rotate', {
    name: 'PDF 旋转', description: '旋转部分或全部页面', icon: 'RotateCw', keywords: ['rotate', '方向'],
    fields: [pages, select('angle', '附加旋转角度', [['90', '顺时针 90°'], ['180', '旋转 180°'], ['270', '逆时针 90°']])],
  }),
  tool('pdf.toImages', {
    name: 'PDF 转图片', description: '逐页导出 PNG、JPEG 或 WebP', icon: 'FileImage',
    fields: [pages, select('format','图片格式',[['png','PNG · 无损'],['jpg','JPEG'],['webp','WebP']]),
      number('dpi','渲染精度 (DPI)',120,36,240),
      { ...number('quality','图片质量 (%)',90,20,100), showIf:{key:'format', value:['jpg','webp']} }],
    keywords:['pdf to image','渲染','jpg','png','webp'], produces:['png','jpg','webp'],
    hint: '每页最多 800 万像素，每批最多 80 张。遇到大幅页面请降低 DPI。建议使用 WebView 125 及以上版本。',
  }),
  tool('pdf.images', {
    name: 'PDF 提取图片', description: '按原始像素导出页面内嵌位图', icon: 'ImageDown',
    fields: [pages, number('minSize', '最短边至少 (px)', 1, 1, 5000)],
    keywords: ['extract images', '图片提取', '位图', 'png'], produces: ['png'],
    hint: '每批最多 80 页、80 张 PNG，单图最多 600 万像素。同页重复引用只提取一次。矢量图和独立遮罩请用「PDF 转图片」。',
  }),
  tool('pdf.text', {
    name:'PDF 提取文字', description:'将可选文字导出为 UTF-8 文本', icon:'TextSelect',
    fields:[pages, checkbox('pageBreak','保留分页符')], keywords:['extract','txt','文本','复制'], produces:['txt'],
    hint:'可提取文字层，支持指定页码。仅有扫描图像的文件请使用桌面版 OCR。',
  }),
  tool('pdf.compare', {
    name:'PDF 文字对比', description:'对照两个版本，逐行标记文字增删', icon:'FileDiff',
    fields:[pages, checkbox('ignoreWhitespace','忽略每行首尾空格',true)],
    keywords:['compare','文本','diff','差异','比较'], output:'diff', minFiles:2, maxFiles:2,
    hint:'第一份为原版，第二份为新版。仅比较可提取的文字，扫描件和图像变化请使用「PDF 视觉对比」。',
  }),
  tool('pdf.visual', {
    name: 'PDF 视觉对比', description: '逐页标出扫描件、文字和图形的变化', icon: 'ScanSearch',
    fields: [pages, select('layout', '图片布局', [['overlay', '仅差异图'], ['side', '原版、新版与差异并排']]),
      number('dpi', '对比精度 (DPI)', 72, 36, 144), number('threshold', '像素差异阈值 (%)', 8, 0, 60)],
    keywords: ['visual diff', '图像', '比较', '像素', '扫描件'], minFiles: 2, maxFiles: 2, produces: ['png'],
    hint: '先选原版，再选新版。按页码从左上角对齐，红色表示原版较深，青色表示新版较深。阈值越小越敏感。每批最多 32 页，两份合计不超过 24 MiB。',
  }),
  tool('pdf.fromImages', {
    name: '图片转 PDF', description: '把相册照片按顺序排成多页文档', icon: 'Images',
    extensions: ['jpg', 'jpeg', 'png', 'webp'], maxFiles: 24, keywords: ['image', '照片', '扫描', '图册'],
    fields: [
      select('paper', '纸张尺寸', [['a4', 'A4 · 自动横竖'], ['letter', 'Letter · 自动横竖'], ['fit', '适应原图比例']]),
      { ...number('margin', '页边距 (pt)', 18, 0, 120), showIf: { key: 'paper', value: ['a4', 'letter'] } },
      select('longEdge', '图片最长边', [['1920', '1920 px'], ['1280', '1280 px'], ['2560', '2560 px']]),
      number('quality', 'JPEG 质量 (%)', 85, 30, 96),
    ],
    hint: '每张一页，透明处使用白底。支持 JPEG、PNG 和 WebP，单张最多 2400 万像素。',
  }),
  tool('pdf.compress', {
    name: 'PDF 压缩', description: '优化内部数据流，保留文字与页面', icon: 'FileArchive',
    fields: [checkbox('onlySmaller', '体积未减小时输出原样副本', true)], keywords: ['compress', '缩小', '瘦身'],
    hint: '仅压缩结构，不降低照片分辨率。已优化的文件可能无法进一步缩小。',
  }),
  tool('pdf.number', {
    name: 'PDF 添加页码', description: '自定义编号、起始页与位置', icon: 'Hash', keywords: ['number', '编号', '页脚'],
    fields: [
      pages, { ...textField('format', '编号格式', '{n} / {total}'), hint: '{n} 按选中顺序递增，{page} 原页码，{total} 总页数。' },
      number('start', '起始编号', 1, 0, 99999), position, number('size', '字号 (pt)', 11, 5, 96), color,
    ],
    hint: '纯英文和数字使用 PDF 标准字体，中文按设备字体绘成透明图层。',
  }),
  tool('pdf.watermark', {
    name: 'PDF 添加水印', description: '居中或平铺半透明文字', icon: 'Stamp', keywords: ['watermark', '印章'],
    fields: [
      { ...textField('watermark', '水印文字'), placeholder: '例如 仅供内部使用' },
      select('layout', '布局', [['center', '居中'], ['grid', '平铺 · 每页 6 处'], ['dense', '密集平铺 · 每页 15 处']]),
      pages, number('size', '最大字号 (pt)', 46, 5, 180),
      number('opacity', '不透明度 (%)', 24, 1, 100), number('tilt', '倾斜角度 (°)', 32, -90, 90), color,
    ],
    hint: '水印使用本机字体。请核对中文和特殊符号的显示效果。',
  }),
  tool('pdf.info', {
    name: 'PDF 属性查看', description: '查看作者、标题、页数与文档大小', icon: 'FileSearch',
    output: 'table', keywords: ['metadata', 'info', '元数据'],
  }),
  tool('pdf.metadata', {
    name: 'PDF 元数据编辑', description: '编辑或移除文档级属性', icon: 'FilePenLine', keywords: ['metadata', '属性', '标题', '作者'],
    fields: [
      select('mode', '操作', [['edit', '编辑文档属性'], ['clear', '清除文档属性及 XMP']]),
      ...Object.entries({ title: '标题', author: '作者', subject: '主题', keywords: '关键词' }).map(([key,label]): Field =>
        ({ ...textField(key, label, '', false), placeholder: key === 'keywords' ? '多个关键词用逗号分隔' : '保留原值', ...when('edit') })),
      { ...checkbox('removeXmp', '同时移除旧 XMP 属性'), ...when('edit') },
    ],
    hint: '清除仅处理文档级 Info 和 XMP，不会清理正文、附件或批注里的个人信息。',
  }),
]
export default tools
