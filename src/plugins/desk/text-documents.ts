import type { TextTool } from './portable.js'
import { checkbox, select } from '../../shared/fields.js'

export const encodings = [['utf8','UTF-8'],['utf8bom','UTF-8（带 BOM）'],['gb18030','GB18030 / GBK'],['big5','Big5'],['utf16le','UTF-16 LE'],['utf16be','UTF-16 BE'],['shift_jis','Shift JIS'],['windows1252','Windows-1252']]
export const sources = [['auto','自动识别'], ...encodings]
export const plain = ['txt','csv','tsv','srt','vtt','md','markdown','jsonl','ndjson','json','yaml','yml','log','ini','xml','html','css','tex','bib','js','ts','py','sql','conf','toml']

function statistics(text: string) {
  if (!text) throw new Error('请输入需要统计的文本')
  const count = (re: RegExp) => {
    let n = 0
    while (re.exec(text)) n++
    return n
  }
  const han = count(/\p{Script=Han}/gu)
  const words = count(/\p{Script=Latin}[\p{Script=Latin}\p{M}]*(?:['’\-]\p{Script=Latin}[\p{Script=Latin}\p{M}]*)*/gu)
  let points = 0
  for (const _ of text) points++
  const whitespace = count(/\s/gu)
  const lines = count(/\r\n?|\n|\u2028|\u2029/g) + 1
  const rows: [string, number][] = [
    ['汉字', han], ['拉丁字母单词', words], ['字符（含空白，按码点）', points],
    ['字符（不含空白）', points - whitespace], ['行数', lines], ['UTF-8 字节', new TextEncoder().encode(text).length],
  ]
  return {table:{columns:['项目','数量'],rows},summary:han+' 个汉字 · '+words+' 个单词'}
}

export const markdown: TextTool = {
  id:'document.markdown',name:'Markdown 编辑器',description:'实时预览排版、代码块和表格',category:'document',input:'text',output:'markdown',icon:'NotebookPen',
  keywords:['md','markdown','编辑器','preview','排版'],placeholder:'在此输入 Markdown，右侧实时预览',
  sample:'# 我的笔记\n\n在 **super-slime** 里离线编辑。\n\n- [x] 整理素材\n- [ ] 完成初稿\n\n| 项目 | 进度 |\n| --- | --- |\n| 文档 | 80% |',
  run({text}) {
    if (!text.trim()) throw new Error('请输入 Markdown 文本')
    return {markdown:text,text}
  }
}

export const diff: TextTool = {
  id:'document.diff',name:'文本差异比较',description:'逐行或逐字标出增加和删除的内容',category:'document',input:'text',output:'diff',icon:'GitCompareArrows',
  keywords:['文本对比','diff','比较','compare','开发'],placeholder:'原始文本',sample:'第一行\n第二行\n共同内容',
  fields:[{type:'textarea',key:'other',label:'新文本',placeholder:'粘贴要比较的新文本'},select('mode','比较方式',[['line','逐行'],['char','逐字']]),checkbox('whitespace','逐行比较时忽略首尾空格'),checkbox('normalizeEol','统一换行符再比较')],
  async run({text,options:o}) {
    let other=String(o.other??'')
    if(!text&&!other) throw new Error('请至少填写一侧文本')
    if(text.length+other.length>2_000_000) throw new Error('比较文本总长度请控制在 200 万字符以内')
    if (o.normalizeEol) {
      text = text.replace(/\r\n?/g,'\n')
      other = other.replace(/\r\n?/g,'\n')
    }
    const {diffChars,diffLines}=await import('./comparison.js')
    const limits = { timeout: 3000, maxEditLength: 6000 }
    const parts=o.mode==='line'?diffLines(text,other,{ignoreWhitespace:!!o.whitespace,...limits}):diffChars(text,other,limits)
    if(!parts) throw new Error('差异过大，建议缩小范围或改用逐行比较')
    return {diff:parts.map(x=>({kind:x.added?'add':x.removed?'remove':'same',value:x.value})),summary:parts.every(p=>!p.added&&!p.removed)?'两段文本一致':'增加 '+parts.filter(p=>p.added).length+' 处，删除 '+parts.filter(p=>p.removed).length+' 处'}
  }
}

export const count: TextTool = {
  id:'document.count',name:'字数统计',description:'统计汉字、单词、行数和字符数',category:'document',input:'text',output:'table',icon:'WholeWord',
  keywords:['word count','统计字数','字数','字符'],sample:'Hello super-slime!\n你好，世界。🌿',
  hint:'字数按 Unicode 码点统计，行末的换行符另算一行。英文缩写和连字号单词按一个单词计。',
  run:({text})=>statistics(text)
}
