// Run the installed Windows application twice using an isolated WebView2 profile.
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const test=(exe,label,args,env)=> {
  const raw=execFileSync(process.execPath,['scripts/ui-test.mjs',resolve(exe),label,...args],{
    env,encoding:'utf8',windowsHide:true,timeout:180000,stdio:['ignore','pipe','inherit']
  })
  process.stdout.write(raw)
  return raw
}
const exe=process.argv[2]||'dist/super-slime.exe'
const first=test(exe,'cold-first',['--cold'],process.env)
const data=/^Cold data (.+?)\r?$/m.exec(first)?.[1]
assert.ok(data)
test(exe,'cold-restart',['--cold','--reopen'],{...process.env,SUPER_SLIME_COLD_DATA:data})
