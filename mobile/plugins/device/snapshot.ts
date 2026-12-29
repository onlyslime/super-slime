export type Scope = 'info' | 'disks' | 'both'
type NativeScope = Scope | 'monitor'
type Host = { SuperSlimeAndroid?: { systemSnapshot?(scope: NativeScope): string } }
const host = () => (globalThis as Host).SuperSlimeAndroid
export const hasNative = () => typeof host()?.systemSnapshot === 'function'
type ObjectMap = Record<string, unknown>
const object = (value: unknown): value is ObjectMap => !!value && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown, min = 0) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min ? value : null
const flag = (value: unknown) => typeof value === 'boolean' ? value : null

function system(raw: ObjectMap) {
  const androidVersion = typeof raw.androidVersion === 'string' && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,31}$/.test(raw.androidVersion)
    ? raw.androidVersion : null
  const total = count(raw.totalMemoryBytes, 1), available = count(raw.availableMemoryBytes)
  const valid = total !== null && available !== null && available <= total
  return {
    androidVersion, apiLevel: count(raw.apiLevel, 1), logicalProcessors: count(raw.logicalProcessors, 1),
    totalMemoryBytes: total, availableMemoryBytes: valid ? available : null, lowMemory: valid ? flag(raw.lowMemory) : null,
  }
}

function volume(raw: ObjectMap) {
  const total = count(raw.totalBytes, 1), free = count(raw.freeBytes), available = count(raw.availableBytes)
  if (total === null || free === null || available === null || available > free || free > total) {
    return { totalBytes: null, freeBytes: null, availableBytes: null }
  }
  return { totalBytes: total, freeBytes: free, availableBytes: available }
}

// Never echo a raw native reply, error or unknown field into a table or report.
function fromAndroid(scope: NativeScope) {
  try {
    const response = host()?.systemSnapshot?.(scope)
    if (!response || typeof response !== 'string' || response.length > 2048) throw Error()
    const value: unknown = JSON.parse(response)
    if (!object(value) || value.version !== 1) throw Error()
    const info = scope !== 'disks' && object(value.info) ? system(value.info) : null
    const storage = scope !== 'info' && object(value.volume) ? volume(value.volume) : null
    if ((scope !== 'disks' && !info) || (scope !== 'info' && !storage)) throw Error()
    const result = { source: 'android' as const, info, volume: storage }
    return scope === 'monitor' ? { ...result, processCpuMillis: count(value.processCpuMillis) } : result
  } catch {
    throw new Error('无法读取 Android 概况，请将应用切回前台并重试')
  }
}

export function monitorSnapshot() {
  const data = fromAndroid('monitor')
  if (!data.info || !data.volume || !('processCpuMillis' in data) ||
    (data.info.availableMemoryBytes === null && data.volume.availableBytes === null)) {
    throw Error('Android 暂未提供可用内存和存储读数')
  }
  return {
    memory: data.info.availableMemoryBytes, total: data.info.totalMemoryBytes, lowMemory: data.info.lowMemory,
    space: data.volume.availableBytes, capacity: data.volume.totalBytes, free: data.volume.freeBytes,
    cpuMillis: data.processCpuMillis,
  }
}

const storage = () => {
  try { return navigator.storage }
  catch { return undefined }
}
export function hasStorage() {
  const api = storage()
  return typeof api?.estimate === 'function' || typeof api?.persisted === 'function'
}

function fromNavigator() {
  let logicalProcessors: number | null = null, approximateMemoryGiB: number | null = null
  try { logicalProcessors = count(navigator.hardwareConcurrency, 1) } catch { /* omitted by this browser */ }
  try {
    const n = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    if (n && n > 0 && Number.isFinite(n)) approximateMemoryGiB = n
  } catch { /* optional coarse estimate */ }
  return { logicalProcessors, approximateMemoryGiB }
}

// Some file: and private browsing contexts return a rejected Promise or hide
// quota information. persisted() only reads the policy. No persist() request.
async function originStorage(signal: AbortSignal) {
  const api = storage()
  let quotaBytes: number | null = null, usageBytes: number | null = null, persistent: boolean | null = null
  if (api) {
    const estimate = async () => {
      try {
        const result = await api.estimate()
        usageBytes = count(result.usage)
        quotaBytes = count(result.quota)
      } catch { /* unavailable */ }
    }
    const policy = async () => {
      try { persistent = flag(await api.persisted()) } catch { /* unavailable */ }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop!: () => void
    const interrupted = new Promise<void>(resolve => {
      stop = resolve
      signal.addEventListener('abort', stop, { once: true })
      timer = setTimeout(resolve, 2500)
    })
    try { await Promise.race([Promise.all([estimate(), policy()]), interrupted]) }
    finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
    }
    signal.throwIfAborted()
  }
  return { quotaBytes, usageBytes, persistent }
}

export async function snapshot(scope: Scope, signal: AbortSignal) {
  signal.throwIfAborted()
  if (hasNative()) return fromAndroid(scope)
  const info = scope === 'disks' ? null : fromNavigator()
  const origin = scope === 'info' ? null : await originStorage(signal)
  if (scope === 'disks' && origin && Object.values(origin).every(v => v === null)) {
    throw new Error('此浏览器未提供站点存储信息，请在 Android 安装版中查看应用数据卷')
  }
  return { source: 'browser' as const, info, origin }
}
