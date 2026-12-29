$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$PSHOME\Modules;" + $env:PSModulePath
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$version = '1.0.4402.50'
$sha256 = 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
$cache = Join-Path (Get-Location).Path '.cache'
$dir = Join-Path $cache 'WebView2'
$zip = Join-Path $cache 'webview2.zip'
New-Item -ItemType Directory -Force -Path $cache,dist,dist\licenses | Out-Null
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $sha256) {
  $url = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
  & curl.exe -fsSL --retry 3 $url -o "$zip.tmp"
  if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath "$zip.tmp" -Algorithm SHA256).Hash -ne $sha256) { throw 'WebView2 package verification failed.' }
  Move-Item -LiteralPath "$zip.tmp" -Destination $zip -Force
  Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force
}
if (!(Test-Path -LiteralPath "$dir/lib/net462/Microsoft.Web.WebView2.WinForms.dll")) { Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force }
$lib = "$dir/lib/net462"
Copy-Item -LiteralPath "$lib/Microsoft.Web.WebView2.Core.dll","$lib/Microsoft.Web.WebView2.WinForms.dll","$dir/runtimes/win-x64/native/WebView2Loader.dll" -Destination dist -Force
Copy-Item -LiteralPath "$dir/LICENSE.txt" -Destination dist\licenses/WebView2-LICENSE.txt -Force
Copy-Item -LiteralPath "$dir/NOTICE.txt" -Destination dist\licenses/WebView2-NOTICE.txt -Force
Copy-Item -LiteralPath host/App.config -Destination dist\super-slime.exe.config -Force
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$icon = @()
if (Test-Path -LiteralPath dist\super-slime.ico) { $icon = @('/win32icon:dist\super-slime.ico') }
$versionCode = ((Get-Content -Raw -Encoding utf8 -LiteralPath package.json | ConvertFrom-Json).version -split '-')[0]
[IO.File]::WriteAllText("$cache\Version.cs", ('[assembly:System.Reflection.AssemblyTitle("super-slime")][assembly:System.Reflection.AssemblyProduct("super-slime")][assembly:System.Reflection.AssemblyVersion("'+$versionCode+'.0")]'))
& $compiler /nologo /codepage:65001 /target:winexe /platform:x64 /optimize+ /win32manifest:host\app.manifest @icon /out:dist\super-slime.exe /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.Net.Http.dll /resource:host\runtime.json,runtime.json /r:dist\Microsoft.Web.WebView2.Core.dll /r:dist\Microsoft.Web.WebView2.WinForms.dll host\*.cs .cache\Version.cs
if ($LASTEXITCODE -ne 0) { throw 'Failed to compile super-slime.exe.' }


New-Item -ItemType Directory -Path dist\main -Force | Out-Null
$fx="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$win="$env:WINDIR\System32\WinMetadata"
& "$fx\csc.exe" /nologo /codepage:65001 /target:exe /platform:x64 /optimize+ /out:dist\main\matte.exe "/r:$fx\System.Runtime.dll" "/r:$fx\System.Runtime.WindowsRuntime.dll" "/r:$win\Windows.AI.winmd" "/r:$win\Windows.Foundation.winmd" "/r:$win\Windows.Storage.winmd" "/r:$win\Windows.Media.winmd" "/r:$win\Windows.Graphics.winmd" native\Matte.cs .cache\Version.cs
if ($LASTEXITCODE -ne 0) { throw 'Failed to compile Windows ML bridge.' }
