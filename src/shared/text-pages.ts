/** Index offsets only. Text and line endings are never rewritten for preview. */
export const previewLines=4000,previewUnits=49152

export function textPages(text:string):number[]{
  const offsets=[0]
  if(text.length<=previewLines)return offsets
  let clusters:Intl.Segments|undefined
  const boundary=(start:number,at:number)=>{
    // Long unbroken lines need a character limit as well as a line limit.
    // Use the browser's Unicode tables, shared by WebView2 and Android.
    if(typeof Intl.Segmenter==='function'){
      clusters??=new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(text)
      const cluster=clusters.containing(at)
      if(cluster&&cluster.index>start)return cluster.index
      // A pathological combining sequence can be bigger than the whole page.
      // Still limit the DOM size, without ever bisecting a surrogate pair.
    }
    const c=text.charCodeAt(at)
    if(c>=0xdc00&&c<=0xdfff&&text.charCodeAt(at-1)>=0xd800&&text.charCodeAt(at-1)<=0xdbff)return at-1
    if(c===10&&text.charCodeAt(at-1)===13)return at-1
    return at
  }
  let start=0
  for(;;){
    let cursor=start,lineEnd=start,lines=0
    const end=Math.min(start+previewUnits,text.length)
    while(cursor<end&&lines<previewLines){
      const code=text.charCodeAt(cursor++)
      if(code===13&&text.charCodeAt(cursor)===10){
        if(cursor===end){cursor--;break}
        cursor++
      }else if(code!==10&&code!==13&&code!==0x2028&&code!==0x2029)continue
      lines++
      lineEnd=cursor
    }
    if(cursor>=text.length)break
    start=lineEnd>start?lineEnd:boundary(start,cursor)
    offsets.push(start)
  }
  return offsets
}
