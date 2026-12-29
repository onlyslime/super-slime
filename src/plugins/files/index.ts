import type { Plugin } from '../../shared/plugin.js'
import find from './find.js'
import transform from './transform.js'
import archive from './archive.js'
import system from './system.js'

const plugins:Plugin[] = [...find,...transform,...archive,...system]
export default plugins
