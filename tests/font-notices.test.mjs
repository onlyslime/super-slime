import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {auditMobileFonts,checkMobileFontNotices,checkMobileCss,nunitoInput} from '../scripts/mobile-fonts.mjs'

const body=readFileSync(nunitoInput)
const title='@fontsource-variable/nunito'
const license=readFileSync('docs/licenses/Nunito/LICENSE','utf8')
const font=buffer=>'@font-face{font-family:Nunito;src:url(data:font/woff2;base64,'+buffer.toString('base64')+')}'
const notices=(label,copy)=>'<style>'+font(body)+'</style><div hidden id="notices">'+label+'\n'+copy.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</div>'
test('Android 内嵌字体需在可查看的许可区域包含完整原包声明',()=>{
  checkMobileFontNotices(notices(title,license))
  assert.throws(()=>checkMobileFontNotices(notices('',license)),/Nunito/)
  assert.throws(()=>checkMobileFontNotices(notices(title,license.slice(license.indexOf('\n')))),/Nunito/)
  assert.throws(()=>checkMobileFontNotices(notices(title,'')+license),/Nunito/)
  assert.throws(()=>checkMobileFontNotices(notices(title,license.slice(0,-200))),/Nunito/)
})
test('Android 只内嵌 Nunito，公式字体按需加载',()=>{
  const changed=Buffer.from(body)
  changed[changed.length-1]^=1
  checkMobileCss(font(body))
  assert.throws(()=>checkMobileCss(font(changed)),/字节/)
  assert.throws(()=>checkMobileCss(font(body)+font(body)),/数量/)
  const list=JSON.parse(readFileSync('scripts/katex-fonts.json','utf8'))
  const all=font(body)+list.map(row=>font(readFileSync('node_modules/katex/dist/fonts/'+row.file))).join('')
  assert.throws(()=>checkMobileCss(all),/数量/)
})
test('Android 构建只读取实际入口，保留全部 KaTeX 字体摘要校验',()=>{
  const files=[]
  const read=path=>{
    files.push(path)
    return path==='dist/mobile-raw/mobile-shell/app.css'?Buffer.from(font(body)):readFileSync(path)
  }
  const inputs={[nunitoInput]:{},'mobile/style.css':{}}
  assert.equal(auditMobileFonts(inputs,read),body.length)
  assert.equal(files.filter(f=>f.startsWith('node_modules/katex/')).length,20)
  assert.throws(()=>auditMobileFonts({...inputs,'unreviewed.woff2':{}},read),/输入/)
  assert.throws(()=>auditMobileFonts(inputs,p=>p.startsWith('node_modules/katex/')?body:read(p)),/KaTeX/)
})
