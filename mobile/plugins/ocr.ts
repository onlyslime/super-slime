import { checkbox, number, select, textField } from '../../src/shared/fields.js'
import type { MobileTool } from '../plugin.js'
import { batch } from './files/shared.js'

const ocr: MobileTool = {
  ...batch({
    id: 'pdf.ocr', icon: 'ScanText', name: 'PDF 与图片 OCR',
    description: '识别照片或扫描 PDF 中的中英文，导出 UTF-8 文本',
    keywords: ['OCR', 'tesseract', '文字识别', '图片提取文字', '图片转文字', '拍照识字', '扫描件'],
    extensions: ['pdf', 'jpg', 'jpeg', 'jfif', 'png', 'webp'], produces: ['txt'], maxFiles: 6,
    fields: [
      select('language', '识别语言', [
        ['chi_sim', '简体中文'], ['eng', '英语'], ['chi_sim+eng', '简体中文和英语'],
      ]),
      select('psm', '版面模式', [
        ['6', '单个文本块'], ['3', '自动分析版面'], ['7', '单行文字'], ['11', '稀疏文字'],
      ]),
      { ...checkbox('compact', '去除汉字之间的多余空格', true), showIf: { key: 'language', value: ['chi_sim', 'chi_sim+eng'] } },
      { ...textField('pages', 'PDF 页码范围', '', false), placeholder: '留空识别全部页', hint: '例如 1,3-5,末页，仅用于 PDF。' },
      number('dpi', 'PDF 识别精度（DPI）', 150, 96, 220),
    ],
    hint: '适合清晰、正向的印刷体。首次使用先准备引擎和所选语言包，PDF 另需阅读组件。每份最多 12 MB，每批最多 6 份、8 页，结果请核对原文。',
    run: async ctx => (await import('./ocr/run.js')).run(ctx),
  }, 32, 12),
  category: 'pdf',
}
export default [ocr]
