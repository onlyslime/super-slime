@echo off
setlocal
cd /d "%~dp0"
if not exist "release\super-slime\super-slime.exe" (
  call "%~dp0Build.cmd"
  if errorlevel 1 exit /b 1
)
start "" "%~dp0release\super-slime\super-slime.exe" %*
exit /b 0
