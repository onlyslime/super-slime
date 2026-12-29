import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {test} from 'node:test'
import {Profile,readJSON} from '../src/main/profile.js'
import {preferences,optionDefaults} from '../src/shared/preferences.js'
import type {Tool} from '../src/shared/plugin.js'

test('Windows 配置与历史兼容 UTF-8、有 BOM 的 UTF-8 及 UTF-16 两种字节序',()=>{
  const raw={favorites:['dev.json'],workflows:[],output:'D:\\照片 资料',disabled:['dev.sql']}
  const str=JSON.stringify(raw)
  for(const input of [Buffer.from(str),Buffer.from('\ufeff'+str),Buffer.from('\ufeff'+str,'utf16le'),Buffer.from('\ufeff'+str,'utf16le').swap16()])
    assert.deepEqual(readJSON(input),raw)
  assert.throws(()=>readJSON(Buffer.from([0,255,241])))
})
test('不可读配置只在下次写入时保留原始字节，清空历史不产生备份',async t=>{
  const root=await mkdtemp(join(tmpdir(),'super-slime 配置测试 '))
  t.after(async()=>{
    assert.equal(dirname(root),resolve(tmpdir()))
    assert.ok(root.startsWith(join(tmpdir(),'super-slime 配置测试 ')))
    await rm(root,{recursive:true,force:true,maxRetries:3})
  })
  const bad=Buffer.from('{"favorites":[')
  const source=join(root,'settings.json')
  await writeFile(source,bad)
  await writeFile(join(root,'history.json'),bad)
  const profile=new Profile(root)
  assert.deepEqual(profile.load('settings',{}),{})
  assert.deepEqual(profile.load('history',[]),[])
  assert.equal((await readdir(root)).length,2)
  profile.save('history',[])
  assert.deepEqual(await readFile(source),bad)
  profile.save('settings',{theme:'dark'})
  profile.save('settings',{theme:'light'})
  const repairs=(await readdir(root)).filter(s=>s.includes('recovery'))
  assert.equal(repairs.length,1)
  assert.match(repairs[0],/^settings\.recovery-[0-9a-f-]+\.json$/)
  assert.deepEqual(await readFile(join(root,repairs[0])),bad)
  assert.deepEqual(new Profile(root).load('settings',{}),{theme:'light'})
  assert.equal((await readdir(root)).length,3)
})
test('偏好字段独立恢复，拒绝畸形列表、非布尔系统开关和跨会话确认状态',()=>{
  const flow={id:'one',name:'中文',steps:[{id:'dev.json',options:{}},{id:'dev.base64',options:{}}]}
  const p=preferences({favorites:['dev.sql',null,'dev.sql'],disabled:null,recent:{},workflows:[null,flow,{id:17}],tray:'on',theme:'dark',
    config:{'science.doi':{confirm:true},'system.windows':{confirm:true},'dev.lines':{order:'asc'}},paths:{bad:17,ffmpeg:'D:\\应用\\ffmpeg.exe'},zoom:12})
  assert.deepEqual(p.favorites,['dev.sql'])
  assert.equal(p.theme,'dark')
  assert.equal(p.tray,false)
  assert.equal(p.zoom,1)
  assert.deepEqual(p.disabled,[])
  assert.deepEqual(p.recent,[])
  assert.deepEqual(p.config,{'dev.lines':{order:'asc'}})
  assert.deepEqual(p.workflows,[flow])
  assert.deepEqual(p.paths,{ffmpeg:'D:\\应用\\ffmpeg.exe'})
})
test('只保留有效可见的工具默认参数，恢复时忽略旧版本残留字段',()=>{
  const tool:Tool={name:'测试表单',id:'sample',icon:'File',description:'',category:'other',input:'files',output:'files',
    fields:[
      {key:'size',label:'长度',type:'number',default:120,min:1,max:1600,step:1,required:true},
      {key:'input',label:'引用',type:'file',required:true},
      {key:'content',label:'详情',type:'textarea',required:true},
      {key:'flag',label:'切换',type:'checkbox',default:false},
      {key:'opt',label:'选项',type:'text',showIf:{key:'flag',value:true},required:true}
    ]}
  assert.deepEqual(optionDefaults(tool,{size:'',flag:false,content:'内容',input:'C:\\文件',other:'旧项'}),{size:120,flag:false})
  for(const size of ['',1.2,0,1800])assert.throws(()=>optionDefaults(tool,{size},true),/长度/)
  assert.deepEqual(optionDefaults(tool,{size:123,flag:false,content:'私有',input:'D:\\测试',opt:'不显示'},true),{size:123,flag:false})
  assert.deepEqual(optionDefaults(tool,{size:234,flag:true,opt:'水印'},true),{size:234,flag:true,opt:'水印'})
})
