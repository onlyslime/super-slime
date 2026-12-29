@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 goto :failed
node -e "process.exit(+process.versions.node.split('.')[0]>=24?0:1)"
if errorlevel 1 goto :failed
if not exist "node_modules\@jitsi\rnnoise-wasm\package.json" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto :failed
)
call npm.cmd run build:mobile
if errorlevel 1 goto :failed
call android\build.cmd %*
if errorlevel 1 goto :failed
echo super-slime.apk and its SHA-256 file are ready in release.
exit /b 0
:failed
echo Build failed. Check Node.js 24+, Python 3.9+ and the output above.
pause
exit /b 1
