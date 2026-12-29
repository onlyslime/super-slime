import type { Plugin } from '../../shared/plugin.js'
import { transforms } from './raster.js'
import { cutout } from './cutout.js'
import { graphics } from './graphics.js'
import { inspectImages } from './inspect.js'
import { audioTools } from './audio.js'
import { videoTools } from './video.js'

const plugins: Plugin[] = [...transforms, cutout, ...graphics, ...inspectImages, ...videoTools, ...audioTools]
export default plugins
