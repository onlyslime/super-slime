import { randomUUID } from 'node:crypto'
import type { Plugin } from '../../shared/plugin.js'
import { documentTools } from './document.js'
import { type CsvEngine, convertData } from './formats.js'
import { createTextTools } from './portable.js'
import { base64, regexTest } from './text.js'

const csv: CsvEngine = {
  reader: () => import('csv-parse/sync'),
  writer: () => import('csv-stringify/sync'),
}

export function convert(input: string, from: string, to: string, separator = ',') {
  return convertData(input, from, to, separator, csv)
}

const desk: Plugin[] = [
  ...createTextTools({ regex: regexTest, base64, uuid: () => randomUUID(), csv }),
  ...documentTools,
]
export default desk
