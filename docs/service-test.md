# Windows 程序包验收

在 Windows x64 上使用 Node.js 24 或更高版本。下面的命令从源码根目录运行。首次安装 npm 依赖和准备构建工具可能需要联网。

## 验收入口

```powershell
npm.cmd ci --no-audit --no-fund
npm.cmd run package
node scripts/test-packages.mjs --verify-only
npm.cmd run test:packages
```

安装依赖后可从打包命令开始。`npm.cmd run package` 生成 `release/super-slime.zip`、相邻的 `.sha256` 和构建记录 `.cache/windows.json`。这一步不更新正在使用的程序目录。

| 命令 | 检查内容 |
| --- | --- |
| `node scripts/test-packages.mjs --verify-only` | 核对压缩包、文件清单、独立解压结果及说明链接。模拟新装、重复运行和升级，验证保留数据、拒绝覆盖修改过的程序文件。不开窗口 |
| `node scripts/test-packages.mjs` | 增加 Windows 界面测试，包括首次准备、中断和复用 |
| `npm.cmd run test:packages` | 执行 `--full`，增加完整界面流程和本地服务测试 |

[验收脚本](../scripts/test-packages.mjs)在临时目录解压程序。模拟升级使用独立副本，包含合成的 `Data/settings.json` 和额外文件，不读取日常使用的配置。要比较两个实际构建间的缓存复用，在部署更新前运行 `node scripts/upgrade-test.mjs`，或依次传入旧 ZIP 路径和新 ZIP 路径。

## 单独复测本地服务

将已核验的 ZIP 解压到临时目录。在 PowerShell 中运行以下命令。`--no-engines` 可单独验证缺少外部引擎时的行为。

```powershell
$folder = Join-Path $env:TEMP ('super-slime 服务 ' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $folder | Out-Null
tar.exe -xf .\release\super-slime.zip -C $folder
$program = Join-Path $folder 'super-slime'
node scripts/service-test.mjs $program --no-engines
node scripts/service-test.mjs $program
```

[服务测试](../scripts/service-test.mjs)使用运行脚本的 Node.js 启动解压目录中的 `main/index.mjs`。界面和缺失 Node.js 的首次启动由其他测试覆盖。上面手动创建的解压目录会保留。

### 如何隔离

- 每轮测试在独立目录生成文字、文档、图片和媒体样本。服务的数据、用户目录、文档和临时路径均重定向到本次测试区。任务由真实队列和工作进程处理。
- 第一次启动时，对照 `main/library.json`、`package-lock.json` 与 `node_modules` 校验版本、文件长度和 SHA-256。仅对匹配的请求，用本机的 npm 原件模拟网络响应。其他 `fetch` 请求会失败。此项不代表 CDN 连通性测试。
- 首次运行核对 7 个库和 20 份 KaTeX 字体各读取一次。重启时清空允许列表，并把工具仓库和引擎来源切换为空目录，确认已经使用的功能仍可离线运行。
- 可选引擎从项目的 `.cache/engines` 读取原始发行文件，安装和卸载只发生在本轮测试区。缺少文件、系统语音或其他前提时，终端会列出跳过项。**跳过的项目不计入通过数。**
- 观察工作进程的退出和托管库的真实加载路径。若 Sharp、Canvas 或 PDF.js 误用了源码树中的依赖，验证会失败。通过后清理本轮服务测试目录，失败则保留现场并打印路径。

### 核对内容

| 范围 | 验证点 |
| --- | --- |
| 首次使用 | 启动时缓存为空。并行准备、共享、清理、取消、缺包和损坏模块均按预期处理 |
| 任务与工作流 | JSON Lines → YAML → CSV → Markdown 表格 → 编辑器。检查大整数、中文和表情。取消排队或运行中的任务后可按条件重试 |
| 文件与文档 | 检查中文空格路径、重名输出、失败回滚、CSV 和 PNG 并发导出、PDF 页数与水印、DOCX 回读。只提取文字时不加载 Word 导出核心 |
| 隐私与清理 | 任务历史不包含测试正文和原始错误输入，重启后会话结果不可访问。核对工作进程退出和临时目录释放 |
| 可选组件 | 按本地文件覆盖 Sharp、U²-NetP、Canvas、PDF.js、Tesseract、Pandoc、fd、ripgrep、FFmpeg、whisper.cpp 和模型。FFprobe 与 FFmpeg 一起安装 |

### 视频转字幕

该组还需要 Windows PowerShell、System.Speech 及本机英语或普通话离线语音。准备 [FFmpeg 9.1](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) 的 `ffmpeg-9.1-essentials_build.7z`、[whisper.cpp b5907](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) 的 `whisper-bin-x64.zip` 和 [ggml-tiny.bin](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-tiny.bin)。固定大小和摘要见[服务脚本](../scripts/service-test.mjs)的 `mediaPins`。

测试用系统语音合成一句话，生成带声轨的视频，再提取 16 kHz 单声道 WAV。核对解码后的音频内容、字幕文本、SRT 编号及时间顺序。重启后再次运行「视频转字幕」，检查缓存复用和进程释放。长视频、方言和真实噪声环境需要另行评估。

当前构建的实际执行范围见[测试报告](../TEST_REPORT.md)。
