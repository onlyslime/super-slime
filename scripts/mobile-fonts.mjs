import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

// esbuild charges data URLs to the enclosing CSS. Its input byte totals can
// be zero for the font itself even while the full file ships in the APK.
export const nunitoPackage='node_modules/@fontsource-variable/nunito'
export const nunitoInput=nunitoPackage+'/files/nunito-latin-wght-normal.woff2'
const nunitoDigest='2ed2442e819cbe77b96c27d0f1e85c5bff74a08c5e062d33be7885f73b2a81aa'
const math=JSON.parse(readFileSync(new URL('katex-fonts.json',import.meta.url),'utf8'))
const clean=value=>value.replaceAll('\r\n','\n').trim()
const license=clean(readFileSync(new URL('../docs/licenses/Nunito/LICENSE',import.meta.url),'utf8'))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
export function checkMobileCss(css){
  const expected=[nunitoDigest]
  const faces=Array.from(css.matchAll(/@font-face\s*\{([^}]+)\}/gi),m=>m[1])
  assert.equal(faces.length,expected.length,'Android 内嵌字体数量与清单不符')
  const embedded=Array.from(css.matchAll(/data:font\/woff2;base64,([\w+/=]+)/g),m=>hash(Buffer.from(m[1],'base64')))
  assert.deepEqual(embedded.sort(),expected.sort(),'Android 内嵌字体字节与已核对的 WOFF2 不符')
}
export function checkMobileFontNotices(html){
  const page=html.toString('utf8')
  const style=/<style>([\s\S]*?)<\/style>/.exec(page)
  const notices=/<div hidden id="notices">([\s\S]*?)<\/div>/.exec(page)
  assert(style&&notices,'Android 页面缺少样式或应用内许可')
  checkMobileCss(style[1])
  const text=clean(notices[1].replaceAll('&gt;','>').replaceAll('&lt;','<').replaceAll('&amp;','&'))
  assert(text.includes('@fontsource-variable/nunito')&&text.includes(license),'Android 关于页缺少 Nunito 包名、版权或原包 OFL')
}
export function auditMobileFonts(inputs,read){
  const files=Object.keys(inputs).map(f=>f.replaceAll('\\','/')).filter(f=>/\.woff2?$/i.test(f))
  assert.deepEqual(files,[nunitoInput],'Android 字体构建输入需要重新核查')
  const font=read(nunitoInput)
  assert.equal(hash(font),nunitoDigest,'Nunito 资源变化，请复核来源及许可')
  checkMobileCss(read('dist/mobile-raw/mobile-shell/app.css').toString('utf8'))
  // The formula tool installs these on demand. Still verify every reference
  // against the pinned local package without embedding fonts in the page.
  for(const {file,sha256} of math){
    assert.equal(hash(read('node_modules/katex/dist/fonts/'+file)),sha256,'KaTeX 资源变化 '+file)
  }
  return font.length
}
