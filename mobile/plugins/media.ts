import type { MobileTool } from '../plugin.js'
import { editors } from './images/edit.js'
import { inspectors } from './images/inspect.js'
import { codes } from './images/qr.js'

const media: MobileTool[] = [...editors, ...inspectors, ...codes]
export default media
