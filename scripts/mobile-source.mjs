// No cookies, ambient credentials or arbitrary redirects. Keep the short-lived
// location in memory only, never include its query in diagnostics.
export const modelURL='https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin'
export const modelCDN='https://us.aws.cdn.hf.co/xet-bridge-us/641ab5d15d107c5c5f346372/3e8822ab7e529860cd1844c54901cab7615db4e74c414caf40131e17036794d3'
import {execFile,spawnSync} from 'node:child_process'
import {promisify} from 'node:util'

export async function requestVendor(unit,signal=AbortSignal.timeout(300_000)){
  try{return await direct(unit,signal)}
  catch(error){
    // CLI/test fixture only. urllib on Windows uses the OS network configuration.
    // Reuse the project's fixed model request, including the exact redirect policy.
    if(unit.id!=='whisper-model'||unit.url!==modelURL||signal.aborted)throw error
    const source='import sys;sys.path.insert(0,"research");from mobile_ml import get,HF_URL;sys.stdout.buffer.write(get(HF_URL,32152673))'
    const candidates=process.platform==='win32'?
      [...['3','3.14','3.13','3.12','3.11','3.10','3.9'].map(v=>['py','-'+v]),['python.exe']]:[['python3']]
    const chosen=candidates.find(([bin,...flags])=>spawnSync(bin,[...flags,'-B','-c','import sys;sys.exit(int(sys.version_info<(3,9)))'],
      {windowsHide:true,stdio:'ignore',timeout:5000}).status===0)
    if(!chosen)throw error
    const [python,...args]=chosen
    const {stdout}=await promisify(execFile)(python,[...args,'-B','-c',source],
      {windowsHide:true,encoding:'buffer',timeout:180000,signal,maxBuffer:32152674})
    if(stdout.length!==unit.size)throw Error('官方语音模型长度变化')
    console.log('whisper-model · 使用系统网络配置获取同一官方文件')
    return new Response(stdout,{status:200})
  }
}
async function direct(unit,signal){
  const options={credentials:'omit',referrerPolicy:'no-referrer',redirect:'manual',signal,headers:{'accept-encoding':'identity'}}
  const model=unit.id==='whisper-model'&&unit.url===modelURL
  if(!model&&!unit.url.startsWith('https://cdn.jsdelivr.net/npm/'))throw Error('来源不在组件清单内')
  let response=await fetch(unit.url,options)
  if(model&&response.status===302){
    const target=response.headers.get('location')
    await response.body?.cancel()
    if(!target?.startsWith(modelCDN+'?')||target.length>8192||target.includes('#'))throw Error('模型来源发生变化，可从本机导入')
    response=await fetch(target,options).catch(()=>{throw Error('模型下载暂不可用')})
  }
  if(response.status!==200||!response.body){await response.body?.cancel();throw Error('组件服务返回 '+response.status)}
  return response
}
