// Source archives don't contain .git, release output or the developer's test folders.
// Check only the files a reader would have. Markdown links must also work on case-sensitive systems.
import {readFile,readdir,lstat} from 'node:fs/promises'
import {relative,dirname,resolve,join,sep,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {marked} from 'marked'

const project=fileURLToPath(new URL('../',import.meta.url))
const isExternal=/^(?:https?:|mailto:|#)/i
export async function checkDocs(root=project,binary=false) {
  root=resolve(root)
  const files=[]
  let count=0
  const children=new Map()
  const read=async folder=>{
    if(!children.has(folder))children.set(folder,readdir(folder))
    return children.get(folder)
  }
  const problems=[]
  for(const folder of [root,join(root,'docs')]){
    for(const file of await read(folder))if(/\.md$/i.test(file))files.push(join(folder,file))
  }
  if(binary)files.push(join(root,'licenses','THIRD_PARTY_LICENSES.md'))
  if(!files.length)throw Error('未找到文档')
  for(const doc of files){
    const links=new Set()
    const md=await readFile(doc,'utf8')
    marked.walkTokens(marked.lexer(md),t=>{
      if((t.type==='image'||t.type==='link')&&!isExternal.test(t.href))links.add(t.href)
    })
    for(const href of links){
      count++
      const sub=relative(root,doc)
      try{
        const name=decodeURIComponent(href.split(/[#?]/)[0])
        if(!name||name.includes('\\')||isAbsolute(name)||/^\w+:/.test(name))throw Error('只接受普通相对路径')
        const file=resolve(dirname(doc),name)
        const steps=relative(root,file).split(sep)
        if(steps[0]==='..'||isAbsolute(steps[0])||!binary&&['dist','.cache','artifacts','release','node_modules'].includes(steps[0]))
          throw Error('目标未随文档提供')
        let folder=root
        for(const step of steps){
          if(!(await read(folder)).includes(step))throw Error('目标缺失或大小写有误')
          folder=join(folder,step)
          if((await lstat(folder)).isSymbolicLink())throw Error('链接不能指向文件系统别名')
        }
      }catch(e){problems.push(sub+' → '+href+' · '+e.message)}
    }
  }
  if(problems.length)throw Error('文档链接检查失败\n'+problems.join('\n'))
  console.log((binary?'Windows 包':'源码')+'文档校验通过 · '+files.length+' 份说明 · '+count+' 个相对链接')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await checkDocs(process.argv[2]||project,Boolean(process.argv[2]))
}
