import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {zipSync} from 'fflate'
import sharp from 'sharp'

// Synthetic, local inputs only. The user's files, microphone, and media library
// aren't used by these tests.
function voiceClip(){
  const script=[
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$s=New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$stream=New-Object System.IO.MemoryStream',
    'try{',
    '$voice=$s.GetInstalledVoices() | Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.Name -like "en-*"} | Select-Object -First 1',
    'if(!$voice){throw "English test voice missing"}',
    '$s.SelectVoice($voice.VoiceInfo.Name)',
    '$s.SetOutputToWaveStream($stream)',
    '$s.Speak("Hello everyone. Today is a beautiful day. This is a test of the local speech recognition system.")',
    '$s.SetOutputToNull()',
    '[Convert]::ToBase64String($stream.ToArray())',
    '}finally{$s.Dispose();$stream.Dispose()}'
  ].join('\n')
  const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {encoding:'ascii',windowsHide:true,maxBuffer:6*1024**2,timeout:40000})
  const buffer=Buffer.from(output.trim(),'base64')
  assert.equal(buffer.subarray(0,4).toString(),'RIFF')
  return {name:'清晰 朗读.wav',mimeType:'audio/wav',buffer}
}

export async function exerciseMobileExtras({page,search,choose,press,shot,back,allowed,requests}){
  const ids=Object.values(allowed)
  const select=async(key,sample,format)=>{
    const before=requests.length
    const group=ids.filter(a=>a.format===format)
    assert.equal(group.length,3)
    await search(key,key)
    await page.waitForTimeout(350)
    assert.equal(requests.length,before,'打开工具未选择文件，不能传输模型')
    await choose([sample])
    await page.locator('.picked .file-item').filter({hasText:sample.name}).waitFor()
    await page.waitForFunction(names=>{
      const problem=document.querySelector('.action-footer .error')
      if(problem)throw Error(problem.textContent)
      try{return names.every(name=>window.__slimeVendor(name) instanceof Blob)}catch{return false}
    },group.map(a=>a.id),{timeout:350000})
    await page.getByRole('button',{name:'开始处理',exact:true}).waitFor({timeout:12000})
    assert.deepEqual(requests.slice(before).sort(),group.map(a=>a.id).sort())
  }
  const execute=async()=>{
    await press('开始处理')
    await page.locator('.result,.action-footer .error').first().waitFor({timeout:110000})
    if(await page.locator('.action-footer .error').count())throw Error(await page.locator('.action-footer .error').innerText())
    const saved=page.waitForEvent('download')
    await page.locator('.download').first().click()
    return readFile(await (await saved).path())
  }
  const image=await sharp(Buffer.from(
    '<svg width="420" height="320"><rect width="420" height="320" fill="white"/><circle cx="210" cy="160" r="115" fill="#d14932"/></svg>'
  )).png().toBuffer()
  await select('image.cutout',{name:'红球 白底.png',mimeType:'image/png',buffer:image},'matte')
  const matte=await execute()
  const {data,info}=await sharp(matte).raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([info.width,info.height,info.channels],[420,320,4])
  assert.ok(data[3]<32&&data[(160*420+210)*4+3]>200)
  await shot('cutout')
  await back()
  const clip=voiceClip()
  await select('audio.transcribe',clip,'speech')
  await page.getByLabel('讲话语言',{exact:true}).selectOption('en')
  await page.getByLabel('导出格式',{exact:true}).selectOption('srt')
  const subtitle=(await execute()).toString('utf8')
  assert.match(subtitle,/00:00:\d\d,\d\d\d --> 00:00:\d\d,\d\d\d/)
  assert.match(subtitle,/beautiful|everyone|speech recognition/i)
  await shot('transcript')
  await back()
  console.log('抠图像素与英语合成录音字幕回读，模型仅在选择输入后加载通过')

  const zip=Buffer.from(zipSync({'相片/聚会 样本.jpg':image,'说明 文字.txt':Buffer.from('test')}))
  for(const key of ['file.tree','file.space']){
    await search(key,key)
    await choose([{name:'家庭 资料.zip',mimeType:'application/zip',buffer:zip}])
    await press('分析 ZIP')
    await page.locator('.result').waitFor()
    assert.match(await page.locator('.result').innerText(),/相片/)
    await shot(key)
    await back()
  }
  console.log('浏览器模式目录树与一级空间统计使用同一个中文 ZIP 通过')
  return async()=>{
    const before=requests.length
    await search('audio.transcribe','audio.transcribe')
    await choose([clip])
    await page.locator('.picked .file-item').filter({hasText:clip.name}).waitFor()
    await page.getByLabel('讲话语言',{exact:true}).selectOption('en')
    const text=(await execute()).toString('utf8')
    assert.match(text,/beautiful|everyone|speech recognition/i)
    await back()
    assert.equal(requests.length,before)
    console.log('断网重载后本地转写再次成功')
  }
}
