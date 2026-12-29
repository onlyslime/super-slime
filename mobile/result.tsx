import {TextResult,ComparedText} from '../src/shared/paged-text.js'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Download,Copy,ArrowRight,ChartColumn} from 'lucide-react'
import {marked} from 'marked'
import Formula from '../src/renderer/formula.js'
import DOMPurify from 'dompurify'
import type {Result} from '../src/shared/plugin.js'
import type {MobileTool,MobileResult,MobileOutput} from './plugin.js'
import {size,save,copyText,message,tabulate} from './io.js'
import {matches} from './model.js'
import type {init} from 'echarts'

function Markup({text}:{text:string}){
  const html=useMemo(()=>{
    if(text.length>100000)return '<p>内容较长，已暂停预览。可保存完整原文。</p>'
    try{
      return DOMPurify.sanitize(marked.parse(text,{async:false,gfm:true}),{USE_PROFILES:{html:true},FORBID_TAGS:['style','img','video','audio','iframe','form','input','button','object','select','textarea','link','meta','base','source'],FORBID_ATTR:['href','id','src','name','class','style','action','target']})
    }catch{return '<p>无法预览，请检查输入格式。</p>'}
  },[text])
  return <div className="markdown selectable" dangerouslySetInnerHTML={{__html:html}}/>
}
function Chart({chart,download}:{chart:NonNullable<Result['chart']>;download:(file:MobileOutput)=>void}){
  const node=useRef<HTMLDivElement>(null)
  const chartRef=useRef<ReturnType<typeof init>|null>(null)
  const [error,setError]=useState('')
  useEffect(()=>{
    let alive=true
    let resize:ResizeObserver|undefined
    import('echarts').then(lib=>{
      if(!alive||!node.current)return
      const el=node.current
      const css=getComputedStyle(el)
      const get=(key:string)=>css.getPropertyValue('--'+key).trim()
      const instance=chartRef.current=lib.init(el,undefined,{renderer:'canvas',devicePixelRatio:Math.min(3,window.devicePixelRatio||1)})
      const numeric=chart.type==='scatter'&&chart.labels.every(s=>s.trim()&&Number.isFinite(Number(s)))
      const zoom=chart.labels.length>34
      const axis={axisTick:{show:false},axisLine:{lineStyle:{color:get('line')},onZero:false},axisLabel:{color:get('muted'),hideOverlap:true,fontSize:10},splitLine:{lineStyle:{color:get('line')}}}
      instance.setOption({
        animation:false,backgroundColor:get('surface'),color:[get('accent'),'#33998f','#d88e4b','#8785c9','#bc6560','#5e9bbf'],
        grid:{top:44,left:40,right:14,bottom:zoom?65:32},textStyle:{color:get('muted')},
        legend:{type:'scroll',textStyle:{color:get('text'),overflow:'truncate',width:90},top:5,icon:'roundRect',itemWidth:12,itemHeight:6},
        tooltip:{trigger:'axis',renderMode:'richText',confine:true},
        dataZoom:zoom?[{type:'slider',height:18,showDetail:false,bottom:6}]:[],
        xAxis:{...axis,type:numeric?'value':'category',data:numeric?undefined:chart.labels,boundaryGap:chart.type!=='line'},
        yAxis:{...axis,type:'value'},
        series:chart.series.map(s=>({type:chart.type,name:s.name,data:numeric?s.values.map((v,i)=>[+chart.labels[i],v]):s.values,showSymbol:chart.labels.length<16,symbolSize:5}))
      })
      resize=new ResizeObserver(()=>{if(el.clientWidth)instance.resize()})
      resize.observe(el)
    }).catch(e=>{if(alive)setError(message(e))})
    return()=>{alive=false;resize?.disconnect();chartRef.current?.dispose();chartRef.current=null}
  },[chart])
  const png=()=>{
    const canvas=chartRef.current?.renderToCanvas({pixelRatio:2})
    canvas?.toBlob(blob=>{if(blob)download({name:'图表.png',blob})},'image/png')
  }
  return <><div ref={node} className="chart" role="img" aria-label="图表"/>{error?<p className="error">{error}</p>:<button className="secondary full" onClick={png}><Download size={16}/>保存图表 PNG</button>}</>
}
export function Results({result:r,tool,notify,continueWith}:{result:MobileResult;tool:MobileTool;notify:(s:string)=>void;continueWith:(files:File[])=>void}){
  const [saving,setSaving]=useState(false)
  const [limit,setLimit]=useState(50)
  const table=useMemo(()=>r.table??(r.chart?{columns:['x',...r.chart.series.map(s=>s.name)],rows:r.chart.labels.map((label,i)=>[label,...r.chart!.series.map(s=>s.values[i])])}:undefined),[r])
  const text=useMemo(()=>r.text??r.markdown??(table?tabulate(table):r.diff?.map(d=>(d.kind==='remove'?'- ':d.kind==='add'?'+ ':'  ')+d.value).join('')),[r,table])
  const download=async(file:MobileOutput)=>{
    if(saving)return
    setSaving(true)
    try{notify(await save(file))}catch(e){notify(message(e))}finally{setSaving(false)}
  }
  const exportText=()=>{
    const csv=!!table&&!r.text
    const ext=csv?'csv':r.latex?'tex':r.markdown?'md':tool.id==='dev.json'?'json':tool.id==='dev.sql'?'sql':'txt'
    void download({name:tool.name+'.'+ext,blob:new Blob([csv?'\ufeff'+tabulate(table!,true):text||''],{type:csv?'text/csv':'text/plain'})})
  }
  const next=()=>continueWith(r.outputs!.map(o=>new File([o.blob],o.name,{type:o.blob.type})))
  return <section className="panel result">
    <div className="line"><h3>处理结果</h3><span className="space"/>
      {text&&<><button className="icon" aria-label="复制结果" onClick={()=>copyText(text).then(()=>notify('已复制')).catch(e=>notify(message(e)))}><Copy size={17}/></button>
      <button className="icon" aria-label="保存文本" onClick={exportText} disabled={saving}><Download size={18}/></button></>}
    </div>
    {r.summary&&<p className="hint">{r.summary}</p>}
    {r.image&&/^data:image\/(png|gif|jpeg|webp);base64,/.test(r.image)&&<img className="preview" alt="预览" src={r.image}/>}
    {r.latex&&<Formula className="math-view selectable" markup={r.formulaMarkup}/>}
    {r.chart&&<Chart chart={r.chart} download={download}/>}
    {r.markdown&&<Markup text={r.markdown}/>}
    {r.diff&&<ComparedText className="selectable diff" diff={r.diff}/>}
    {r.table&&<><div className="table-scroll selectable"><table><thead><tr>{r.table.columns.map((c,i)=><th key={i}>{c}</th>)}</tr></thead><tbody>{r.table.rows.slice(0,limit).map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{String(v??'')}</td>)}</tr>)}</tbody></table></div>
      {r.table.rows.length>limit&&<button className="link" onClick={()=>setLimit(n=>n+100)}>展开更多 · {limit} / {r.table.rows.length}</button>}</>}
    {r.text!==undefined&&!r.markdown&&<TextResult className="selectable out" text={r.text}/>}
    {!!r.outputs?.length&&<>
      {r.outputs.map((f,i)=><button className="file-item download" key={i} disabled={saving} aria-label={'保存 '+f.name} onClick={()=>download(f)}><span><b>{f.name}</b><small>{size(f.blob.size)}</small></span><Download size={18}/></button>)}
      <button className="secondary full continue" onClick={next}>继续处理这些文件<ArrowRight size={16}/></button>
    </>}
  </section>
}
