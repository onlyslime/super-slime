import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import './runtime-parts.mjs'
const root='.cache/runtime-tests'
const archives=process.env.SUPER_SLIME_RUNTIME_ARCHIVES||'.cache/engines'
const exe=join(root,'TransferTest.exe')
const csc=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')
const run=(bin,args)=>execFileSync(bin,args,{windowsHide:true,stdio:'inherit',timeout:150000})
await mkdir(root,{recursive:true})
run(csc,['/nologo','/codepage:65001','/target:exe','/platform:x64','/optimize+','/out:'+exe,
  '/r:System.Web.Extensions.dll','/r:System.IO.Compression.dll','/r:System.Net.Http.dll',
  '/resource:'+join('host','runtime.json')+',runtime.json',join('host','RuntimeCache.cs'),join('host','RuntimeDownload.cs'),join('tests','TransferTest.cs')])
run(exe,[root,'host/runtime.json',archives])
