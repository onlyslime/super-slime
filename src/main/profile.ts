import {constants,copyFileSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'

// Match File.ReadAllText in the Windows host, including the BOM written by
// Windows PowerShell and by earlier Windows text editors.
export function readJSON(bytes:Uint8Array):unknown {
  const encoding=bytes[0]===255&&bytes[1]===254?'utf-16le':
    bytes[0]===254&&bytes[1]===255?'utf-16be':'utf-8'
  return JSON.parse(new TextDecoder(encoding,{fatal:true}).decode(bytes))
}
export class Profile {
  private preserve=false
  constructor(private root:string){}
  load<T>(name:'settings'|'history',fallback:T):T {
    try{
      const value=readJSON(readFileSync(join(this.root,name+'.json')))
      if(!value||typeof value!=='object'||Array.isArray(value)!==(name==='history'))
        throw Error('配置结构有误')
      return value as T
    }catch(e){
      if(name==='settings'&&(e as NodeJS.ErrnoException).code!=='ENOENT')this.preserve=true
      return fallback
    }
  }
  save(name:'settings'|'history',value:unknown) {
    const file=join(this.root,name+'.json')
    if(name==='settings'&&this.preserve){
      // A failed copy must leave the original in place. Never back up history
      // on clear, and never rewrite preferences just for opening the catalog.
      copyFileSync(file,join(this.root,'settings.recovery-'+randomUUID()+'.json'),constants.COPYFILE_EXCL)
      this.preserve=false
    }
    const temporary=file+'.'+randomUUID()+'.tmp'
    writeFileSync(temporary,JSON.stringify(value,null,2),{flag:'wx'})
    renameSync(temporary,file)
  }
}
