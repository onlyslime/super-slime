import type { Context, Plugin } from '../../shared/plugin.js'
import {
  bibliographyTool, bibtexTool, decodeBibliography, maxBibliographyBytes, maxBibliographyEntries,
  organizeBibliography, parseBibliography, type RecordInfo,
} from '../../shared/bibliography.js'
import { localBytes, save } from './shared.js'

async function organize(ctx: Context, fromFiles: boolean) {
  const entries: RecordInfo[] = []
  if (fromFiles) {
    let totalBytes = 0
    for (const [i, file] of ctx.files.entries()) {
      ctx.progress(0.75 * i / ctx.files.length, `读取第 ${i + 1} 个文献库`)
      const bytes = await localBytes(ctx, file, maxBibliographyBytes)
      if ((totalBytes += bytes.length) > maxBibliographyBytes) throw new Error('文献库总输入超过 2 MB，请分批整理')
      entries.push(...await parseBibliography(decodeBibliography(bytes)))
      if (entries.length > maxBibliographyEntries) throw new Error('每批最多整理 1000 条文献')
    }
  } else entries.push(...await parseBibliography(ctx.text))
  ctx.progress(0.8, '整理文献条目')
  const result = organizeBibliography(entries, ctx.options)
  if (!fromFiles) return result
  const path = await save(ctx, `整理后的文献.${ctx.options.format}`, result.text + '\n')
  return { files: [path], table: result.table, summary: result.summary }
}

export const bibliography: Plugin[] = [
  { ...bibtexTool, run: ctx => organize(ctx, false) },
  { ...bibliographyTool, run: ctx => organize(ctx, true) },
]
