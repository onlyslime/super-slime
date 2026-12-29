import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, FolderOpen, Inbox, LoaderCircle, X } from 'lucide-react'
import './share.css'

type Bridge = { resolveShare(id: string, accept: boolean): boolean }
type Ticket = { id: string; count: number; loading: boolean }
type Options = {
  home: boolean
  busy: boolean
  receive(files: File[]): void
  manual(): void
  notify(message: string): void
}
const native = () => (globalThis as { SuperSlimeAndroid?: Partial<Bridge> }).SuperSlimeAndroid
const marker = 'application/x-super-slime-share-'
const errors = {
  invalid: '无法接收这组文件，请检查格式和授权或改为手动选择',
  size: '分享需有明确大小，单份最多 64 MB，合计 128 MB',
  timeout: '本次分享已过期，请重新分享或手动选择文件',
  busy: '文件操作尚未结束，请稍后重新分享',
  cancelled: '已取消本次分享',
}
const supported = /\.(?:jpg|jpeg|png|gif|bmp|webp|svg|avif|heic|heif|tif|tiff|ico|mp3|mp4|m4a|aac|wav|webm|opus|ogg|flac|mov|mkv|m4v|avi|3gp|srt|vtt|pdf|docx?|xlsx?|csv|tsv|json|jsonl|ndjson|xml|yaml|yml|html?|md|markdown|txt|log|sql|tex|bib|zip)$/i

function resolve(id: string, accept: boolean) {
  try { return native()?.resolveShare?.(id, accept) === true } catch { return false }
}

function check(files: File[], count: number) {
  if (files.length !== count) return errors.invalid
  let total = 0
  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > 64 * 1024 ** 2 ||
        (total += file.size) > 128 * 1024 ** 2) return errors.size
    if (file.name.length > 255 || file.name.lastIndexOf('.') < 1 || !supported.test(file.name) ||
        /[/\\\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(file.name)) return errors.invalid
  }
}

// Keep the listener mounted across pages, without redirecting the user or
// replacing a draft. Only an actual tap on the home screen can arm the input.
export function useShare(options: Options) {
  const [ticket, setTicket] = useState<Ticket>()
  const active = useRef<Ticket | undefined>(undefined)
  const latest = useRef(options)
  const picker = useRef<HTMLInputElement>(null)
  const card = useRef<HTMLElement>(null)
  const timer = useRef(0)
  function clear(message?: string) {
    active.current = undefined
    clearTimeout(timer.current)
    setTicket(undefined)
    if (message) latest.current.notify(message)
  }
  function decline(message?: string) {
    if (active.current) resolve(active.current.id, false)
    clear(message)
  }
  useLayoutEffect(() => {
    latest.current = options
    if ((!options.home || options.busy) && active.current?.loading) decline(errors.cancelled)
  })
  useEffect(() => {
    if (typeof native()?.resolveShare !== 'function') return
    function receive(event: Event) {
      const detail = (event as CustomEvent).detail
      if (!detail || typeof detail.id !== 'string' || typeof detail.state !== 'string' ||
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(detail.id)) return
      if (detail.state === 'offer') {
        if (active.current || !Number.isInteger(detail.count) || detail.count < 1 || detail.count > 32) return
        const offer = { id: detail.id, count: detail.count, loading: false }
        active.current = offer
        setTicket(offer)
        timer.current = window.setTimeout(() => decline(errors.timeout), 120000)
        if (!latest.current.home) latest.current.notify(`收到 ${offer.count} 份分享，请在 2 分钟内回首页确认`)
      } else if (detail.id === active.current?.id && Object.hasOwn(errors, detail.state)) {
        clear(errors[detail.state as keyof typeof errors])
      }
    }
    window.addEventListener('super-slime-share', receive)
    return () => {
      window.removeEventListener('super-slime-share', receive)
      clearTimeout(timer.current)
      if (active.current) resolve(active.current.id, false)
    }
  }, [])

  useEffect(() => {
    if (options.home && ticket) card.current?.scrollIntoView({ block: 'nearest' })
  }, [options.home, ticket?.id])

  if (!ticket || !options.home) return null
  const approve = () => {
    if (ticket !== active.current || ticket.loading || options.busy || !picker.current) return
    if (!resolve(ticket.id, true)) return decline('分享已过期或文件操作忙，请重新分享')
    clearTimeout(timer.current)
    const pending = { ...ticket, loading: true }
    active.current = pending
    setTicket(pending)
    // The Android chooser client handles this marker internally. Never pass
    // content URIs through the JS bridge or inject a FileList programmatically.
    timer.current = window.setTimeout(() => decline(errors.timeout), 17000)
    try { picker.current.click() } catch { decline(errors.invalid) }
  }
  const acceptFiles = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? [])
    input.value = ''
    const current = active.current
    if (!current?.loading || current.id !== ticket.id) return
    if (!latest.current.home || latest.current.busy) return decline(errors.cancelled)
    const error = check(files, current.count)
    if (error) return decline(error)
    clear()
    latest.current.receive(files)
  }
  return <section className="panel share-offer" aria-label="接收分享" ref={card}>
    <input key={ticket.id} ref={picker} type="file" hidden multiple accept={marker + ticket.id}
      aria-label="接收本机分享文件" onChange={e => acceptFiles(e.currentTarget)}/>
    <div className="share-head">
      <Inbox size={22}/>
      <strong role="status">收到 {ticket.count} 份文件</strong>
      <button className="icon" onClick={() => decline()} aria-label={ticket.loading ? '取消接收' : '忽略分享'}><X size={18}/></button>
    </div>
    <p>{ticket.loading ? '正在核对文件名和大小…' : options.busy
      ? '任务运行中，完成后可接收。分享在 2 分钟后失效。'
      : '请在 2 分钟内确认。接收后先匹配工具，由你决定如何处理。'}</p>
    <div className="share-actions">
      <button className="secondary" disabled={ticket.loading} onClick={() => { decline(); options.manual() }}>
        <FolderOpen size={16}/>手动选择</button>
      <button className="primary" disabled={ticket.loading || options.busy} onClick={approve}>
        {ticket.loading ? <LoaderCircle size={16} className="spin"/> : <Check size={16}/>}
        {ticket.loading ? '接收中' : '接收并匹配'}
      </button>
    </div>
  </section>
}
