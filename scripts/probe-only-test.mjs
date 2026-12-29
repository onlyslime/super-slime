/**
 * Windows, Node 24. Set SUPER_SLIME_TEST_ENGINES to a local folder containing
 * the pinned Gyan archive if it isn't in .cache/engines. No downloads or dist.
 */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, link, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root=resolve(fileURLToPath(new URL('../',import.meta.url)))
const cache=join(root,'.cache')
const local=resolve(process.env.SUPER_SLIME_TEST_ENGINES||join(cache,'engines'))
const spec=JSON.parse(await readFile(join(root,'docs/cli-assets.json'),'utf8')).ffmpeg
assert.equal(process.platform,'win32')
assert.equal((await stat(join(local,spec.archive))).size,spec.bytes)
await mkdir(cache,{recursive:true})
assert.equal((await realpath(cache)).toLowerCase(),cache.toLowerCase())
const work=await mkdtemp(join(cache,'probe-only-'))
const main=join(work,'临时 服务','main')
const empty=join(work,'空 路径')
const audio=join(work,'静音 片段.wav')
const video=join(work,'蓝色 片段.mp4')
const entry=(list,id)=>list.find(e=>e.id===id)
const steps=(...ids)=>ids.map(id=>({id,options:{}}))

async function bundle(){
  await mkdir(empty)
  await build({
    absWorkingDir:root,entryPoints:{index:'src/main/index.ts',worker:'src/main/worker.ts','plugins/media':'src/plugins/media/index.ts'},
    bundle:true,platform:'node',format:'esm',target:'node24',charset:'utf8',outdir:main,
    external:['sharp','@napi-rs/canvas','pdfjs-dist'],minify:true,splitting:true,
    outExtension:{'.js':'.mjs'},chunkNames:'chunks/[name]-[hash]',
    banner:{js:`import{createRequire as makeRequire}from'node:module';var require=makeRequire(import.meta.url);
      if(process.env.SUPER_SLIME_PROBE_OFFLINE==='1')globalThis.fetch=()=>{console.error('Unexpected network request');process.exit(97)};`}
  })
  const media=await import(pathToFileURL(join(main,'plugins/media.mjs')).href)
  const tools=media.default.map(({run,...meta})=>({...meta,group:'media'}))
  await writeFile(join(main,'tools.json'),JSON.stringify({development:false,tools,version:'probe-test'}),{flag:'wx'})
}

async function service(label,{paths={},bin=empty,folder=local},check){
  const data=join(work,label)
  await mkdir(data)
  await writeFile(join(data,'settings.json'),JSON.stringify({paths,engineFolder:folder}),{flag:'wx'})
  const child=spawn(process.execPath,[join(main,'index.mjs')],{
    cwd:work,windowsHide:true,stdio:'pipe',env:{
      SystemRoot:process.env.SystemRoot,WINDIR:process.env.SystemRoot,PATH:bin,
      ProgramFiles:empty,LOCALAPPDATA:empty,USERPROFILE:work,TEMP:work,TMP:work,
      SUPER_SLIME_DATA:data,SUPER_SLIME_DOCUMENTS:work,SUPER_SLIME_PROBE_OFFLINE:'1'
    }
  })
  const closed=once(child,'close')
  const pending=new Map(),tasks=new Map(),installs=[]
  let stderr=''
  child.stderr.on('data',buf=>{stderr+=buf})
  child.once('close',code=>{
    for(const item of pending.values())item.reject(Error(`Service exited ${code}. ${stderr}`))
  })
  createInterface({input:child.stdout}).on('line',line=>{
    const {id,result,error,event,data}=JSON.parse(line)
    if(event==='installation'&&data?.progress===0)installs.push(data.id)
    if(event==='task')tasks.set(data.id,data)
    if(!pending.has(id))return
    const call=pending.get(id)
    pending.delete(id)
    if(error)call.reject(Error(error))
    else call.resolve(result)
  })
  function rpc(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=randomUUID()
      pending.set(id,{resolve,reject})
      child.stdin.write(JSON.stringify({id,method,params})+'\n')
    })
  }
  const prepare=async(...ids)=>(await rpc('prepare',{request:randomUUID(),steps:steps(...ids),files:[]})).engines
  async function run(id,file,options={}){
    const task=await rpc('submit',{steps:[{id,options}],files:[file],text:'',folder:join(data,'测试 输出')})
    for(let i=0;i<750&&!tasks.get(task)?.ended;i++)await delay(20)
    const state=tasks.get(task)
    assert.equal(state?.status,'done',state?.error||state?.message)
    return rpc('result',{id:task})
  }
  try{
    const boot=await rpc('boot')
    assert.equal(boot.root,data)
    await check({rpc,prepare,run,installs,initial:boot.engines})
    console.log('PASS',label,'·',installs.length,'local install(s)')
  }finally{
    child.stdin.end()
    assert.equal((await closed)[0],0,stderr)
  }
}

try{
  await bundle()
  let ffmpeg,ffprobe
  await service('两项均缺失并取消排队的语音工具',{},async({prepare,installs,initial,rpc})=>{
    for(const id of ['ffmpeg','ffprobe'])assert.equal(entry(initial,id).path,undefined)
    const active=Promise.all([prepare('video.convert'),prepare('audio.convert')])
    const request=randomUUID()
    const cancelled=assert.rejects(rpc('prepare',{request,steps:steps('audio.transcribe'),files:[]}),/已停止准备/)
    await rpc('prepare.cancel',{request})
    const [results]=await Promise.all([active,cancelled])
    for(const list of results)for(const id of ['ffmpeg','ffprobe'])assert.equal(entry(list,id).source,'managed')
    ffmpeg=entry(results[0],'ffmpeg').path
    ffprobe=entry(results[0],'ffprobe').path
    assert.deepEqual(installs,['ffmpeg'])
  })
  // Only the service's SHA-256 verified package provides the test executables.
  function sample(filter,codec,file){
    execFileSync(ffmpeg,['-loglevel','error','-n','-f','lavfi','-i',filter,'-c',codec,file],{cwd:work,windowsHide:true})
  }
  sample('anullsrc=r=16000:cl=mono:d=1','pcm_s16le',audio)
  sample('color=c=blue:s=96x64:r=4:d=1','mpeg4',video)
  const bin=join(work,'独立 FFprobe'),probe=join(bin,'ffprobe.exe')
  await mkdir(bin)
  await link(ffprobe,probe)
  const missing=join(empty,'ffmpeg.exe')
  const broken=join(empty,'ffprobe.exe')
  await service('仅 PATH 有 FFprobe',{bin,folder:''},async({prepare,run,installs})=>{
    const list=await prepare('audio.info')
    assert.equal(entry(list,'ffprobe').source,'system')
    assert.equal(entry(list,'ffmpeg').path,undefined)
    assert.match((await run('audio.info',audio)).table.rows[0][4],/16000 Hz/)
    assert.deepEqual(installs,[])
  })
  // An unrelated CLI would acquire an error if preparation probed all paths.
  const unused=join(empty,'whisper-cli.exe')
  await writeFile(unused,'invalid exe',{flag:'wx'})
  await service('自定义 FFprobe 与非必需的损坏 CLI',{paths:{ffprobe:probe,whisper:unused}},async({prepare,run,rpc,installs})=>{
    for(const tool of ['audio.info','video.info']){
      const list=await prepare(tool)
      assert.equal(entry(list,'ffprobe').path,probe)
      assert.equal(entry(list,'ffmpeg').path,undefined)
    }
    assert.match((await run('video.info',video)).table.rows[0][4],/96 × 64/)
    assert.deepEqual(installs,[])
    const list=await prepare('audio.convert','audio.info')
    assert.equal(entry(list,'ffmpeg').source,'managed')
    assert.equal(entry(list,'ffprobe').source,'custom')
    assert.equal(entry(list,'ffprobe').path,probe)
    assert.equal(entry(list,'whisper').error,undefined)
    assert.equal((await rpc('boot')).settings.paths.ffprobe,probe)
    const out=await run('audio.convert',audio,{format:'wav',sampleRate:'44100',mono:true})
    const converted=await readFile(out.files[0])
    assert.equal(converted.toString('ascii',0,4),'RIFF')
    assert.equal(converted.readUInt32LE(24),44100)
    await prepare('video.convert')
    assert.deepEqual(installs,['ffmpeg'])
  })
  await service('无关 FFmpeg 路径失效',{paths:{ffmpeg:missing,ffprobe:probe},folder:''},async({prepare,run,installs})=>{
    await prepare('video.info')
    assert.match((await run('video.info',video)).table.rows[0][4],/96 × 64/)
    await assert.rejects(prepare('video.convert'),/FFmpeg.*设置 → 组件/)
    assert.deepEqual(installs,[])
  })
  const ffmpegOnly=join(work,'独立 FFmpeg','ffmpeg.exe')
  await mkdir(dirname(ffmpegOnly))
  await link(ffmpeg,ffmpegOnly)
  await service('仅自定义 FFmpeg',{paths:{ffmpeg:ffmpegOnly}},async({prepare,run,installs})=>{
    const list=await prepare('video.info')
    assert.equal(entry(list,'ffmpeg').path,ffmpegOnly)
    assert.equal(entry(list,'ffprobe').source,'managed')
    assert.match((await run('video.info',video)).table.rows[0][4],/96 × 64/)
    await prepare('video.convert')
    assert.deepEqual(installs,['ffmpeg'])
  })
  await service('必需 FFprobe 失效和恢复',{paths:{ffprobe:broken},folder:''},async({prepare,rpc,run,installs})=>{
    await assert.rejects(prepare('audio.info'),/FFprobe.*设置 → 组件/)
    await assert.rejects(prepare('audio.convert'),/FFprobe.*设置 → 组件/)
    await writeFile(broken,'invalid exe',{flag:'wx'})
    assert.ok(entry(await rpc('engines'),'ffprobe').error)
    await assert.rejects(prepare('video.info'),/FFprobe.*设置 → 组件/)
    await assert.rejects(prepare('audio.convert'),/FFprobe.*设置 → 组件/)
    await copyFile(ffprobe,broken)
    assert.equal(entry(await rpc('engines'),'ffprobe').error,undefined)
    assert.equal(entry(await prepare('audio.info'),'ffprobe').path,broken)
    assert.match((await run('audio.info',audio)).table.rows[0][4],/16000 Hz/)
    assert.deepEqual(installs,[])
  })
  const corrupt=join(work,'已损坏','ffprobe.exe')
  await mkdir(dirname(corrupt))
  await writeFile(corrupt,'invalid exe',{flag:'wx'})
  await service('冷启动自定义 FFprobe 无法运行',{paths:{ffprobe:corrupt},folder:''},async({rpc,prepare,installs})=>{
    await assert.rejects(prepare('audio.convert'),/FFprobe.*设置 → 组件/)
    await assert.rejects(prepare('audio.info'),/FFprobe.*设置 → 组件/)
    await rpc('engine.path',{id:'ffprobe',path:probe})
    assert.equal(entry(await prepare('video.info'),'ffprobe').path,probe)
    assert.deepEqual(installs,[])
  })
}finally{
  // This is the random scratch directory created by this test alone.
  assert.equal(dirname(work),cache)
  assert.match(basename(work),/^probe-only-[A-Za-z0-9]{6}$/)
  assert.equal((await realpath(work)).toLowerCase(),work.toLowerCase())
  await rm(work,{recursive:true,maxRetries:4,retryDelay:200})
}
