import type { MobileTool } from '../plugin.js'
import { classify, search } from './files/organize.js'
import { similar } from './files/similar.js'

const tools: MobileTool[] = [search, similar, classify]
export default tools
