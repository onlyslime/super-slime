export const clipboardModes=[
  ['plain','纯文本'],['join','合并 PDF 断行'],['clean','清理多余空格'],
  ['upper','英文大写'],['lower','英文小写'],['quote','Markdown 引用']
]
export function clipboardText(text:string,mode:string):string {
  if(text.length>2_000_000)throw new Error('请分次处理，每次最多 200 万字符')
  if(mode==='plain')return text
  if(mode==='upper')return text.toUpperCase()
  if(mode==='lower')return text.toLowerCase()
  const lines=text.split(/\r\n|\r|\n/u)
  if(mode==='quote')return lines.map(s=>'> '+s).join('\n')
  if(mode==='clean')return lines.map(s=>s.trim().replace(/[\t \u3000]+/gu,' ')).join('\n').trim()
  if(mode==='join'){
    const parts:string[]=[]
    let last='',breakBefore=false
    for(const line of lines){
      const value=line.trim()
      if(!value){breakBefore=!!last;continue}
      if(breakBefore)parts.push('\n\n')
      else if(/[a-z0-9,;:.)!?]$/i.test(last)&&/^[A-Za-z0-9(]/.test(value))parts.push(' ')
      parts.push(value)
      last=value;breakBefore=false
    }
    return parts.join('')
  }
  throw new Error('未知的文本操作')
}
