import {useMemo} from 'react'
import DOMPurify from 'dompurify'

// Only consume the engine's HTML for the formula output. Keep the MathML accessibility
// tree and KaTeX's local geometry. External content, links and foreign HTML are excluded.
export default function Formula({markup,className='math-preview'}:{markup?:string;className?:string}) {
  const html=useMemo(()=>markup&&DOMPurify.sanitize(markup,{
    USE_PROFILES:{html:true,svg:true,mathMl:true},
    FORBID_TAGS:['script','style','a','iframe','object','form','input','button','select','textarea',
      'img','video','audio','source','link','meta','base','foreignobject','image','use','annotation-xml'],
    FORBID_ATTR:['href','xlink:href','src','srcset','action','id','name','target'],
    ALLOW_DATA_ATTR:false
  }),[markup])
  return html?<div className={className} dangerouslySetInnerHTML={{__html:html}}/>:
    <p className="inline-error">公式排版失败，请检查表达式。</p>
}
