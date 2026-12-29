import { createReadStream } from 'node:fs'
import { lstat, opendir, open, unlink } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import type { Context, Field, Result } from '../../shared/plugin.js'

export const MiB = 1024 * 1024
export const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare
export const depthField: Field = {
  key:'depth', type:'number', label:'扫描层级', min:1, max:64, step:1, default:16,
  hint:'1 只查看所选目录。跳过目录链接与无权限项。'
}
export const limitField: Field = { key:'limit', label:'最多显示', type:'number', default:200, min:1, max:2000, step:1 }
export const queryField: Field = { key:'query', label:'关键词', type:'text', required:true }
export const caseField: Field = { key:'matchCase', label:'区分大小写', type:'checkbox', default:false }
export type Row = (string | number | boolean | null)[]
export function table(columns:string[], rows:Row[], summary:string):Result {
  return { table:{ columns, rows }, summary }
}
export function integer(n:unknown, name:string):number {
  const v = Number(n)
  if (!Number.isSafeInteger(v)) throw new Error('「' + name + '」需填写整数')
  return v
}
export function keyword(ctx:Context) {
  const v = String(ctx.options.query ?? '')
  if (!v.trim() || /[\r\n\0]/.test(v) || v.length > 256) throw new Error('请填写 1 至 256 字符的单行关键词')
  return v
}
export function size(n:number) {
  let v = n, i = 0
  const units = ['B','KiB','MiB','GiB','TiB','PiB']
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return v.toLocaleString('zh-CN', {maximumFractionDigits:i ? 2 : 0}) + ' ' + units[i]
}
export function safeComponent(name:string) {
  const device = /^(?:CON|NUL|AUX|PRN|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³])[ ]*(?:\.|$)/i
  if (!name || name.length > 255 || name !== name.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
      /[\. ]$/.test(name) || device.test(name)) {
    throw new Error('文件名包含路径、保留名称或无效字符，请改用 Windows 支持的名称')
  }
  return name
}
export function newName(name:string, used:Set<string>) {
  const ext = extname(name)
  const base = name.slice(0, name.length - ext.length)
  let out = safeComponent(name)
  for (let i=2; used.has(out.toLowerCase()); i++) {
    out = safeComponent(base + ' (' + i + ')' + ext)
  }
  used.add(out.toLowerCase())
  return out
}
export function within(root:string, path:string) {
  const rel = relative(root, path)
  return !!rel && !rel.startsWith('..' + sep) && rel !== '..' && resolve(root, rel) === resolve(path)
    && !/^(?:[a-z]:|[\\/])/i.test(rel)
}

export interface Entry {
  path:string
  name:string
  relative:string
  folder:boolean
  bytes:number
}
export interface Scan {
  items:Entry[]
  skipped:number
  count:number
  bytes:number
  partial:boolean
}
export function status(r:Scan) {
  return '已读取 ' + r.count.toLocaleString('zh-CN') + ' 个文件'
    + (r.skipped ? ' · 跳过 ' + r.skipped + ' 项' : '')
    + (r.partial ? ' · 达到扫描上限，仅展示部分结果' : '')
}
export async function source(path:string, folder=false) {
  const stat = await lstat(path)
  if (stat.isSymbolicLink() || (folder ? !stat.isDirectory() : !stat.isFile())) {
    throw new Error('请选择实际的' + (folder ? '文件夹' : '文件') + '，不接受链接或特殊对象')
  }
  return stat
}

// Bounded DFS. Enumerate only a bounded slice of any very large directory.
// Never follow symbolic links or junctions. Skip entries removed during traversal.
export async function scan(ctx:Context, root = ctx.files[0], cap = 80000):Promise<Scan> {
  await source(root, true)
  const depth = integer(ctx.options.depth ?? 64, '扫描层级')
  const r:Scan = {items:[], count:0, skipped:0, bytes:0, partial:false}
  let seen = 0, chars = 0, last = 0
  async function visit(dir:string, level:number) {
    ctx.signal.throwIfAborted()
    if (Date.now()-last > 140) {
      ctx.progress(Math.min(.45,.04 + seen/cap*.41), '正在读取目录 · ' + seen + ' 项')
      last = Date.now()
    }
    const names:string[] = []
    try {
      const d = await opendir(dir, { bufferSize:128 })
      for await (const child of d) {
        ctx.signal.throwIfAborted()
        if (seen >= cap) { r.partial = true; break }
        names.push(child.name)
        seen++
      }
    } catch(e) {
      ctx.signal.throwIfAborted()
      if (dir === root) throw new Error('无法打开此文件夹，请检查读取权限')
      r.skipped++
      return
    }
    names.sort(byName)
    for (let i=0; i < names.length; i+=32) {
      ctx.signal.throwIfAborted()
      const stats = await Promise.all(names.slice(i,i+32).map(async name=>{
        const path = join(dir,name)
        try { return { path, name, stat:await lstat(path) } } catch { return undefined }
      }))
      for (const x of stats) {
        if (!x || x.stat.isSymbolicLink() || (!x.stat.isDirectory() && !x.stat.isFile())) { r.skipped++; continue }
        const folder = x.stat.isDirectory(), bytes = folder ? 0 : x.stat.size
        chars += x.path.length
        if (chars > 8 * MiB) { r.partial = true; return }
        r.items.push({ name:x.name, path:x.path, relative:relative(root,x.path), folder, bytes })
        if (!folder) { r.count++; r.bytes += bytes }
        if (folder && level < depth && seen < cap) await visit(x.path, level + 1)
        else if (folder && level < depth) r.partial = true
        if (chars > 8 * MiB) return
      }
    }
  }
  await visit(root,1)
  return r
}

export async function* readChunks(ctx:Context, file:string, start?:number, end?:number) {
  ctx.signal.throwIfAborted()
  const stream = createReadStream(file, { signal:ctx.signal, start, end, highWaterMark:256*1024 })
  for await (const buf of stream) {
    ctx.signal.throwIfAborted()
    yield buf as Buffer
  }
}

// An exclusive open prevents accidental overwrite, even if another process
// creates the target between allocation and writing. Remove only our own partial file.
export async function save(ctx:Context, dest:string, data:AsyncIterable<Buffer> | string) {
  ctx.signal.throwIfAborted()
  const handle = await open(dest, 'wx')
  try {
    await handle.writeFile(data,{ signal:ctx.signal })
    ctx.signal.throwIfAborted()
    await handle.close()
  } catch(e) {
    await handle.close().catch(()=>{})
    await unlink(dest).catch(()=>{})
    throw e
  }
  return dest
}
export function filename(path:string) {
  return basename(path, extname(path))
}
