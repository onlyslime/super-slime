import {useLayoutEffect,useRef,useState} from 'react'
import {Download,Upload} from 'lucide-react'
import {exportPreferences,readPreferences,reviewPreferences,type Incoming,type PortablePreferences,type TransferState} from './preference-file.js'

type Props={
  platform:Incoming['platform']
  tools:readonly {id:string;name:string}[]
  state:TransferState
  apply:(changes:Partial<PortablePreferences>)=>void
  save:(text:string)=>Promise<{message:string;folder?:string}>
  open?:(folder:string)=>Promise<unknown>
}

export function PreferenceTransfer({platform,tools,state,apply,save,open}:Props){
  const [busy,setBusy]=useState(false)
  const [receipt,show]=useState<{message:string;folder?:string;error?:boolean}>()
  const [incoming,preview]=useState<Incoming>()
  const [stars,includeStars]=useState(true)
  const [look,includeLook]=useState(false)
  const input=useRef<HTMLInputElement>(null)
  const opener=useRef<HTMLButtonElement>(null)
  const check=useRef<HTMLDivElement>(null)
  const phone=platform==='android'
  const review=incoming&&reviewPreferences(incoming,state,tools)
  const patch=review?.merge(stars,look)
  useLayoutEffect(()=>{
    if(!incoming)return
    check.current?.focus({preventScroll:true})
    check.current?.scrollIntoView({block:'nearest'})
  },[incoming])
  const finish=()=>{
    preview(undefined)
    requestAnimationFrame(()=>opener.current?.focus({preventScroll:true}))
  }
  async function transfer(file?:File){
    if(busy)return
    setBusy(true);show(undefined)
    try{
      if(!file){show(await save(exportPreferences(state,tools,platform)));return}
      const value=await readPreferences(file)
      const summary=reviewPreferences(value,state,tools)
      includeStars(true)
      includeLook(!summary.added.length)
      preview(value)
    }catch(e){show({message:e instanceof Error?e.message:String(e),error:true})}
    finally{setBusy(false)}
  }
  return <div className="pref-transfer">
    <div className="pref-transfer-line">
      <div>
        <strong>收藏与外观</strong>
        <p>仅传递可用收藏、主题和配色</p>
      </div>
      <input hidden ref={input} type="file" accept=".json,application/json" aria-label="选择偏好 JSON"
        onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void transfer(file)}}/>
      <div className="pref-transfer-actions">
        <button ref={opener} className={phone?'link':'btn'} aria-label="导入偏好" disabled={busy||!!incoming} onClick={()=>input.current?.click()}>{!phone&&<Upload size={15}/>}导入</button>
        <button className={phone?'link':'btn'} aria-label="导出偏好" disabled={busy||!!incoming} onClick={()=>void transfer()}>{!phone&&<Download size={15}/>}导出</button>
      </div>
    </div>
    {receipt&&<div className="pref-transfer-note" role={receipt.error?'alert':'status'}>
      <span>{receipt.message}</span>
      {receipt.folder&&open&&<button className="small-link" onClick={()=>void open(receipt.folder!).catch(()=>show({message:'未能打开保存位置',error:true}))}>打开目录</button>}
    </div>}
    {incoming&&review&&patch&&<div ref={check} className="pref-review" tabIndex={-1} role="group" aria-label="核对偏好"
      onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();finish()}}}>
      <strong>来自 {incoming.platform==='windows'?'Windows':'Android'} 的偏好</strong>
      <p>保留原有收藏和顺序，跳过已隐藏或不可用的工具。</p>
      <label><input type="checkbox" checked={!!review.added.length&&stars} disabled={!review.added.length} onChange={e=>includeStars(e.target.checked)}/>
        加入 {review.added.length} 个收藏</label>
      {!!review.added.length&&<p className="pref-review-names">{review.added.map(t=>t.name).join('、')}</p>}
      {(review.kept>0||review.skipped>0)&&<p>已收藏 {review.kept} 个，跳过 {review.skipped} 个</p>}
      <label><input type="checkbox" checked={review.changesAppearance&&look} disabled={!review.changesAppearance} onChange={e=>includeLook(e.target.checked)}/>
        {{light:'浅色',dark:'深色',system:'跟随系统'}[incoming.theme]} · {incoming.palette==='classic'?'咖褐':'墨黑'}{!review.changesAppearance?'（当前外观）':''}</label>
      <div className="pref-transfer-actions">
        <button className={phone?'secondary':'btn'} onClick={finish}>取消</button>
        <button className={phone?'primary':'btn primary'} disabled={!Object.keys(patch).length} onClick={()=>{
          apply(patch);finish();show({message:'已应用所选偏好'})
        }}>应用偏好</button>
      </div>
    </div>}
  </div>
}
