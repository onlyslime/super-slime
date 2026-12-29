import { shuffle, dates } from '../../shared/extras.js'
import {setTimeout as wait} from 'node:timers/promises'
import {select} from '../../shared/fields.js'
import {clipboardModes,clipboardText} from '../../shared/clipboard.js'
import {sampler} from '../../main/resources.js'
import type {Plugin} from '../../shared/plugin.js'

const clipboard:Plugin={
  id:'system.clipboard',name:'剪贴板工具',category:'system',input:'text',output:'text',icon:'Clipboard',
  keywords:['粘贴','纯文本','clipboard','清理','大小写','断行'],
  description:'按需粘贴并整理纯文本，用后即清',
  fields:[select('mode','文本操作',clipboardModes)],
  view:'clipboard',
  run:ctx=>({text:clipboardText(ctx.text,String(ctx.options.mode))})
}
const monitor:Plugin={
  id:'system.monitor',name:'系统资源监控',category:'system',input:'none',output:'table',icon:'Activity',
  keywords:['监视器','cpu','memory','负载','性能','资源占用率'],
  description:'查看处理器和物理内存的实时使用率',
  view:'monitor',
  async run(ctx){
    const read=sampler()
    await wait(650,undefined,{signal:ctx.signal})
    const sample=read()
    return {table:{columns:['项目','使用率','说明'],rows:[
      ['处理器',sample.cpu+'%',sample.model],
      ['内存',Math.round(100*(1-sample.free/sample.total))+'%',Math.round(sample.free/1024**2)+' MiB 可用']
    ]},summary:'当前系统快照'}
  }
}

export default [monitor,clipboard,shuffle,dates] as Plugin[]
