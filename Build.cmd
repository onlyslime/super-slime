@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto :failed
node -e "process.exit(+process.versions.node.split('.')[0]>=24?0:1)"
if errorlevel 1 goto :failed
if not exist "node_modules\esbuild\package.json" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto :failed
)
call npm.cmd run package
if errorlevel 1 goto :failed
node scripts\ready.mjs
if errorlevel 1 goto :failed
echo release\super-slime\super-slime.exe and release\super-slime.zip are ready.
exit /b 0
:failed
echo Build failed. Check Node.js 24+, .NET Framework 4.8 and the output above.
pause
exit /b 1
