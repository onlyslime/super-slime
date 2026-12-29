import { checkOptions } from '../shared/options.js'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { stat, mkdir, mkdtemp, rm, rename, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'
import type { Context, ExecOptions, Field, Options, Plugin, Result, Tool } from '../shared/plugin.js'

export interface Request {
  files?: string[]
  text?: string
  options?: Options
  dir?: string
  engines?: Record<string, string>
}
export interface Observer {
  signal: AbortSignal
  progress(fraction:number, message?:string): void
  log(message:string): void
  child?(pid:number, alive:boolean): void
}
const safeName = (value:string) => {
  let name = basename(value).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/g, '')
  if (!name || /^(?:con|nul|aux|prn|com\d|lpt\d)(?:\.|$)/i.test(name)) name = 'super-slime_' + name
  const ext = extname(name).slice(0, 22)
  return name.length <= 156 ? name : Array.from(name).slice(0, 88).join('') + ext
}
export function allocator(dir:string) {
  const used = new Set<string>()
  return (name:string) => {
    const safe = safeName(name)
    const ext = extname(safe)
    let dest = join(dir, safe)
    for (let i=2; used.has(dest.toLowerCase()) || existsSync(dest); i++) {
      dest = join(dir, basename(safe, ext) + ' (' + i + ')' + ext)
    }
    used.add(dest.toLowerCase())
    return dest
  }
}
function requiredEngine(id:string, engines:Record<string,string>) {
  const path = Object.hasOwn(engines, id) && engines[id]
  if (!path || !isAbsolute(path) || !existsSync(path)) throw new Error('缺少组件 ' + id + '。请到「设置 → 组件」安装或指定本地路径。')
  return path
}
export function execEngine(path:string, args:string[], opts:ExecOptions, observer:Observer) {
  return new Promise<{stdout:string; stderr:string}>((ok,fail) => {
    const {signal} = observer
    signal.throwIfAborted()
    const proc = spawn(path, args, {cwd:opts.cwd, shell:false, windowsHide:true, stdio:['ignore','pipe','pipe']})
    if (proc.pid) observer.child?.(proc.pid, true)
    let stdout = '', stderr = '', bytes = 0, reason:Error|undefined
    const abort = (e:Error) => { reason ??= e; proc.kill() }
    const onAbort = () => abort(new Error('任务已取消'))
    signal.addEventListener('abort', onAbort, {once:true})
    const timer = setTimeout(() => abort(new Error('组件执行超时')), opts.timeout || 3600000)
    for (const channel of ['stdout','stderr'] as const) {
      const decoder = new StringDecoder('utf8')
      let pending = ''
      proc[channel].on('data', (data:Buffer) => {
        bytes += data.length
        if (bytes > (opts.maxBuffer ?? 32 * 1024 ** 2)) return abort(new Error('组件输出过大，请缩小处理范围'))
        const text = decoder.write(data)
        if (channel === 'stdout') stdout += text
        else stderr += text
        if (opts.onLine) {
          const lines = (pending+text).split(/[\r\n]+/)
          pending = lines.pop() ?? ''
          try { for (const line of lines) if(line) opts.onLine(line) } catch(e) {abort(e as Error)}
        }
      })
      proc[channel].on('end', () => {
        const tail = decoder.end()
        if (channel === 'stdout') stdout += tail
        else stderr += tail
        if (opts.onLine && (pending || tail)) {
          try { opts.onLine(pending + tail) } catch(e) {abort(e as Error)}
        }
      })
    }
    proc.once('error', e => {reason ??= e})
    proc.once('close', code => {
      if (proc.pid) observer.child?.(proc.pid, false)
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      if (reason) return fail(reason)
      if (code !== 0) return fail(Object.assign(new Error(basename(path) + ' 退出码 ' + code + ' ' + stderr.trim().slice(-1500)), {code, stdout, stderr}))
      ok({stdout,stderr})
    })
  })
}
export function validateOptions(tool:Tool, raw:Options={}) {
  return checkOptions(tool, raw, isAbsolute)
}

export async function validateFiles(tool:Tool, files:string[]) {
  const min = tool.minFiles ?? 1, max = tool.maxFiles ?? (tool.input === 'folder' ? 1 : 5000)
  if (files.length < min) throw new Error('请至少选择 ' + min + (tool.input==='folder' ? ' 个文件夹' : ' 个文件'))
  if (files.length > max) throw new Error('一次最多可选择 ' + max + ' 项')
  for (const file of files) {
    if (typeof file !== 'string' || !isAbsolute(file)) throw new Error('请选择本地文件')
    const info = await stat(file).catch(()=>undefined)
    if (!info) throw new Error('无法读取或找不到 ' + basename(file))
    if (tool.input === 'folder' && !info.isDirectory()) throw new Error('请选择文件夹')
    if (tool.input === 'files' && !info.isFile()) throw new Error('请选择文件')
    if (info.isFile() && tool.extensions?.length && !tool.extensions.includes(extname(file).slice(1).toLowerCase())) {
      throw new Error('不支持的格式 ' + basename(file) + '，请选择 ' + tool.extensions.join(' / ') + ' 文件')
    }
  }
}
export async function executeStep(plugin:Plugin, req:Request, dir:string, tempDir:string, observer:Observer):Promise<Result> {
  const {signal} = observer
  signal.throwIfAborted()
  const files = ['files','paths','folder'].includes(plugin.input) ? req.files ?? [] : []
  const text = plugin.input==='text' ? req.text ?? '' : ''
  const options = validateOptions(plugin, req.options)
  const engines = req.engines ?? {}
  const engine = (id:string)=>requiredEngine(id, engines)
  for (const id of plugin.engines ?? []) engine(id)
  if (['files','paths','folder'].includes(plugin.input)) await validateFiles(plugin,files)
  if (typeof text !== 'string' || text.length > 8 * 1024 * 1024) throw new Error('输入文本过大，请分段处理')
  const ctx:Context = {
    files,text,options,signal,tempDir,engine,
    output:allocator(dir),
    progress:(fraction,message) => {signal.throwIfAborted();observer.progress(Math.min(1,Math.max(0,Number(fraction)||0)),message)},
    log:observer.log,
    exec:(id,args,opts={})=>execEngine(engine(id),args,{cwd:tempDir,...opts},observer)
  }
  signal.throwIfAborted()
  const result = await plugin.run(ctx)
  signal.throwIfAborted()
  for (const file of result.files ?? []) {
    if (!resolve(file).startsWith(resolve(dir) + sep)) throw new Error('插件返回了输出目录以外的文件')
    const s = await stat(file)
    if (!s.isFile() && !s.isDirectory()) throw new Error('输出类型无效')
  }
  return result
}

export async function executeForTest(plugin:Plugin, req:Request={}, signal=new AbortController().signal) {
  const temp = await mkdtemp(join(tmpdir(), 'sb-test-'))
  const out = req.dir ?? await mkdtemp(join(tmpdir(),'sb-result-'))
  try {
    await mkdir(out,{recursive:true})
    return await executeStep(plugin,req,out,temp,{signal,progress(){},log(){}})
  } finally {
    await rm(temp,{force:true,recursive:true,maxRetries:3})
  }
}
