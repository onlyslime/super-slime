import type { Options } from '../../../src/shared/plugin.js'
import { reasons, type Listing, type Member } from './listing.js'

const size = (bytes: number | bigint) => {
  const n = Number(bytes)
  if (n < 1024) return n + ' B'
  const i = Math.min(6, Math.floor(Math.log(n) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(2) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'][i]
}
export const note = ({ warnings }: Listing) => warnings.size ? '部分结果 · ' + [...warnings].map(k => reasons[k]).join('、') : ''
const order = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function space(listing: Listing, zip: boolean) {
  type Group = { name: string; files: number; unknown: number; bytes: bigint }
  const groups = new Map<number, Group>()
  const owners: number[] = []
  let total = 0n, unknown = 0, files = 0
  for (const [i, item] of listing.items.entries()) {
    const key = item.parent >= 0 ? owners[item.parent] : item.folder ? i : -1
    owners.push(key)
    let group = groups.get(key)
    if (!group) {
      const name = key === -1 ? '本层散放文件' : item.name + '/'
      groups.set(key, group = { name, files: 0, unknown: 0, bytes: 0n })
    }
    if (item.folder) continue
    files++
    group.files++
    if (item.bytes === null) {
      unknown++
      group.unknown++
    } else {
      group.bytes += BigInt(item.bytes)
      total += BigInt(item.bytes)
    }
  }
  const ranked = [...groups.values()].sort((a, b) => Number(b.bytes - a.bytes) || order.compare(a.name, b.name))
  const status = note(listing)
  const rows = ranked.map(group => {
    const bytes = group.bytes, unavailable = group.files && group.unknown === group.files
    const percent = total && !unavailable ? (Number(bytes) / Number(total) * 100).toFixed(2) + '%' : '—'
    return [group.name, group.files, unavailable ? '未知' : size(bytes), group.unknown,
      unavailable ? null : bytes <= Number.MAX_SAFE_INTEGER ? Number(bytes) : bytes.toString(), percent,
      ...(status ? ['部分结果'] : [])]
  })
  const source = zip ? 'ZIP 标称大小' : '本机目录'
  return {
    table: { columns: ['目录', '文件数', '已知大小', '未知大小数', '已知字节数', '占已知总量', ...(status ? ['范围'] : [])], rows },
    summary: [source, `${files} 个文件`, files && files === unknown ? '大小全部未知' : '已知合计 ' + size(total),
      unknown ? `${unknown} 个文件大小未知` : '', status].filter(Boolean).join(' · '),
  }
}

export function tree(listing: Listing, zip: boolean, options: Options) {
  const children = new Map<number, { index: number; item: Member }[]>()
  for (const [index, item] of listing.items.entries()) {
    if (options.folders && !item.folder) continue
    const group = children.get(item.parent) ?? []
    group.push({ index, item })
    children.set(item.parent, group)
  }
  // Leave space for a bounded warning line and the Android copy limit.
  const lines = [zip ? 'ZIP 根目录/' : '所选目录/']
  let length = lines[0].length
  function append(parent: number, indent: string): boolean {
    const rows = children.get(parent) ?? []
    rows.sort((a, b) => Number(b.item.folder) - Number(a.item.folder) || order.compare(a.item.name, b.item.name))
    for (const [i, { index, item }] of rows.entries()) {
      const end = i === rows.length - 1
      const label = item.folder ? '/' : !options.sizes ? '' : '  (' + (item.bytes === null ? '大小未知' : size(item.bytes)) + ')'
      const line = indent + (end ? '└─ ' : '├─ ') + item.name + label
      if ((length += line.length + 2) > 126000) {
        listing.warnings.add('length')
        return false
      }
      lines.push(line)
      if (item.folder && !append(index, indent + (end ? '   ' : '│  '))) return false
    }
    return true
  }
  append(-1, '')
  const visible = lines.length - 1
  const status = note(listing)
  if (status) lines.push('… ' + status)
  return {
    text: lines.join('\r\n'),
    summary: [zip ? 'ZIP 目录' : '本机目录', `列出 ${visible} 项`, status].filter(Boolean).join(' · '),
  }
}
