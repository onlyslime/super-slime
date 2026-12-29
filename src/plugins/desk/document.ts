import type { Plugin } from '../../shared/plugin.js'
import { batch } from './encoding.js'
import { checkbox, select, textField } from '../../shared/fields.js'
import { count, diff, encodings, markdown, plain, sources } from './text-documents.js'

export const documentTools: Plugin[] = [
  markdown,
  diff,
  {
    id:'document.encoding',name:'文本编码转换',description:'批量转换 UTF-8、GBK 和其他编码',category:'document',input:'files',extensions:plain,output:'files',icon:'FileType2',keywords:['gbk','utf8','ansi','encoding','转码'],
    fields:[select('from','原始编码',sources),select('to','目标编码',encodings)],hint:'自动模式先识别 BOM，再尝试 UTF-8 和 GB18030。其他编码请手选。无法无损写入时停止。',run:ctx=>batch(ctx)
  },
  {
    id:'document.replace',name:'批量查找替换',description:'替换多个文本文件中的指定内容',category:'document',input:'files',extensions:plain,output:'files',icon:'ReplaceAll',keywords:['replace','批量替换','find'],
    fields:[textField('find','查找内容'),textField('replacement','替换为','',false),select('from','文件编码',sources),checkbox('ignoreCase','忽略大小写')],
    hint:'按字面内容匹配，替换内容留空表示删除匹配项。保留原编码和 BOM。其他编码请手选。',run:ctx=>batch(ctx,true)
  },
  count,
]
