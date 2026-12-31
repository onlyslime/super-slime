import {PreferenceTransfer} from '../shared/preference-transfer.js'
import {Modal} from './modal.js'
import { useState, useEffect, useMemo, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleHelp, CircleX, ClipboardCheck, Copy, Download, FileCog, FolderOpen, History, Info, ListTodo, Monitor, Moon, PackageCheck, RefreshCcw, RotateCw, Search, SlidersHorizontal, Square, Star, Sun, Trash2, Workflow, X, XCircle } from 'lucide-react'
import type {FeatureState,PreviousModules} from '../shared/modules.js'
import type { Engine, Settings, Task } from '../shared/types.js'
import { active } from '../shared/types.js'
import { call, copy, choose, bytes, openFolder, message } from './bridge.js'
import { categories, Emblem, PageHead, Section, State, useSearch } from './catalog.js'
import { TaskResult, type Box } from './workspace.js'
import { Select, Switch } from './forms.js'
import { dependencies } from '../shared/dependencies.js'

export function TasksPage({box,refresh,editInput}:{box:Box;refresh:(tasks:Task[])=>void;editInput:(task:Task)=>Promise<void>}) {
  const [expanded,setExpanded]=useState('')
  const [filter,setFilter]=useState('all')
  const [clearing,setClearing]=useState<string[]>([])
  const [loading,setLoading]=useState(false)
  const repeat=async(t:Task)=>{
    setLoading(true)
    try{
      const id=await call<string>('retry',{id:t.id})
      setFilter('all');setExpanded(id)
      document.querySelector('main')?.scrollTo(0,0)
      box.notify('已加入队列')
    }catch(e){box.notify(message(e),true)}
    finally{setLoading(false)}
  }
  const completed=box.tasks.filter(t=>!active(t))
  const clear=async()=>{
    setClearing([])
    if(completed.some(t=>!clearing.includes(t.id)))return box.notify('有新任务结束，请查看结果后再清除')
    try{
      refresh(await call<Task[]>('clear'))
      setExpanded('')
      box.notify('已清除记录，文件已保留')
    }catch(e){box.notify(message(e),true)}
  }
  const names={queued:'排队中',running:'执行中',done:'已完成',cancelled:'已取消',error:'失败'}
  const tasks=box.tasks.filter(t=>filter==='all'||(filter==='active'?active(t):t.status===filter))
  return <div className="page enter">
    <PageHead title="任务">
      <button className="btn" disabled={loading||!completed.length} onClick={()=>setClearing(completed.map(t=>t.id))}><Trash2 size={15}/>清除记录</button>
    </PageHead>
    {!!clearing.length&&<Modal label="确认清除记录" close={()=>setClearing([])}>
      <h2>清除全部已结束的任务记录？</h2>
      <p>未另存的文字结果会丢失。输出文件和正在进行的任务会保留。</p>
      <div className="button-row">
        <button className="btn" onClick={()=>setClearing([])}>取消</button>
        <button className="btn danger" onClick={clear}>确认清除</button>
      </div>
    </Modal>}
    <div className="filter-tabs">{[['all','全部'],['active','进行中'],['done','已完成'],['error','失败'],['cancelled','已取消']].map(([key,title])=><button key={key} className={filter===key?'chosen':''} onClick={()=>setFilter(key)}>{title}</button>)}</div>
    {!tasks.length?<State icon={ListTodo}>暂无{filter==='all'?'':filter==='active'?'进行中':names[filter as keyof typeof names]}任务</State>:
    <div className="rows">{tasks.map(t=>{
      const tool=box.tools.find(x=>x.id===t.toolId)
      const canRepeat=tool&&!active(t)&&t.retryable&&!box.settings.disabled.includes(tool.id)&&!['system.windows','science.doi','system.clipboard'].includes(tool.id)
      const elapsed=t.started?' · '+(Math.max(0,(t.ended??Date.now())-t.started)/1000).toFixed(1)+' 秒':''
      const expandedRow=expanded===t.id
      return <article className="panel task-row" key={t.id}>
        <div className="row">
          <button className="row-heading" onClick={()=>setExpanded(expandedRow?'':t.id)} aria-expanded={expandedRow}>
            {tool&&<Emblem tool={tool}/>}<span><strong>{t.name}</strong><small>{new Date(t.created).toLocaleString('zh-CN',{hour12:false})}{elapsed}{t.inputCount?' · '+t.inputCount+' 项':''}</small></span>
          </button>
          <span className={'status '+t.status}>{names[t.status]}{active(t)?' '+Math.round(t.progress*100)+'%':''}</span>
          <div className="row-actions">
            {active(t)&&<button className="btn" onClick={()=>call('cancel',{id:t.id})}><Square size={13}/>取消</button>}
            {!!t.folder&&<button className="icon-btn" title="打开输出目录" onClick={()=>openFolder(t.folder!)}><FolderOpen size={17}/></button>}
            {canRepeat&&<>
              {(expandedRow||t.status==='error')&&<button className="btn" disabled={loading} onClick={()=>{
                setLoading(true);void editInput(t).finally(()=>setLoading(false))
              }}>修改输入</button>}
              <button className="icon-btn" disabled={loading} title="重新执行" onClick={()=>void repeat(t)}><RotateCw size={16}/></button>
            </>}
            <button className="icon-btn" title={expandedRow?'收起详情':'任务详情'} onClick={()=>setExpanded(expandedRow?'':t.id)}>{expandedRow?<ChevronDown size={18}/>:<ChevronRight size={18}/>}</button>
          </div>
        </div>
        {active(t)&&<div className="row-progress"><progress max={1} value={t.progress}/><small>{t.message}</small></div>}
        {expandedRow&&<div className="task-details">
          <TaskResult task={t} notify={box.notify} tool={tool} continueWith={box.continueWith}/>
          {!!t.logs?.length&&<details><summary>任务日志</summary><pre>{t.logs.join('\n')}</pre></details>}
        </div>}
      </article>
    })}</div>}
  </div>
}
interface Transfer {id:string;label:string;progress:number}
export function EnginePage({box,refresh,setEngines,installation,setInstallation}:{box:Box;refresh:(probe?:boolean)=>Promise<void>;setEngines:(engines:Engine[])=>void;installation?:Transfer;setInstallation:(t?:Transfer)=>void}) {
  const [busy,setBusy]=useState(false)
  const [expanded,setExpanded]=useState('')
  const [confirmation,setConfirmation]=useState<{item:Engine;remove:boolean}>()
  // When the service is dormant, scan only file metadata until an explicit check.
  useEffect(()=>{if((box.runtime||box.availableRuntime)&&!installation)void refresh().catch(e=>box.notify(message(e),true))},[])
  const [filter,setFilter]=useState('all')
  async function apply(item:Engine,remove:boolean,local?:string) {
    setConfirmation(undefined)
    setInstallation({id:item.packageId??item.id,label:remove?'正在卸载':'准备下载',progress:0})
    try{
      setEngines(await call<Engine[]>(remove?'engine.remove':'engine.install',{id:item.id,local}))
      box.notify(item.name+(remove?' 已卸载':' 安装完成'))
    } catch(e){box.notify(message(e),true)}
    finally{setInstallation(undefined)}
  }
  const local=!box.runtime
  const checked=!local||box.engines.some(item=>'localCheck' in item)
  const probe=async()=>{
    setBusy(true)
    try{await refresh(true);box.notify(local&&!box.availableRuntime?'已检查本机文件，未启动组件或下载运行环境':'组件检测完成')}
    catch(e){box.notify(message(e),true)}
    finally{setBusy(false)}
  }
  const select=async(item:Engine,clear=false)=>{
    try{
      const [file]=clear?['']:await choose([item.id==='whisper-model'?'bin':'exe'],false)
      if(!clear&&!file)return
      setEngines(await call('engine.path',{id:item.id,path:file}))
      box.notify(clear?'已恢复自动检测':'已更新组件路径')
    }catch(e){box.notify(message(e),true)}
  }
  const list=box.engines.filter(e=>filter==='all'||(filter==='missing'?checked&&(!e.path||e.error):filter==='ready'?e.path&&!e.error:e.managed))
  const valid=box.engines.filter(e=>e.path&&!e.error).length
  return <div className="page enter">
    <div className="page-head">
      <button className="icon-btn" title="返回设置" aria-label="返回设置" onClick={()=>box.navigate('settings')}><ArrowLeft size={19}/></button>
      <h1>组件</h1><div className="grow"/><small>{local?checked?'已找到 '+valid+' 项':'尚未检测':'已就绪 '+valid+' 项'}</small>
      <button className="btn" disabled={!!installation||busy} onClick={probe}><RefreshCcw size={15} className={busy?'spin':''}/>重新检测</button>
    </div>
    <div className="filter-tabs">{[['all','全部'],['ready',local?'已找到':'已就绪'],['missing',local?'未找到':'未就绪'],['managed','应用管理'],['features','工具缓存']].map(([key,label])=><button className={filter===key?'chosen':''} key={key} onClick={()=>setFilter(key)}>{label}</button>)}</div>
    {installation&&<div className="panel download-status"><span>{installation.label}</span><progress value={installation.progress} max="1"/><strong>{Math.round(installation.progress*100)}%</strong><button className="small-link" onClick={()=>call('engine.cancel')}>取消</button></div>}
    {filter==='features'?<FeatureManager box={box}/>:<>
    {!list.length&&<State icon={PackageCheck}>{checked?'没有匹配的组件':'请先重新检测'}</State>}
    <div className="rows">{list.map(item=>{
      const ok=!!item.path&&!item.error
      const expandedRow=expanded===item.id
      return <article className="panel engine" key={item.id}>
        <div className="row">
          <button className="row-heading" onClick={()=>setExpanded(expandedRow?'':item.id)}>
            <span className={'glyph '+(ok?'tone-teal':'tone-slate')}><PackageCheck size={21}/></span>
            <span><strong>{item.name}</strong><small>{item.description}</small></span>
          </button>
          <div className="engine-info"><span>{item.version||(item.path?'版本待验证':item.available)}</span>{item.size!==undefined?<small title={!local&&item.source==='managed'?'统计已安装组件目录':'仅统计入口文件大小'}>{bytes(item.size)}</small>:!item.path&&!!item.packageSize&&<small>下载 {bytes(item.packageSize)}</small>}</div>
          <span className={'status '+(ok?'done':item.error?'error':'unknown')}>{item.hasUpdate?'可更新':ok?(local?'已找到':'已就绪'):item.error?'不可用':checked?'未配置':'待检测'}</span>
          <div className="row-actions">
            {(!ok||item.hasUpdate)&&<button className="btn" disabled={!!installation} onClick={()=>setConfirmation({item,remove:false})}><Download size={14}/>{item.hasUpdate?'更新':'安装'}</button>}
            {ok&&!item.library&&<button className="btn" disabled={!!installation} onClick={()=>select(item)}>更改路径</button>}
            <button className="icon-btn" title="组件详情" onClick={()=>setExpanded(expandedRow?'':item.id)}>{expandedRow?<ChevronDown size={18}/>:<ChevronRight size={18}/>}</button>
          </div>
        </div>
        {expandedRow&&<div className="engine-detail">
          {item.error&&<p className="inline-error">{item.error}</p>}
          <p><b>项目</b>{item.repo} · {item.license}</p>
          <p><b>来源</b>{item.source==='managed'?'工具箱管理':item.source==='system'?'本机自动检测':item.source==='development'?'开发环境':item.source==='custom'?'手动指定':'官方发布页'}{(local||item.source!=='managed')&&item.size?'（显示单文件体积）':''}</p>
          <p><b>版本</b>清单版本 {item.available} · {item.hasUpdate?'有已验证的更新':item.managed?'已与内置清单一致':item.path?'外部版本由用户管理':'可按需安装'}</p>
          {item.path&&<p><b>路径</b><code>{item.path}</code></p>}
          <p><b>地址</b><code>{item.url}</code><button className="icon-btn" title="复制官方地址" onClick={async()=>{await copy(item.url);box.notify('已复制官方地址')}}><Copy size={14}/></button></p>
          <p><b>支持</b>{box.tools.filter(t=>dependencies(t).includes(item.id)).map(t=>t.name).join('、')||'可选加速组件'}</p>
          <div className="row-actions">
            {!item.library&&!ok&&<button className="btn" disabled={!!installation} onClick={()=>select(item)}>指定本地文件</button>}
            {(item.source==='custom'||item.error)&&<button className="small-link" disabled={!!installation} onClick={()=>select(item,true)}>恢复自动检测</button>}
            {!item.managed&&ok&&!item.library&&<button className="small-link" disabled={!!installation} onClick={()=>setConfirmation({item,remove:false})}>安装独立副本</button>}
            {item.managed&&<button className="small-link remove" disabled={!!installation} onClick={()=>setConfirmation({item,remove:true})}>卸载应用管理的副本</button>}
          </div>
        </div>}
      </article>
    })}</div></>}
    {confirmation&&<Modal variant="component-confirm" label={(confirmation.remove?'卸载 ':'安装 ')+confirmation.item.name} close={()=>setConfirmation(undefined)}>
      <h2>{confirmation.remove?'卸载':'安装'} {confirmation.item.name}</h2>
      {confirmation.remove?<p>只移除本工具箱管理的组件。由你安装的其他版本和已导出的文件将保留。</p>:<>
        <p>下载 {bytes(confirmation.item.packageSize??0)} · {confirmation.item.license}</p>
        <p>从下列来源获取已锁定的版本。下载后核对文件摘要，仅安装在工具箱数据目录。</p>
        <div className="sources">{confirmation.item.sources?.map(url=><code key={url}>{url}</code>)}</div>
      </>}
      {confirmation.item.packageId==='ffmpeg'&&<p>FFmpeg 与 FFprobe 作为同一组件管理。</p>}
      <div className="button-row"><button className="btn" onClick={()=>setConfirmation(undefined)}>取消</button>
        {!confirmation.remove&&<button className="btn" onClick={async()=>{const [local]=await choose([],false,true);if(local)await apply(confirmation.item,false,local)}}>从文件夹导入</button>}
        <button className={'btn '+(confirmation.remove?'danger':'primary')} onClick={()=>apply(confirmation.item,confirmation.remove)}>{confirmation.remove?'确认卸载':'下载并安装'}</button>
      </div>
    </Modal>}
  </div>
}
function PriorCache({box}:{box:Box}){
  const [review,setReview]=useState<PreviousModules>()
  const [busy,setBusy]=useState(false)
  const check=async()=>{
    setBusy(true)
    try{
      const result=await call<PreviousModules>('features.previous')
      if(result.count)setReview(result)
      else box.notify(result.unknown?'已保留无法核对的文件，没有可清理的旧版组件':'没有可清理的旧版组件')
    }catch(e){box.notify(message(e),true)}
    finally{setBusy(false)}
  }
  const clear=async()=>{
    if(!review)return
    setBusy(true)
    try{
      const result=await call<{count:number;bytes:number;skipped:number}>('features.clearPrevious',{token:review.token})
      box.notify('已清理 '+result.count+' 个旧版文件，释放 '+bytes(result.bytes)+(result.skipped?'，已跳过 '+result.skipped+' 个变更或占用中的文件':''))
    }catch(e){box.notify(message(e),true)}
    finally{setBusy(false);setReview(undefined)}
  }
  return <OptionRow title={review?'可清理 '+bytes(review.bytes)+' · '+review.count+' 个文件':'旧版组件'}
    detail={review?'涉及 '+review.versions+' 个旧版目录。保留当前版本、设置和无法核对的文件。清理后部分工具可能需要重新获取依赖。':'升级后会优先复用内容相同的组件。可单独检查旧版文件的占用。'}>
    {review?<><button className="small-link" disabled={busy} onClick={()=>setReview(undefined)}>取消</button>
      <button className="btn danger" disabled={busy} onClick={clear}>{busy?'正在核对':'确认清理旧版'}</button></>:
      <button className="btn" disabled={busy} onClick={check}>{busy?'正在核对':'查看旧版占用'}</button>}
  </OptionRow>
}

function FeatureManager({box}:{box:Box}){
  const {features,settings:p}=box
  const retained=box.tools.filter(t=>Object.hasOwn(features.usage,t.id))
  const [repo,setRepo]=useState(p.repository?.startsWith('http')?p.repository:'')
  const [confirm,setConfirm]=useState('')
  useEffect(()=>{void call<FeatureState>('features').then(box.setFeatures)},[])
  const setSource=async(repository:string)=>{
    try{
      await call('settings',{repository})
      box.settingsChange({repository})
      box.notify('已更新工具仓库')
    }catch(e){box.notify(message(e),true)}
  }
  async function remove(id:string){
    try{
      box.setFeatures(await call<FeatureState>('features.remove',{id}))
      box.notify('已清理，共用文件已保留')
    }catch(e){box.notify(message(e),true)}
    finally{setConfirm('')}
  }
  return <>
    <div className="panel options-panel">
      <OptionRow title="引擎离线包目录" detail={p.engineFolder||'默认从官方来源获取'}>
        {p.engineFolder&&<button className="small-link" onClick={()=>box.settingsChange({engineFolder:''})}>清除</button>}
        <button className="btn" onClick={async()=>{const [engineFolder]=await choose([],false,true);if(engineFolder)box.settingsChange({engineFolder})}}><FolderOpen size={15}/>选择目录</button>
      </OptionRow>
      {features.modular&&<>
        {!!features.version&&<PriorCache box={box}/>}
        {!!features.providers?.length&&<details className="repo-source"><summary>下载来源</summary>
          <p>组件下载后会校验并保存在本机。文件不会上传。</p>
          {features.providers.map(url=><p key={url} style={{overflowWrap:'anywhere'}}>{url}</p>)}
        </details>}
        <details className="repo-source"><summary>自定义仓库</summary>
          <OptionRow title="工具仓库" detail={features.source||'程序内的 modules 文件夹'}>
            {p.repository&&<button className="small-link" onClick={()=>{setRepo('');void setSource('')}}>恢复默认</button>}
            <button className="btn" onClick={async()=>{const [dir]=await choose([],false,true);if(dir){setRepo('');await setSource(dir)}}}><FolderOpen size={15}/>选择目录</button>
          </OptionRow>
          <p className="muted">仅接收与内置清单一致的文件。请求只发送模块编号。</p>
          <div className="row-actions"><input placeholder="https://" aria-label="仓库地址" value={repo} onChange={e=>setRepo(e.target.value)}/><button className="btn" disabled={!repo.trim()} onClick={()=>setSource(repo.trim())}>保存</button></div>
        </details>
      </>}
    </div>
    {!features.modular?<p className="hint">当前为开发构建，工具实现来自本地源代码。按需加载和缓存管理在发行版启用。</p>:!features.version?<p className="hint">运行工具后可查看缓存占用。</p>:<>
      <Section title="已缓存工具" count={retained.length}><small>共 {bytes(features.bytes)}</small></Section>
      <p className="muted cache-caption">共用文件只计一次。清理后会在下次使用时重新获取。</p>
      {retained.length?<div className="panel options-panel">{retained.map(t=>
        <OptionRow key={t.id} title={t.name} detail={categories[t.category][0]+' · v'+t.version+(features.damaged?.includes(t.id)?' · 需重新准备 ':features.cached.includes(t.id)?' · 含共享模块 ':' · 部分已缓存 ')+bytes(features.usage[t.id]||0)}>
          {confirm===t.id?<><button className="small-link" onClick={()=>setConfirm('')}>取消</button><button className="btn danger" onClick={()=>remove(t.id)}>确认清理</button></>:<button className="btn" onClick={()=>setConfirm(t.id)}>清理缓存</button>}
        </OptionRow>)}</div>:<State icon={PackageCheck} detail="打开工具时，应用会自动保留需要的功能文件。">还没有缓存</State>}
    </>}
  </>
}
export function OptionRow({title,detail,children}:{title:string;detail?:string;children:ReactNode}){
  return <div className="option-row"><div className="option-copy"><b>{title}</b>{detail&&<p title={detail}>{detail}</p>}</div><div className="grow"/>{children}</div>
}
import { Scene,scenes } from './themes.js'

export function SettingsPage({box,native}:{box:Box;native:{menu:boolean;version:string}}) {
  const {settings:p,settingsChange:update}=box
  const [filter,setFilter]=useState('')
  const filtered=useSearch(box.tools,filter)
  const [menu,setMenu]=useState(native.menu)
  const [tab,setTab]=useState('general')
  const toggle=async(key:'tray'|'hotkey'|'menu',on:boolean)=>{
    const enabled=await call<boolean>('native.'+key,{on})
    if(key==='menu'){native.menu=enabled;setMenu(enabled)}
    else update({[key]:enabled})
  }
  return <div className="page enter">
    <PageHead title="设置"/>
    <div className="filter-tabs">{[['general','常规'],['tools','工具管理'],['engines','组件'],['about','关于']].map(([id,title])=><button className={tab===id?'chosen':''} key={id} onClick={()=>id==='engines'?box.navigate('engines'):setTab(id)}>{title}</button>)}</div>
    {tab==='general'&&<>
      <div className="panel options-panel">
        <OptionRow title="主题">
          <div className="segment">{([['system','跟随系统',Monitor],['light','浅色',Sun],['dark','深色',Moon]] as const).map(([id,label,Icon])=><button aria-pressed={p.theme===id} key={id} onClick={()=>update({theme:id})}><Icon size={15}/>{label}</button>)}</div>
        </OptionRow>
        <OptionRow title="配色">
          <div className="scene-options">{scenes.map(([id,title])=><button aria-pressed={p.scene===id} key={id} onClick={()=>update({scene:id})}><span className={'scene-thumbnail scene-'+id}><Scene name={id}/></span>{title}</button>)}</div>
        </OptionRow>
        <OptionRow title="缩放">
          <Select label="界面缩放" value={String(p.zoom)} options={[.8,.9,1,1.1,1.25,1.5].map(n=>({value:String(n),label:Math.round(n*100)+'%'}))} change={async v=>{await call('native.zoom',{value:Number(v)});update({zoom:Number(v)})}}/>
        </OptionRow>
        <OptionRow title="默认输出文件夹" detail={p.output||box.defaultOutput}>
          {p.output&&<button className="small-link" onClick={()=>update({output:''})}>恢复默认</button>}
          <button className="btn" onClick={async()=>{const [path]=await choose([],false,true);if(path)update({output:path})}}><FolderOpen size={15}/>更改位置</button>
        </OptionRow>
        <PreferenceTransfer platform="windows" tools={box.tools}
          state={{theme:p.theme,palette:p.scene,hidden:p.disabled,favorites:p.favorites}}
          apply={({palette,...change})=>update(palette?{...change,scene:palette}:change)}
          save={async text=>{
            const path=await call<string>('exportText',{ext:'json',text,folder:p.output||box.defaultOutput})
            const cut=path.lastIndexOf('\\')+1
            return {message:'已保存 · '+path.slice(cut),folder:path.slice(0,cut)}
          }} open={openFolder}/>
      </div>
      <Section title="Windows 集成"/>
      <div className="panel options-panel">
        <OptionRow title="全局快捷键" detail="按 Ctrl + Alt + 空格 唤起搜索，程序需保持运行"><Switch label="全局快捷键" on={p.hotkey} change={on=>toggle('hotkey',on)}/></OptionRow>
        <OptionRow title="关闭时隐藏到系统托盘" detail="双击托盘图标恢复，右键可退出程序"><Switch label="系统托盘" on={p.tray} change={on=>toggle('tray',on)}/></OptionRow>
        <OptionRow title="资源管理器右键菜单" detail="为当前用户添加「用 super-slime 打开」，移动或删除程序前请关闭"><Switch label="右键菜单" on={menu} change={on=>toggle('menu',on)}/></OptionRow>
      </div>
      <Section title="记录"/>
      <div className="panel options-panel">
        <OptionRow title="最近使用" detail="只记录工具名称"><button className="btn" disabled={!p.recent.length} onClick={()=>update({recent:[]})}>清空记录</button></OptionRow>
      </div>
    </>}
    {tab==='tools'&&<>
      <label className="search filter-input"><Search size={17}/><input aria-label="筛选工具" placeholder="搜索工具名、拼音或扩展名" value={filter} onChange={e=>setFilter(e.target.value)}/>
        {filter&&<button className="icon-btn" title="清除筛选" onClick={()=>setFilter('')}><X size={15}/></button>}
      </label>
      {!filtered.length?<State icon={Search} detail="试试工具名、拼音或扩展名，如 .pdf">没有匹配的工具</State>:<div className="panel options-panel">{filtered.map(t=>
        <OptionRow key={t.id} title={t.name} detail={categories[t.category][0]+' · '+t.id+' · v'+t.version}>
          {p.config[t.id]&&<button className="small-link" onClick={()=>{const config={...p.config};delete config[t.id];update({config})}}>清除自定义参数</button>}
          <Switch label={t.name} on={!p.disabled.includes(t.id)} change={on=>update({disabled:on?p.disabled.filter(id=>id!==t.id):[...p.disabled,t.id]})}/>
        </OptionRow>)}</div>}
    </>}
    {tab==='about'&&<div className="panel options-panel">
      <div className="about-header"><img src="./logo.svg" alt=""/><div><h2>super-slime</h2><p>版本 {box.version} · Windows x64</p></div></div>
      <OptionRow title="处理方式" detail="默认本地运行，文件工具将结果导出为副本。">{null}</OptionRow>
      <OptionRow title="运行环境" detail={(box.runtime?'Node.js '+box.runtime:box.availableRuntime?'Node.js '+box.availableRuntime+' · 待调用':'本机运行环境按需准备')+' · WebView2 '+native.version}>{null}</OptionRow>
      <OptionRow title="配置目录" detail={box.root}><button className="btn" onClick={()=>openFolder(box.root)}>打开目录</button></OptionRow>
      <OptionRow title="键盘快捷键" detail="Ctrl K 搜索 · ↑ ↓ 选择 · Enter 打开 · Ctrl O 选文件 · Ctrl Enter 执行 · Esc 返回">{null}</OptionRow>
    </div>}
  </div>
}
