@echo off
setlocal
chcp 65001 >nul
set "PYTHONUTF8=1"
where py.exe >nul 2>nul
if errorlevel 1 goto usepython
for %%v in (3 3.14 3.13 3.12 3.11 3.10 3.9) do (
    py -%%v -B -c "import sys; sys.exit(int(sys.version_info < (3,9)))" >nul 2>nul
    if not errorlevel 1 (
        set "pythonver=%%v"
        goto usepy
    )
)
goto usepython
:usepy
py -%pythonver% -B "%~dp0build.py" %*
exit /b %errorlevel%
:usepython
python.exe -B "%~dp0build.py" %*
exit /b %errorlevel%
