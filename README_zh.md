# super-slime

[English](README.md) · **简体中文**　|　[下载](https://github.com/onlyslime/super-slime/releases/latest) · [许可](LICENSE)

一款轻量的 Windows 和 Android 本地工具箱。拖入两份 PDF 就能合并，选中两篇文稿就能对比，也可以批量缩放照片。文件在设备上处理，界面使用简体中文。

| Windows | Android |
| --- | --- |
| [![Windows 工具目录](docs/screenshots/windows-tools.png)](docs/screenshots/windows-tools.png) | [![Android 首页](docs/screenshots/android.png)](docs/screenshots/android.png) |

[桌面首页](docs/screenshots/windows.png) · [深色主题](docs/screenshots/windows-dark.png) · [拖入 PDF](docs/screenshots/windows-files.png) · [手机工具](docs/screenshots/android-tools.png) · [手机文件匹配](docs/screenshots/android-files.png)

## 下载与使用

| 平台 | 下载 | 使用方法 |
| --- | --- | --- |
| Windows x64 | [super-slime.zip](https://github.com/onlyslime/super-slime/releases/latest/download/super-slime.zip) | 完整解压到可写目录，双击 `super-slime.exe`。需要 WebView2 和 .NET Framework 4.8。 |
| Android 8 及以上 | [super-slime.apk](https://github.com/onlyslime/super-slime/releases/latest/download/super-slime.apk) | 用系统安装器打开 APK。建议及时更新 Android System WebView。 |

[发布页](https://github.com/onlyslime/super-slime/releases/latest)提供 SHA-256 校验文件。Windows 程序未做代码签名，APK 使用本地开发证书。Android 已通过安装包内页面和 JVM 测试，仍待真机验证。

1. **选择文件。** 拖到首页，或点搜索框右侧的文件夹图标。可以分批添加，点文件名展开列表，调整顺序或移除单项。点「重选」换一批。
2. **查找工具。** 点搜索框就能看到收藏和常用工具。试试「压缩图片」、`tpys`、`.json` 或 `PNG 转 JPG`。指定目标格式时，打开匹配的转换工具会预选本次格式。Windows 按 `Ctrl + K` 搜索，按 `Ctrl + O` 选文件。
3. **重复使用。** 在「工作流」中串联图片缩放、格式转换、添加水印等操作。保存后可对下一批文件重复执行，在「任务」里看进度。

## 本地处理与按需下载

首页、搜索和工具目录可以离线使用。轻量工具直接运行，缺少的库、字体、引擎和模型在用到时下载，校验后留在本机。Windows 首次需要后台服务时会查找 Node.js 24 或更高版本，缺少时可下载应用专用副本。升级时请保留 `Data` 目录。

无需注册。组件来源会收到下载请求。查询论文时，确认后才会向 Crossref 发送当前 DOI。文件处理默认导出副本，保留原件。

[Windows 说明](docs/windows.md) · [Android 说明](docs/android.md) · [完整功能表](docs/coverage.md) · [离线导入组件](docs/modules.md) · [工作流](docs/workflows.md)

## 从源码构建

在 Windows x64 环境安装 Node.js 24 或更高版本。构建 Android 另需 Python 3.9 或更高版本和 [Android 构建工具](docs/android.md)。在项目根目录打开 PowerShell 执行以下命令。

```powershell
npm.cmd ci
.\Build.cmd
.\Build-Android.cmd
```

运行 `.\Start.cmd` 启动桌面程序。ZIP 和 APK 会生成在 `release/` 目录。新机器首次构建 Android 会生成独立签名，请妥善保管签名文件。

运行 `npm.cmd test` 和 `npm.cmd run test:mobile` 分别测试两端。完成两端构建后可运行 `npm.cmd run test:release`。部分集成测试依赖外部引擎，详见测试报告。

[架构](ARCHITECTURE.md) · [插件开发](docs/plugins.md) · [测试报告](TEST_REPORT.md) · [开源项目调研](OPEN_SOURCE_RESEARCH.md)

## 许可

super-slime 的原创部分采用 [MIT + No Capture 许可](LICENSE)（MITNC），源码公开，使用和再分发受许可条款约束。背景见[许可上游](https://github.com/the-shop/mitnc)。第三方代码、字体、模型和工具保留各自许可。

[Windows 许可清单](THIRD_PARTY_LICENSES.md) · [Android 许可清单](docs/android-licenses.md) · [分发复核](docs/license-review.md)
