// Local Git tags only. Never stage files or use the checkout as archive contents.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {lstat, mkdir, open, readFile, unlink} from 'node:fs/promises'
import {join, relative, resolve, sep} from 'node:path'
import {buffer} from 'node:stream/consumers'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {crc32} from 'node:zlib'
import yauzl from 'yauzl'

const root = fileURLToPath(new URL('../', import.meta.url))
const prefix = 'super-slime/'
const limit = 64 * 1024 * 1024
const tagPattern = /^v?\d+\.\d+\.\d+(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/
const sha256 = data => createHash('sha256').update(data).digest('hex')
const utf8 = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true})
const decode = bytes => utf8.decode(bytes)
const json = bytes => JSON.parse(decode(bytes).replace(/^\uFEFF/, ''))
function check(ok, message) { if (!ok) throw Error(message) }
function git(args, input) {
  return execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args], {
    cwd:root, windowsHide:true, input, stdio:['pipe','pipe','pipe'], maxBuffer:limit,
    env:{...process.env, GIT_NO_LAZY_FETCH:'1', GIT_TERMINAL_PROMPT:'0', TZ:'UTC'}
  })
}
const split = bytes => decode(bytes).split('\0').filter(Boolean)
const forbidden = /^(?:node_modules|__pycache__|cache|data|dist|artifacts|release|runtime|target|logs?|out|tmp|temp|build|keys|signing|credentials|secrets|private|backup)$/i
const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
const source = /\.(?:ts|tsx|js|mjs|cjs|css|html|json|svg|cs|java|py|ps1|cmd|config|manifest|xml|md|txt|ya?ml)$/i
const roots = /^(?:android|assets|docs|examples|host|mobile|native|research|scripts|src|tests|\.github)$/

const screenshot = name => /^docs\/screenshots\/(?:windows|android)(?:-dark|-tools|-files)?\.png$/.test(name)
// Only unannotated screenshots of the application. No text/metadata, extra
// payload or unrelated binary is accepted in the public source snapshot.
export function checkScreenshot(body) {
  const invalid = '截图须为无附加数据的标准 PNG'
  check(body.length >= 57 && body.length <= 1024*1024 && body.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')), invalid)
  let data = false, end = false
  for(let i=8;i<body.length;){
    check(!end && i+12<=body.length,invalid)
    const length=body.readUInt32BE(i), type=body.toString('latin1',i+4,i+8)
    const last=i+8+length
    check(last+4<=body.length && crc32(body.subarray(i+4,last))===body.readUInt32BE(last),invalid)
    if(i===8){
      check(type==='IHDR'&&length===13,invalid)
      const w=body.readUInt32BE(i+8), h=body.readUInt32BE(i+12)
      check(w>0 && w<=3840 && h>0 && h<=3840,invalid)
    } else if(type==='IDAT') data ||= length>0
    else {check(type==='IEND'&&length===0&&data,invalid);end=true}
    i=last+4
  }
  check(end,invalid)
}

export function sourcePath(name) {
  const parts = name.split('/'), file = parts.at(-1)
  const valid = p => p && !/[. ]$|[\x00-\x1f\x7f\\:*?"<>|]/.test(p) && !device.test(p)
  check(parts.every(valid) && name === name.normalize('NFC'), '标签含非标准或 Windows 不安全路径')
  const attribute = name === '.gitattributes' || name === 'docs/licenses/.gitattributes'
  const dotfile = attribute || name === '.gitignore' || name === '.npmrc'
  const scope = parts.length > 1 ? roots.test(parts[0]) : dotfile ||
    /^(?:[\w-]+\.md|package(?:-lock)?\.json|tsconfig\.json|(?:Start|Build|Build-Android)\.cmd|LICENSE(?:\.txt)?|NOTICE(?:\.txt)?)$/.test(file)
  check(scope && !parts.slice(0,-1).some(p => forbidden.test(p) || (p.startsWith('.') && p !== '.github')),
    '标签含非源码目录或未经审核的顶层文件')
  const notice = /^(?:LICENSE|COPYING|NOTICE)(?:[_-][\w-]+)?$/i.test(file)
  const local = /^(?:settings|local|secrets?|credentials?|signing|keystore|private[-_]?key|id_rsa|history|tasks?|logs?|diagnostics|checksums|session|crash|output)(?:[.-].*)?\.(?:json|config|txt|xml|ya?ml)$/i
  check(dotfile || screenshot(name) || (!file.startsWith('.') && (source.test(file) || notice) &&
    !local.test(file) && !/\.(?:log|local|private|key|pfx|pem|jks|p12|keystore|part)\./i.test(file)),
    '标签含运行记录、签名材料、二进制包或未经审核的非源码文件')
  return name
}

// Validate the full names and object types before git archive opens file contents.
function treeFor(commit) {
  const files = new Map(), names = new Map()
  let size = 0
  for (const row of split(git(['ls-tree','--full-tree','-rlz',commit]))) {
    const [attrs, raw] = row.split('\t')
    const [mode, type, oid, length] = attrs.split(/\s+/)
    check(type === 'blob' && /^100(?:644|755)$/.test(mode) && row.indexOf('\t') === row.lastIndexOf('\t'),
      '标签中不允许链接、子模块或异常名称')
    const name = sourcePath(raw)
    let parent = ''
    for (const part of name.split('/')) {
      parent += part
      const fold = parent.toLowerCase()
      check(!names.has(fold) || names.get(fold) === parent, '标签含 Windows 下重名的路径')
      names.set(fold,parent)
      parent += '/'
    }
    size += Number(length)
    check(!files.has(name) && size <= limit && files.size < 10000, '标签条目重复或超出源码规模限制')
    files.set(name, {oid,size:Number(length)})
  }
  for (const name of ['LICENSE','README.md','README_zh.md','package.json','package-lock.json','scripts/build.mjs','src/main/index.ts','docs/licenses/SOURCES.json']) {
    check(files.has(name), '标签缺少必要文件 ' + name)
  }
  // Do not run checkout filters or silently omit/substitute files via attributes.
  const attrs = split(git(['check-attr','--source='+commit,'--stdin','-z','filter','working-tree-encoding',
    'export-ignore','export-subst'], [...files.keys()].join('\0')+'\0'))
  for (let i=2; i<attrs.length; i+=3) {
    check(['unspecified','unset'].includes(attrs[i]), '归档不允许过滤器、文件替换或省略规则')
  }
  return files
}

export async function verifyArchive(data, commit, files, version) {
  const expected = new Set([prefix])
  for (const file of files.keys()) {
    let path = prefix
    for (const part of file.split('/').slice(0,-1)) expected.add(path += part + '/')
    expected.add(prefix+file)
  }
  const zip = await yauzl.fromBufferPromise(data, {lazyEntries:true,strictFileNames:true})
  const notices = new Map()
  let sources
  try {
    check(zip.comment === commit && zip.entryCount === expected.size, '归档提交或条目数不匹配')
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName, dir = path.endsWith('/')
      check(expected.delete(path) && Buffer.from(path).equals(entry.fileNameRaw), '归档含额外、重复或异常路径')
      const type = entry.externalFileAttributes >>> 28
      check(!entry.isEncrypted() && (!type || type === (dir ? 4 : 8)), '归档包含加密文件或链接')
      const header = await zip.readLocalFileHeaderPromise(entry)
      const descriptor = entry.generalPurposeBitFlag & 8
      check(header.fileName.equals(entry.fileNameRaw) && header.compressionMethod === entry.compressionMethod &&
        header.generalPurposeBitFlag === entry.generalPurposeBitFlag && (descriptor ||
        (header.crc32 === entry.crc32 && header.compressedSize === entry.compressedSize &&
         header.uncompressedSize === entry.uncompressedSize)), 'ZIP 本地文件头与目录不符')
      if (dir) {
        check(!entry.uncompressedSize && !entry.compressedSize, '归档目录含异常数据')
        continue
      }
      const name = path.slice(prefix.length)
      const {oid,size} = files.get(name)
      const crlf = /\.(?:cmd|ps1)$/i.test(name)
      check(entry.uncompressedSize <= size * (crlf ? 2 : 1), '文件长度超出标签记录 ' + name)
      const body = await buffer(await zip.openReadStreamPromise(entry))
      check(crc32(body) === entry.crc32, 'ZIP CRC 校验失败 ' + name)
      if (screenshot(name)) checkScreenshot(body)
      const text = screenshot(name) ? '' : decode(body)
      check(!text.includes('\0') && !/^\s*-----BEGIN [^\n]*PRIVATE KEY-----/m.test(text), '非源码内容，停止归档')
      if (name === '.npmrc') {
        check(text.trim().split(/\r?\n/).every(line =>
          /^(?:(?:save-exact|audit|fund)=(?:true|false)|registry=https:\/\/registry\.npmjs\.org\/?|fetch-retries=\d+)$/.test(line)),
          '.npmrc 中存在非公开构建选项')
      }
      // The tracked attributes request CRLF in .cmd and .ps1. Git's blobs use LF.
      const blob = crlf ? Buffer.from(text.replaceAll('\r\n','\n')) : body
      const hash = createHash(oid.length === 64 ? 'sha256' : 'sha1').update('blob '+blob.length+'\0').update(blob).digest('hex')
      check(blob.length === size && hash === oid, '文件与版本标签不同 ' + name)
      if (name === 'package.json' || name === 'package-lock.json') {
        const manifest = json(body)
        check(manifest.name === 'super-slime' && manifest.version === version, '标签与版本清单不一致 ' + name)
      }
      if (name === 'docs/licenses/SOURCES.json') sources = json(body)
      if (name.startsWith('docs/licenses/')) notices.set(name, {bytes:body.length,sha256:sha256(body)})
    }
  } finally { zip.close() }
  check(!expected.size && sources && Object.keys(sources).length, '源码或许可清单不完整')
  for (const [file,record] of Object.entries(sources)) {
    const found = notices.get('docs/licenses/'+file)
    check(found && found.bytes === record.bytes && found.sha256 === record.sha256, '第三方许可原文字节不匹配')
  }
  return Object.keys(sources).length
}

const stat = p => lstat(p).catch(e => { if (e.code !== 'ENOENT') throw e })
async function destination(out, create) {
  const rel = relative(root, resolve(root,out))
  check(rel && !rel.startsWith('..') && !rel.includes(':'), '输出目录须位于本项目中')
  let dir = root
  for (const part of rel.split(sep)) {
    check(part && !part.startsWith('.') && !device.test(part) && !/[. ]$/.test(part), '输出目录路径无效')
    dir = join(dir,part)
    if (create && !await stat(dir)) await mkdir(dir)
    const s = await stat(dir)
    check(s?.isDirectory() && !s.isSymbolicLink(), '输出目录不存在或为目录链接')
  }
  return dir
}
async function readRegular(file, max) {
  const s = await stat(file)
  check(s?.isFile() && s.nlink === 1 && s.size <= max, '文件缺失、为链接或超出限制')
  return readFile(file)
}

// Reserve both paths exclusively. Never replace a previous archive or checksum.
async function savePair(entries) {
  for (const [file] of entries) check(!await stat(file), '同名文件已存在，请使用 --check 或另选输出目录')
  const opened = []
  try {
    for (const [file,body] of entries) opened.push({file,body,handle:await open(file,'wx')})
    for (const {handle,body} of opened) await handle.writeFile(body)
  } catch (error) {
    for (const {file,handle} of opened) {
      const info = await handle.stat()
      await handle.close()
      const s = await stat(file)
      if (s?.isFile() && s.nlink === 1 && info.ino && s.ino === info.ino && s.dev === info.dev) await unlink(file)
    }
    throw error
  } finally { await Promise.all(opened.map(f=>f.handle.close())) }
}

async function main() {
  const {values,positionals} = parseArgs({allowPositionals:true, options:{
    tag:{type:'string'}, out:{type:'string',default:'release/源码'}, check:{type:'boolean'}, 'dry-run':{type:'boolean'}, help:{type:'boolean'}
  }})
  if (values.help) return console.log('node scripts/source-archive.mjs [--tag <tag>] [--out release/源码] [--check | --dry-run]')
  check(positionals.length <= 1 && !(positionals.length && values.tag) && !(values.check && values['dry-run']), '参数组合无效，请使用 --help')
  const current = json(await readRegular(join(root,'package.json'),1024*1024))
  const tag = values.tag ?? positionals[0] ?? current.version
  check(tagPattern.test(tag), '请指定与软件版本相符的本地 Git 标签')
  let localRoot
  try { localRoot = git(['rev-parse','--show-prefix']).toString().trim() === '' }
  catch { throw Error('请在有本地 Git 记录的完整开发目录中运行，并确认 Git 可用') }
  check(localRoot, '当前项目并非 Git 仓库根目录，不能使用上层项目的标签')
  const version = tag.replace(/^v/,'')
  let commit
  try { commit = git(['rev-parse','--verify','--quiet','refs/tags/'+tag+'^{commit}']).toString().trim() }
  catch { throw Error('找不到本地版本标签 '+tag+'，不会创建标签或从网络获取') }
  const files = treeFor(commit)
  const changed = split(git(['diff-index','--ignore-submodules=all','--name-only','-z',commit,'--']))
  const extra = split(git(['ls-files','--others','--exclude-standard','--directory','-z']))
  if (current.version !== version || changed.length || extra.length) {
    const sample = changed.filter(name=>files.has(name)).slice(0,5).join('、')
    console.warn('工作区与 '+tag+' 存在差异，已跟踪路径 '+changed.length+' 项，未跟踪条目 '+extra.length+' 项。仅以标签为准。'+sample)
  }
  const leaf = 'super-slime-source.zip'
  const existing = values.check && join(await destination(values.out,false),leaf)
  const data = existing ? await readRegular(existing,limit) :
    git(['-c','core.autocrlf=false','-c','core.eol=lf','archive','--format=zip','-9','--prefix='+prefix,commit])
  const digest = sha256(data), sum = Buffer.from(digest+'  '+leaf+'\n')
  if (existing) check((await readRegular(existing+'.sha256',512)).equals(sum), 'ZIP 与 SHA-256 文件不匹配')
  const count = await verifyArchive(data,commit,files,version)
  check(git(['rev-parse','--verify','refs/tags/'+tag+'^{commit}']).toString().trim() === commit, '标签发生变化，已停止')
  if (!existing && !values['dry-run']) {
    const file = join(await destination(values.out,true),leaf)
    await savePair([[file,data],[file+'.sha256',sum]])
  }
  console.log(tag+' · '+commit+' · '+files.size+' 个源码文件 · '+count+' 份第三方声明')
  console.log((values['dry-run'] ? '预检通过' : existing ? '核验通过' : '已保存')+' '+join(values.out,leaf)+' · '+data.length+' B · SHA-256 '+digest)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error('源码归档失败。'+error.message); process.exitCode=1 })
}
