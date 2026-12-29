import { checkbox } from '../../shared/fields.js'
import type { Context } from '../../shared/plugin.js'
import { MiB, science } from './shared.js'

import {cleanDoi,record,referenceResult,type Metadata} from '../../shared/doi.js'

const maxBytes = 2 * MiB

async function body(response: Response): Promise<Metadata> {
  if (!response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('Crossref 返回内容为空或超过 2 MB')
  }
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if ((size += value.byteLength) > maxBytes) {
        await reader.cancel()
        throw new Error('Crossref 返回内容超过 2 MB')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  try {
    const data = record(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    if (data.status !== 'ok') throw new Error()
    return record(data.message)
  } catch { throw new Error('Crossref 暂时没有返回可识别的文献信息') }
}

async function crossref(doi: string, ctx: Context) {
  const timeout = AbortSignal.timeout(15000)
  const signal = AbortSignal.any([ctx.signal, timeout])
  const url = 'https://api.crossref.org/works/' + encodeURIComponent(doi)
  try {
    const response = await fetch(url, {
      method: 'GET', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
      headers: { Accept: 'application/json', 'User-Agent': 'super-slime (desktop DOI metadata lookup)' },
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 404) throw new Error('Crossref 未收录该 DOI，请核对编号或注册机构')
      if (response.status === 429) throw new Error('Crossref 查询次数已达限制，请稍后再试')
      throw new Error(`Crossref 查询未成功（HTTP ${response.status}）`)
    }
    const data = await body(response)
    return data
  } catch (e) {
    ctx.signal.throwIfAborted()
    if (timeout.aborted) throw new Error('Crossref 查询超时，请检查网络后重新确认')
    if (e instanceof Error && e.message.startsWith('Crossref')) throw e
    throw new Error('无法连接 Crossref，请检查网络后重新确认')
  }
}

export const doiLookup = science({
  id: 'science.doi', name: 'DOI 文献查询', icon: 'BookSearch',
  description: '本地检查 DOI，逐次确认后从 Crossref 查询题名和作者',
  keywords: ['论文', '期刊', '文献元数据', 'DOI', 'Crossref', '引用'],
  input: 'text', output: 'text', sample: '10.1038/nphys1170', placeholder: '只输入一个纯 DOI，例如 10.1038/nphys1170',
  fields: [checkbox('confirm', '本次同意联网，将此 DOI 发送至 Crossref')],
  hint: '默认只检查格式。勾选后向 api.crossref.org 发送一次 HTTPS 请求，不上传文件或其他输入。部分注册机构的 DOI 可能未被收录。',
  async run(ctx) {
    const doi = cleanDoi(ctx.text)
    ctx.signal.throwIfAborted()
    if (ctx.options.confirm !== true) {
      return { text: doi, summary: 'DOI 格式符合要求 · 未联网，尚未核实收录情况' }
    }
    ctx.progress(0.1, '正在向 Crossref 查询题录')
    const data = await crossref(doi, ctx)
    return referenceResult(data,doi)
  },
})
