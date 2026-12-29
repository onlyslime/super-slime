# 手机端语音转写

「工具 → 音视频」中的「音频转文字」和「视频语音转字幕」均为实验功能，适合听写清晰的单人短句。所有识别都在设备上完成。只读取所选文件，无需麦克风、摄像头或付费接口。

1. 选一份 1 至 30 秒、最大 16 MiB 的本地文件。首次选好文件后自动获取并校验 Whisper 引擎和多语言模型，三个组件共约 35.3 MiB。下载失败可点「从文件导入」，选择下表中的三个原件。两项工具共用缓存，之后可断网识别。
2. 短句建议直接选讲话语言。可选自动检测、中文、英语、日语、韩语、法语、德语、西班牙语、意大利语或葡萄牙语。按原语言转写，不翻译。
3. 选择 TXT、SRT 或 WebVTT，保持应用在前台。音频默认 TXT，视频默认 SRT。识别结束后可复制文字、核对分段起止时间，或另存带 `_转写` 后缀的 UTF-8 文件。
4. 校对姓名、数字、同音字和时间码。量化小模型可能漏字、误写、生成录音中没有的内容，或在中文结果中混用繁简字。停顿、重叠说话、音乐和噪声都会影响效果。结果只适合作为草稿。[Whisper 模型说明](https://github.com/openai/whisper/blob/main/model-card.md)也列出了识别错误与跨语言差异。

已有内封文字字幕的视频可直接使用[视频提取字幕](mobile-subtitles.md)，避免再次语音识别。

## 设备与格式

- 需支持模块 Worker、WebAssembly、Web Audio 和本地 Blob 地址的现代 WebView。运行时会申请约 512 至 615 MiB 的 WebAssembly 线性内存，此外还需要浏览器、解码和模型数据空间。线性内存大小不等于设备实际常驻内存。低内存设备可能在运行中被系统回收。
- 音频候选格式为 WAV、MP3、M4A、AAC、OGG、Opus、FLAC、WebA，视频为 MP4、M4V、WebM、MOV、OGV。能否读取取决于系统解码器和媒体内部编码。仅处理浏览器能读取的单声道或双声道音轨，双声道取平均。没有多音轨选择功能。
- 视频需有明确总时长、正常画面，且音轨与画面从头同步。单边最多 4096 像素，总计最多 900 万像素。音频解码结果与容器时长相差超过 150 毫秒时拒绝生成视频字幕。不能可靠还原多段剪辑和特殊音轨偏移。
- 一次只运行一份转写，音频与视频共享该限制。取消后终止工作线程并释放本次使用的 Blob 地址，不产生半成品。系统解码若已开始，浏览器可能在后台完成解码，结果会被丢弃。组件校验逐份限时 30 秒，模型初始化与识别合计限时 120 秒。

## 选型与来源

[whisper.cpp](https://github.com/ggml-org/whisper.cpp) 有约 5.65 万颗星，提供多语言离线推理和量化模型。[Transformers.js](https://github.com/huggingface/transformers.js) 也能在浏览器部署语音模型，需额外管理通用模型运行时和相应权重。这里选择 whisper.cpp 的单线程 WebAssembly 版本，配合 [whisper.node](https://github.com/mybigday/whisper.node) 的现成浏览器发行物。后者的社区规模较小，固定到实际通过 CSP 和离线测试的预发布版本，升级时需要重跑真实语音用例。

| 组件 | 来源 | 字节 | 许可 |
| --- | --- | ---: | --- |
| `whisper-js` | [@fugood/node-whisper-wasm 1.2.0-rc.3](https://registry.npmjs.org/@fugood/node-whisper-wasm/-/node-whisper-wasm-1.2.0-rc.3.tgz) 的 `wasm/whisper-node.js` | 128,967 | MIT |
| `whisper-wasm` | 同一 npm 发行物的 `wasm/whisper-node.wasm` | 4,732,910 | MIT |
| `whisper-model` | [ggml-tiny-q5_1.bin](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin) 多语言版 | 32,152,673 | MIT |

资源清单见 [scripts/mobile-assets.json](../scripts/mobile-assets.json)，宿主按需获取并核对版本。工具在识别前再校验所有资源的长度与 SHA-256。任何一项校验失败都不会执行该组件。模型读取自本地字节，临时写入工作线程的内存文件系统，载入后立即解除文件引用。WebView 需允许 `worker-src blob:`、脚本加载本地 Blob 和 `wasm-unsafe-eval`，无需 `unsafe-eval`。

工具 ID 为 `audio.transcribe` 和 `video.transcribe`。复用 `av.ts` 解码到 16 kHz、转单声道并检查静音与无效采样。视频工具运行时无需额外的 Mediabunny 或 FFmpeg。识别按模型分段输出，结束时间限制在实际音频范围内。超出 240 段、单段超过 4,096 个 UTF-16 码元或合计超过 16,384 个码元时拒绝导出。

## 回归方法

开发环境需要 Windows 桌面 SAPI 的 zh-CN 与 en-US 语音包、本地 Edge、FFmpeg 和 FFprobe。可以通过 `SUPER_SLIME_TEST_EDGE`、`SUPER_SLIME_TEST_FFMPEG` 和 `SUPER_SLIME_TEST_FFPROBE` 指定路径。若手头已有三份经过校验的原件，将文件直接放入 `.cache/mobile-assets`，或指定 `SUPER_SLIME_MOBILE_ASSETS`。缺少时可通过 `node scripts/mobile-assets.mjs --prepare` 联网准备项目的测试资源。测试命令本身离线运行。

```powershell
node --test tests/mobile-speech.test.mjs
$env:SUPER_SLIME_TEST_FILM_ESM = '1'
node --test tests/mobile-speech.test.mjs
```

真实语音回归使用本机合成的两段自写句子。由 FFmpeg 生成纯色画面，测试脚本使用 Mediabunny 在内存中封装带音轨的视频，再用 FFprobe 独立读取导出的字幕并比对每段起点与时长。测试不读取私有音频，也不持久化录音。

Windows Edge 159.0.4402.78 的 390 × 844 离线触摸视口中，IIFE 和分块 ESM 各 10 组通过。普通话双声道 WAV 与 WebM Opus 均识别出“今天天气很好”和“北京”，分为三段。“语音识别测试”出现同音误写。英文 WAV 与 MP4 AAC 均识别出测试句中的两个关键短语，MP4 使用自动语言检测。其他语言未做逐语种准确率评估。

另测空文件、格式、超时长、体积、无音轨、音画不同长、静音、并发限制、丢失或损坏的三项资源、禁用 WebAssembly、拒绝创建 Worker、超时、识别中取消及资源释放。核对原件摘要、任务进度和网页请求，没有发现原文件变更或外部网络请求。实际 Android 机型的内存压力、速度和系统解码能力仍需在目标设备确认。
