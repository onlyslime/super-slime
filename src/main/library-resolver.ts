import {isBuiltin,registerHooks} from 'node:module'
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'

// Node searches parent node_modules before NODE_PATH. A portable toolbox may be
// extracted in a project, so use the verified engine locations for every worker.
export function pinLibraries(engines:Record<string,string>) {
  const known=new Map([['sharp','sharp'],['@napi-rs/canvas','canvas'],['pdfjs-dist','pdfjs']])
  const folders=new Map<string,string>()
  for(const [name,id] of known){
    const entry=engines[id]
    if(!entry)continue
    if(!isAbsolute(entry))throw Error('组件路径不完整')
    let current=dirname(entry)
    while(dirname(current)!==current&&!current.endsWith(sep+'node_modules'))current=dirname(current)
    if(!current.endsWith(sep+'node_modules'))throw Error('组件目录异常，请重新安装 '+id)
    folders.set(name,current)
  }
  const inside=(path:string)=>[...folders.values()].some(root=>{
    const rel=relative(root,path)
    return rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel)
  })
  return registerHooks({resolve(specifier,context,next){
    if(isBuiltin(specifier)||specifier.startsWith('.')||isAbsolute(specifier)||/^[a-z]+:/i.test(specifier)){
      return next(specifier,context)
    }
    const name=specifier.split('/').slice(0,specifier.startsWith('@')?2:1).join('/')
    if(known.has(name)&&!folders.has(name))throw Error('请先准备组件 '+known.get(name))
    const root=folders.get(name)
    const path=root?resolve(join(root,specifier)):specifier
    if(root&&!inside(path))throw Error('组件路径无效')
    const value=next(path,context)
    if(value.url.startsWith('file:')&&!inside(fileURLToPath(value.url)))throw Error('模块不在工具箱组件目录内，请重新准备组件')
    return value
  }})
}
