import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { Context } from '../../shared/plugin.js'
import { MiB } from './common.js'

// Only call with static scripts declared by the Windows plugins. Never append
// a user-provided command or filename. Keep stderr out of task logs.
export async function queryWindows<T>(ctx:Context,script:string,values:Record<string,string>={}):Promise<T> {
  if (process.platform !== 'win32' || !process.env.SystemRoot) throw new Error('该工具需要 Windows')
  ctx.signal.throwIfAborted()
  const systemRoot = process.env.SystemRoot
  const system32 = join(systemRoot,'System32')
  const psRoot = join(system32,'WindowsPowerShell','v1.0')
  const env:NodeJS.ProcessEnv = {
    SystemRoot:systemRoot, WINDIR:systemRoot, SystemDrive:process.env.SystemDrive,
    USERPROFILE:process.env.USERPROFILE, ProgramData:process.env.ProgramData,
    ProgramFiles:process.env.ProgramFiles, LOCALAPPDATA:process.env.LOCALAPPDATA, APPDATA:process.env.APPDATA,
    PSModulePath:join(psRoot,'Modules'), PATH:[system32,psRoot,systemRoot].join(';'),
    TEMP:ctx.tempDir, TMP:ctx.tempDir, ...values
  }
  const code = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    script,
    'ConvertTo-Json -InputObject $result -Compress -Depth 6'
  ].join('\r\n')
  return new Promise<T>((accept,reject)=>{
    execFile(join(psRoot,'powershell.exe'), ['-NoLogo','-NoProfile','-NonInteractive','-Command',code],
      {windowsHide:true, shell:false, timeout:40000, encoding:'utf8', env, cwd:ctx.tempDir,
        maxBuffer:8*MiB, signal:ctx.signal},(error,stdout)=>{
        if (ctx.signal.aborted) return reject(new Error('已取消系统查询'))
        if (error) {
          return reject(new Error(error.killed?'Windows 查询超时，请稍后重试':
            'Windows 查询失败，请检查 PowerShell、CIM 服务或本机运行策略'))
        }
        try { accept(JSON.parse(stdout.replace(/^\ufeff/,'')) as T) }
        catch { reject(new Error('无法读取 Windows 返回的结果')) }
      })
  })
}
