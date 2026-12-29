import {lazy,Suspense,useEffect,useState,useMemo} from 'react'
import {Clipboard,Copy,Download,Pause,Play,Trash2,LoaderCircle} from 'lucide-react'
import type {Box} from './workspace.js'
import {clipboardModes,clipboardText} from '../shared/clipboard.js'
import type {Result,Tool} from '../shared/plugin.js'
import {bytes,call,choose,copy,fileName,message} from './bridge.js'
import {Select} from './forms.js'
import type {sampler} from '../main/resources.js'

const Chart=lazy(()=>import('./chart.js'))
type ViewProps={box:Box;tool:Tool}
function remember(box:Box,tool:Tool){
  const recent=[tool.id,...box.settings.recent.filter(id=>id!==tool.id)].slice(0,24)
  if(box.settings.recent[0]!==tool.id)box.settingsChange({recent})
}

export function ClipboardView({box,tool}:ViewProps) {
  const [mode,setMode]=useState('plain')
  const [text,setText]=useState('')
  const result=useMemo(()=>text.length>2_000_000?'':clipboardText(text,mode),[text,mode])
  const read=async()=>{
    const value=await call<string>('native.paste')
    if(!value)return box.notify('剪贴板没有可读取的纯文本')
    if(value.length>2_000_000)return box.notify('剪贴板文本超过 200 万字符',true)
    setText(value);remember(box,tool)
  }
  const write=async()=>{
    if(!result)return
    await copy(result);remember(box,tool);box.notify('已复制为纯文本')
  }
  return <div className="work-grid">
    <div className="panel work-result">
      <div className="panel-title"><b>原始文本</b><div className="grow"/><button className="small-link" onClick={read}><Clipboard size={15}/>读取剪贴板</button>
        <button className="icon-btn" title="清空" onClick={()=>setText('')}><Trash2 size={15}/></button>
      </div>
      <textarea className="editor scratch" maxLength={2000000} value={text} spellCheck={false} onChange={e=>setText(e.target.value)} aria-label="原始文本" placeholder="点击上方读取，或在这里输入纯文本…"/>
      <p className="hint">仅在点击读取时访问剪贴板。离开工具即清空本页内容，不写入任务历史。只有点击复制才会更新系统剪贴板。</p>
    </div>
    <div className="panel work-result">
      <div className="panel-title"><b>整理结果</b><div className="grow"/>
        <Select label="文本操作" value={mode} change={setMode} options={clipboardModes.map(([value,label])=>({value,label}))}/>
      </div>
      <textarea className="editor scratch" value={result} aria-label="整理结果" readOnly placeholder="处理后的纯文本将显示在这里"/>
      <div className="chart-meta"><small>{result.length.toLocaleString()} 字符</small><button disabled={!result} className="btn primary" onClick={write}><Copy size={15}/>复制为纯文本</button></div>
    </div>
  </div>
}

type Sample=ReturnType<ReturnType<typeof sampler>>&{time:string;memory:number}
export function MonitorView({box,tool}:ViewProps) {
  const [data,setData]=useState<Sample[]>([])
  const [paused,pause]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{remember(box,tool)},[])
  useEffect(()=>{
    if(paused)return
    let alive=true,handle=0
    async function read(){
      try {
        if(!document.hidden){
          const s=await call<ReturnType<ReturnType<typeof sampler>>>('resources')
          if(!alive)return
          const point:Sample={...s,time:new Date().toLocaleTimeString('zh-CN',{hour12:false}),memory:Math.round(100*(1-s.free/s.total))}
          setData(d=>[...d.slice(-59),point]);setError('')
        }
      }catch(e){if(alive){setError(message(e));if(!box.runtime)pause(true)}}
      if(alive)handle=window.setTimeout(read,1000)
    }
    void read()
    return ()=>{alive=false;clearTimeout(handle)}
  },[paused])
  const chart=useMemo<NonNullable<Result['chart']>>(()=>({
    type:'line',labels:data.map(s=>s.time),
    series:[{name:'处理器',values:data.map(s=>s.cpu)},{name:'内存',values:data.map(s=>s.memory)}]
  }),[data])
  const save=async()=>{
    const [folder]=await choose([],false,true)
    if(!folder)return
    const text=['本地时间,CPU (%),内存 (%),可用字节,总字节',...data.map(s=>[s.time,s.cpu,s.memory,s.free,s.total].join(','))].join('\r\n')
    const path=await call<string>('exportText',{folder,text,ext:'csv'})
    box.notify('已保存 '+fileName(path))
  }
  const latest=data.at(-1)
  return <div className="panel performance">
    {box.installation?.id==='runtime'&&<div className="panel download-status"><span>正在准备</span><progress value={box.installation.progress} max={1}/><button className="small-link" onClick={()=>call('engine.cancel')}>取消</button></div>}
    <div className="panel-title"><b>{paused?'采样已暂停':'实时用量'}</b><div className="grow"/>
      <button className="btn" onClick={()=>pause(!paused)}>{paused?<Play size={15}/>:<Pause size={15}/>}{paused?'继续采样':'暂停采样'}</button>
      <button className="btn" onClick={save} disabled={!latest}><Download size={15}/>导出 CSV</button>
    </div>
    {error&&<p className="inline-error">{error}</p>}
    {latest&&<>
      <div className="meters">
        <article><span>处理器</span><strong>{latest.cpu}%</strong><small>{latest.model.trim()} · {latest.cores} 个逻辑处理器</small></article>
        <article><span>物理内存</span><strong>{latest.memory}%</strong><small>{bytes(latest.free)} 可用 · 共 {bytes(latest.total)}</small></article>
      </div>
      <Suspense fallback={<LoaderCircle className="spin" size={18}/>}><Chart chart={chart} live notify={box.notify} xLabel="时间"/></Suspense>
    </>}
    <small>每秒采样一次，最多保留 60 个点。离开此页面停止采样，数据只保留在当前窗口。</small>
  </div>
}
