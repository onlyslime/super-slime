import type { Plugin } from '../../shared/plugin.js'
import { calculation } from './calculation.js'
import { tables } from './tables.js'
import { bibliography } from './bibliography.js'
import { doiLookup } from './doi.js'

const tools: Plugin[] = [...calculation, ...tables, ...bibliography, doiLookup]
export default tools
