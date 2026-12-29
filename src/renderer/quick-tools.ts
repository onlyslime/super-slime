// Same pure plugins as the desktop service. No external engines or file APIs.
import {createLightTools} from '../plugins/desk/portable.js'
import {count,diff,markdown} from '../plugins/desk/text-documents.js'
import {regexTest} from '../plugins/desk/text.js'
import {base64,uuid} from '../plugins/desk/browser.js'
import {shuffle,dates} from '../shared/extras.js'

export const quickTools = new Map([
  ...createLightTools({regex:regexTest,base64,uuid}),count,diff,markdown,shuffle,dates
].map(item=>[item.id,item]))
