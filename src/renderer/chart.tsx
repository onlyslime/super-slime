import {useEffect, useRef, useState} from 'react'
import {init,use,type ECharts} from 'echarts/core'
import {LineChart,BarChart,ScatterChart} from 'echarts/charts'
import {GridComponent,LegendComponent,TooltipComponent,DataZoomComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
import {Download} from 'lucide-react'
import {call,choose,fileName,message} from './bridge.js'
import type {Result} from '../shared/plugin.js'
import type {Box} from './workspace.js'

use([LineChart,BarChart,ScatterChart,GridComponent,LegendComponent,TooltipComponent,DataZoomComponent,CanvasRenderer])

type Chart=NonNullable<Result['chart']>
export default function Plot({chart,notify,live=false,xLabel='X'}:{chart:Chart;notify:Box['notify'];live?:boolean;xLabel?:string}) {
  const el=useRef<HTMLDivElement>(null)
  const graph=useRef<ECharts>(undefined)
  const [theme,setTheme]=useState(0)
  const [error,setError]=useState('')
  useEffect(()=>{
    const node=el.current!
    const c=graph.current=init(node,null,{renderer:'canvas'})
    const resize=new ResizeObserver(()=>{if(node.clientWidth)c.resize()})
    resize.observe(node)
    const mo=new MutationObserver(()=>setTheme(n=>n+1))
    mo.observe(document.documentElement,{attributeFilter:['data-theme','data-scene']})
    return()=>{resize.disconnect();mo.disconnect();c.dispose();graph.current=undefined}
  },[])
  useEffect(()=>{
    const g=graph.current
    if(!g)return
    const css=getComputedStyle(document.documentElement)
    const color=(key:string)=>css.getPropertyValue('--'+key).trim()
    const zoom=!live&&chart.labels.length>48
    const line=chart.type==='line'
    const numeric=chart.type==='scatter'&&chart.labels.every(s=>s.trim()!==''&&Number.isFinite(Number(s)))
    const axis={
      axisLine:{lineStyle:{color:color('border')},onZero:false},axisTick:{show:false},
      axisLabel:{color:color('muted'),fontSize:11,hideOverlap:true},
      splitLine:{lineStyle:{color:color('line')}}
    }
    try{
      g.setOption({
        animation:false,backgroundColor:color('surface'),textStyle:{fontFamily:'Segoe UI, Microsoft YaHei UI',color:color('dim')},
        color:[color('accent'),'#468f8b','#c48642','#8582be','#b36862','#6690b8','#718957','#cb6597'],
        legend:{type:'scroll',top:4,left:10,right:10,textStyle:{color:color('text'),width:120,overflow:'truncate'},icon:'roundRect',itemWidth:13,itemHeight:6,pageTextStyle:{color:color('dim')}},
        grid:{left:9,right:15,top:48,bottom:zoom?49:15,outerBoundsMode:'same',outerBoundsContain:'axisLabel',containLabel:true},
        tooltip:{trigger:chart.type==='scatter'?'item':'axis',renderMode:'richText',confine:true,backgroundColor:color('surface'),textStyle:{color:color('text')},borderColor:color('line')},
        xAxis:{...axis,type:numeric?'value':'category',data:numeric?undefined:chart.labels,boundaryGap:!line,
          axisLabel:{...axis.axisLabel,width:80,overflow:'truncate',interval:live?Math.max(0,Math.floor(chart.labels.length/4)):undefined}},
        yAxis:{...axis,type:'value',min:live?0:undefined,max:live?100:undefined,axisLabel:{...axis.axisLabel,formatter:live?'{value}%':undefined}},
        dataZoom:zoom?[{type:'slider',height:18,bottom:6,showDetail:false,brushSelect:false,borderColor:color('line'),fillerColor:color('accent-bg'),dataBackground:{lineStyle:{color:color('accent')}}},{type:'inside',zoomOnMouseWheel:'ctrl',moveOnMouseMove:'shift'}]:[],
        series:chart.series.map(s=>({
          type:chart.type,name:s.name,data:numeric?s.values.map((v,i)=>[Number(chart.labels[i]),v]):s.values,
          symbolSize:chart.type==='scatter'?7:4,showSymbol:line&&chart.labels.length<25&&!live,clip:true,
          barMaxWidth:45,itemStyle:chart.type==='bar'?{borderRadius:[4,4,0,0]}:undefined,
          lineStyle:{width:2},areaStyle:live?{opacity:0.06}:undefined
        }))
      },{notMerge:!live})
      setError('')
    }catch(e){setError(message(e))}
  },[chart,theme,live])
  const save=async()=>{
    const [folder]=await choose([],false,true)
    const c=graph.current
    if(!folder||!c||c.isDisposed())return
    const data=c.getDataURL({type:'png',pixelRatio:2})
    const path=await call<string>('exportImage',{folder,data})
    notify('已保存 '+fileName(path))
  }
  return <div className="visual-chart">
    <div className="plot" ref={el} aria-label={xLabel+' · '+chart.series.map(s=>s.name).join('、')} role="img"/>
    {error?<p className="inline-error">{error}</p>:<div className="chart-meta"><small>{chart.labels.length} 个采样点 · {chart.series.length} 组数据</small><button className="small-link" onClick={save}><Download size={14}/>导出 PNG</button></div>}
  </div>
}
