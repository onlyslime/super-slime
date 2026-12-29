import { checkbox, number } from '../../src/shared/fields.js'
import type { MobileContext, MobileTool } from '../plugin.js'
import { batch, turn } from './files/shared.js'
import { choose, hasPicker } from './folder/native.js'
import { fromZip } from './folder/listing.js'
import { space, tree } from './folder/report.js'

// The build scanner sees the Android registry. Browser-only users get the same
// reports for one selected ZIP, never a request for access to their file system.
const native = typeof window === 'undefined' || hasPicker()
const input = { extensions: ['zip'], minFiles: native ? 0 : 1, maxFiles: 1 }
const fields = [
  number('depth', '最大层级', 4, 1, 8),
  number('limit', '最多检查条目', 1000, 1, 1000),
]
const hint = (native
  ? '不选文件直接执行，可选择系统本机存储中的子目录。只查询目录信息，最多 128 个目录、12 秒。添加 ZIP 后仅分析压缩包。'
  : '请选择一份 ZIP，浏览器只分析压缩包内目录。') +
  'ZIP 最多 32 MB、128 条记录、64 个文件。仅查看目录和标称大小，不展开文件。'

async function inspect(ctx: MobileContext, asTree: boolean) {
  const zip = ctx.files.length > 0
  const listing = zip ? await fromZip(ctx) : await choose(ctx)
  ctx.progress(.9, asTree ? '整理目录树' : '统计已知大小')
  await turn(ctx.signal)
  return asTree ? tree(listing, zip, ctx.options) : space(listing, zip)
}

const tools: MobileTool[] = [
  batch({
    ...input, id: 'file.space', name: '文件夹空间分析', icon: 'ChartPie', output: 'table',
    description: native ? '统计所选本机目录或 ZIP 的一级目录大小与文件数' : '统计 ZIP 内一级目录大小与文件数',
    keywords: ['占用', '目录统计', 'ZIP', '大小', '磁盘', 'space', 'folder'],
    fields, hint: hint + ' 未知大小单列，占比按已知字节计算。',
    run: ctx => inspect(ctx, false),
  }, 32),
  {
    ...batch({
      ...input, id: 'file.tree', name: '目录树生成', icon: 'FolderTree',
      description: native ? '为所选本机目录或 ZIP 生成可复制的文字目录树' : '为一份 ZIP 生成可复制的文字目录树',
      keywords: ['目录结构', '目录清单', 'ZIP', '树形', 'tree'],
      fields: [...fields, checkbox('folders', '仅显示文件夹'),
        { ...checkbox('sizes', '附加文件大小'), showIf: { key: 'folders', value: false } }],
      hint, run: ctx => inspect(ctx, true),
    }, 32), output: 'text',
  },
]
export default tools
