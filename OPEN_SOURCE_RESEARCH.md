# super-slime 开源项目调研

**调研日期为 2026-12-27（UTC）**。覆盖 96 个 GitHub 项目，包括需求列出的 17 个项目。产品优先考虑本地处理、可维护的插件接口和两端首次启动体积。以下是选型记录，实际集成、版本和随包许可分别以 [测试报告](TEST_REPORT.md)、[Windows 清单](THIRD_PARTY_LICENSES.md)、[Android 清单](docs/android-licenses.md) 和锁文件为准。

## 实施建议

1. 采用 C# WinForms（.NET Framework 4.8）与 WebView2，React + TypeScript 负责本地交互，Node 24 独立进程调用 SDK 与 CLI。WebView2 Evergreen 在 Windows 11 通常可复用，仍需启动检测和缺失提示。[Microsoft 运行时指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)
2. 轻量通用能力优先采用成熟库。拼音索引用 pinyin-pro，模糊匹配用 Fuse，文件用 Node 流和专用 ZIP 库。外部程序按绝对路径和参数数组调用，设取消、超时与输出上限。
3. FFmpeg、Pandoc、Tesseract、whisper.cpp 等只在相关功能确有需要时接入。组件界面区分“本机已安装”和“本应用管理”，禁止在首次启动时静默下载大引擎、模型或字体。
4. 工具类产品主要用于研究操作设计。避免整套复制第三方程序，也不将网页工具换皮后联网处理用户文件。离线预览需同时限制远程资源加载和宿主桥权限。

## 读表方法

- 项目名链接指向官方 GitHub 仓库，许可名称链接到上游声明、项目许可说明或保留的原文。对于通过已安装 npm 包核对的项目，[许可快照](research/licenses.json) 还列出压缩包文件路径和摘要。多数项目的 Stars 与最近推送取自 [GitHub 仓库 API](https://docs.github.com/en/rest/repos/repos#get-a-repository) 的 stargazers_count 和 pushed_at。RNNoise 两项及 0.10 的五项语音研究使用 GitHub 项目页和 Activity 页公开字段，另记默认分支最后提交日期。采集时仅 googlefonts/nunito 已归档。推送可能来自非默认分支或自动化，不能推断最新稳定版日期或质量。
- 标注 MB 的发行物采用 GitHub Release 页面展示值，版本或体积可点击复查。优先选择 Windows x64 对应安装包、便携包或命令行程序，均不含后续模型下载。部分项目 latest 标签仅提供源码或指向历史版本。
- 标注 MiB/KiB 的 npm 值取自官方注册表 dist.unpackedSize，含源码、声明、映射文件等，未计传递依赖。gif.js 的历史归档缺少该字段，按锁定 SHA-512 校验 npm 原包后求和普通文件字节数。平台二进制另列，不能把各值相加当作最终压缩包体积。PyPI 为 wheel 下载字节数，1 MiB = 1,048,576 字节。本机 EXE、DLL 按文件长度测量。未实测时明确标记。
- “优先”“候选”“按需”代表集成建议。“参考”仅研究操作，“备选”“暂缓”表示现阶段成本或风险较高。星数为生态指标之一。ZIP 读写等专业库虽低于 1,000 星，但逐条流处理与依赖简单更适合本工具的约束。

## 桌面产品与交互设计

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [microsoft/PowerToys](https://github.com/microsoft/PowerToys) | 143,059 | 2026-12-26 | [MIT](https://raw.githubusercontent.com/microsoft/PowerToys/main/LICENSE) | [v0.103.3551](https://github.com/microsoft/PowerToys/releases/tag/v0.103.3551)，用户 x64 安装包 301 MB | 原生 Windows 模块与启动器，研究快捷键冲突和单模块设置 | 参考。功能成熟，整个套件过重，避免接入系统钩子。 |
| [DevToys-app/DevToys](https://github.com/DevToys-app/DevToys) | 32,436 | 2026-09-29 | [MIT](https://raw.githubusercontent.com/DevToys-app/DevToys/main/LICENSE.md) | [1.0.13.0](https://github.com/DevToys-app/DevToys/releases/tag/v1.0.13.0)，MSIX 159 MB | Windows 桌面、扩展接口。研究输入识别、即时文本操作 | 参考。工具体验统一，直接扩展会继承其运行时和 UI 模型。该体积是 GitHub Latest 标记的旧稳定包。 |
| [CorentinTh/it-tools](https://github.com/CorentinTh/it-tools) | 41,601 | 2026-12-19 | [GPL-3.0](https://raw.githubusercontent.com/CorentinTh/it-tools/main/LICENSE) | [2024.10.22](https://github.com/CorentinTh/it-tools/releases/tag/v2024.10.22-7ca5933)，静态 ZIP 3.88 MB | 浏览器可离线托管。研究文本转换器与工具检索 | 参考。覆盖广，直接移植会引入 Vue 和 GPL 代码。仅借鉴通用操作方式。 |
| [Flow-Launcher/Flow.Launcher](https://github.com/Flow-Launcher/Flow.Launcher) | 16,453 | 2026-12-25 | [MIT](https://raw.githubusercontent.com/Flow-Launcher/Flow.Launcher/dev/LICENSE) | [2.1.4](https://github.com/Flow-Launcher/Flow.Launcher/releases/tag/v2.1.4)，便携 ZIP 196 MB | Windows 快速启动、插件和搜索。可通过独立插件唤起应用 | 参考。键盘交互值得复用，常驻更多进程与默认热键冲突需避免。 |
| [Tichau/FileConverter](https://github.com/Tichau/FileConverter) | 16,013 | 2026-10-22 | [GPL-3.0](https://raw.githubusercontent.com/Tichau/FileConverter/integration/LICENSE.md) | [2.2](https://github.com/Tichau/FileConverter/releases/tag/v2.2)，x64 MSI 57.7 MB | Windows 资源管理器右键菜单、转换预设与批处理 | 参考。成熟外壳扩展需要安装及额外引擎，避免默认改注册表。 |

## 文档、PDF、OCR

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [Stirling-Tools/Stirling-PDF](https://github.com/Stirling-Tools/Stirling-PDF) | 99,948 | 2026-12-26 | [MIT + 多目录独立许可](https://raw.githubusercontent.com/Stirling-Tools/Stirling-PDF/main/LICENSE) | [3.6.3](https://github.com/Stirling-Tools/Stirling-PDF/releases/tag/v3.6.3)，MSI 244 MB，server JAR 249 MB | Windows 桌面或本地服务器 REST，页面、OCR、压缩等 | 暂缓。功能覆盖大，但 JVM、额外进程及不同目录条款增加成本，不复制其代码或打包服务器。 |
| [jgm/pandoc](https://github.com/jgm/pandoc) | 47,398 | 2026-12-27 | [GPL-2.0-or-later](https://raw.githubusercontent.com/jgm/pandoc/main/COPYING.md) | [3.15](https://github.com/jgm/pandoc/releases/tag/3.15)，x64 ZIP 44.1 MB | Windows pandoc CLI。Markdown、DOCX、HTML 等转换 | 按需。转换链成熟，PDF 输出还取决于具体排版引擎。按本地路径调用，限制网络资源。 |
| [tesseract-ocr/tesseract](https://github.com/tesseract-ocr/tesseract) | 78,114 | 2026-12-25 | [Apache-2.0](https://raw.githubusercontent.com/tesseract-ocr/tesseract/main/LICENSE) | [5.5.6](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.6)，w64 安装包 19.6 MB，另需语言包 | Windows tesseract CLI，本地图片 OCR，PDF 须先渲染 | 按需。CPU 即可运行，中文依赖 chi_sim。扫描质量影响识别，安装包与语言数据分别核验。 |
| [qpdf/qpdf](https://github.com/qpdf/qpdf) | 5,709 | 2026-12-25 | [Apache-2.0](https://raw.githubusercontent.com/qpdf/qpdf/main/LICENSE.txt) | [12.4.4](https://github.com/qpdf/qpdf/releases/tag/v12.4.4)，MSVC x64 ZIP 17.6 MB | Windows CLI，校验、重写、页面编排、结构压缩 | 备选。复杂 PDF 的结构处理成熟，无法替代栅格渲染。首批优先减少原生引擎数量。 |
| [pdfcpu/pdfcpu](https://github.com/pdfcpu/pdfcpu) | 8,954 | 2026-11-02 | [Apache-2.0](https://raw.githubusercontent.com/pdfcpu/pdfcpu/master/LICENSE.txt) | [0.16.4](https://github.com/pdfcpu/pdfcpu/releases/tag/v0.16.4)，x64 ZIP 6.76 MB | Windows Go CLI，旋转、拆合、水印、附件和优化 | 备选。单程序体积小，跨版本命令与字体配置仍需回归。与现有页面功能重合。 |
| [PaddlePaddle/PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | 95,033 | 2026-12-03 | [Apache-2.0](https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/LICENSE) | [3.8.0](https://github.com/PaddlePaddle/PaddleOCR/releases/tag/v3.8.0) 包 144 KiB，PaddlePaddle 3.3.1 CP312 CPU 轮包 99.9 MiB，另有模型 | Windows Python SDK 或独立本地服务，中文 OCR、表格和版面 | 暂缓。中文文档能力强，Python 环境、模型、推理引擎和内存需求较高。需离线模型管理。 |
| [Hopding/pdf-lib](https://github.com/Hopding/pdf-lib) | 8,731 | 2024-07-17 | [MIT](https://raw.githubusercontent.com/Hopding/pdf-lib/master/LICENSE.md) | [pdf-lib 1.17.1](https://registry.npmjs.org/pdf-lib/1.17.1) 18.56 MiB | Node / Web，页面复制、编辑、图文、元数据 | 优先。纯 JS、免安装。2024 年后仓库推送稀少，需锁版本并测试加密、损坏、大文件和字体限制。 |
| [mozilla/pdf.js](https://github.com/mozilla/pdf.js) | 54,324 | 2026-12-25 | [Apache-2.0，内嵌代码另计](https://raw.githubusercontent.com/mozilla/pdf.js/master/LICENSE) | [pdfjs-dist 6.5.438](https://registry.npmjs.org/pdfjs-dist/6.5.438) 35.87 MiB，手机两份 JS 共 1,865,360 字节 | Node 与移动 WebView 中读取 PDF、渲染和提取文字 | Windows 按需获取完整组件，手机仅使用主模块和 Worker。部分文件依赖外部字库、CMap 或 WASM，手机可能无法完整呈现。 |
| [Brooooooklyn/canvas](https://github.com/Brooooooklyn/canvas) | 2,390 | 2026-12-24 | [MIT + Chromium 条款](https://raw.githubusercontent.com/Brooooooklyn/canvas/main/LICENSE) | [@napi-rs/canvas 1.2.1](https://registry.npmjs.org/@napi-rs%2fcanvas/1.2.1) 182.2 KiB + [@napi-rs/canvas-win32-x64-msvc 1.2.1](https://registry.npmjs.org/@napi-rs%2fcanvas-win32-x64-msvc/1.2.1) 36.90 MiB | Windows x64 N-API/Skia 画布，为 PDF.js 提供 Node 端光栅化 | 按需安装。无需本机编译，原生模块较大。保留 Skia、ICU 等独立声明与对应源码链接。 |
| [oschwartz10612/poppler-windows](https://github.com/oschwartz10612/poppler-windows) | 1,669 | 2026-11-18 | [打包脚本 MIT，依赖另计](https://raw.githubusercontent.com/oschwartz10612/poppler-windows/master/LICENSE) | [26.09.0-0](https://github.com/oschwartz10612/poppler-windows/releases/tag/v26.09.0-0)，ZIP 41.7 MB | 第三方 Windows Poppler 包，可独立调用 pdftotext / pdfimages / pdftoppm | 备选。命令齐全，打包仓库许可不覆盖 Poppler 和所有 DLL。未核清全包前不得随软件分发。 |

### Android 离线 OCR

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [naptha/tesseract.js-core](https://github.com/naptha/tesseract.js-core) | 199 | 2026-03-25 | [Apache-2.0](docs/licenses/ocr/core-Apache-2.0.txt)，编译依赖另计 | [tesseract.js-core 7.0.0](https://registry.npmjs.org/tesseract.js-core/7.0.0) 解包 43.17 MiB。只用原版 JS 89,271 字节和 WASM 2,857,601 字节 | WebView 通过 TesseractCore、TessBaseAPI 使用 SIMD、LSTM。Windows 继续调用本地 Tesseract CLI | Tesseract.js 官方项目的底层模块，免装完整 JS 封装层。仅供手机 PDF 识别，需要 WebAssembly SIMD 支持。 |
| [naptha/tessdata](https://github.com/naptha/tessdata) | 205 | 2024-05-11 | [当前仓库 Apache-2.0](docs/licenses/ocr/naptha-tessdata-Apache-2.0.txt)，两个 npm 包元数据标 MIT | [@tesseract.js-data/chi_sim 1.0.0](https://registry.npmjs.org/@tesseract.js-data%2fchi_sim/1.0.0) 解包 20.87 MiB，[@tesseract.js-data/eng 1.0.0](https://registry.npmjs.org/@tesseract.js-data%2feng/1.0.0) 解包 13.23 MiB。选用 gzip 文件分别为 1,718,768 字节和 2,952,873 字节 | WebView 解压后加载 `4.0.0_best_int` 的简体中文和英文模型。Windows 原生程序另管数据目录 | 使用官方维护者发布的按语言拆分包，避免下载全语种模型。区分 npm 包声明和原模型条款。 |
| [tesseract-ocr/tessdata_best](https://github.com/tesseract-ocr/tessdata_best) | 1,624 | 2024-03-09 | [Apache-2.0](docs/licenses/ocr/tessdata_best-Apache-2.0.txt) | 手机使用经上游整数化后的模型，解压后中文 2,471,033 字节、英文 5,199,098 字节 | Windows 原生 Tesseract 和 WebAssembly 均支持 LSTM。原始浮点文件与手机所选版本有区别 | 原模型提供方。手机采用整数化版本减少体积，只运行 LSTM。中文和英文识别准确性取决于扫描质量及版式。 |
| [DanBloomberg/leptonica](https://github.com/DanBloomberg/leptonica) | 2,118 | 2026-12-26 | [BSD-2-Clause](docs/licenses/ocr/Leptonica-LICENSE.txt) | 1.83.0，已计入上述 WebAssembly 的上游编译范围，未独立计量 | Windows 原生库及 WebAssembly 均支持图像读取和预处理 | 上游使用的成熟 C 库，手机不另带 DLL。图像编解码依赖各有许可，保留原声明。 |

四项共 7,618,513 字节。APK 不附带这些资源。首次识别时按语言获取，也可由用户手动导入。核对 [GitHub 对应提交和子模块](research/assets.json)、[npm 归档与文件摘要](research/packages.json) 及 jsDelivr 原件。具体分发边界见 [许可复核](docs/license-review.md)。可分别运行 `py -B research/sizes.py --verify-cdn tesseract.js-core "@tesseract.js-data/chi_sim" "@tesseract.js-data/eng"` 与 `py -B research/collect.py --part assets naptha/tesseract.js-core naptha/tessdata` 更新核对数据。

## 图片、音视频与字幕

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [ImageMagick/ImageMagick](https://github.com/ImageMagick/ImageMagick) | 18,164 | 2026-12-27 | [ImageMagick License](https://raw.githubusercontent.com/ImageMagick/ImageMagick/main/LICENSE) | [7.1.2-39](https://github.com/ImageMagick/ImageMagick/releases/tag/7.1.2-39)，Q16 HDRI 便携 x64 7z 11.8 MB | Windows magick CLI，高级图像合成、格式识别、特效 | 备选。格式广，delegate、策略和字体影响结果。常规批处理优先使用进程内 sharp。 |
| [lovell/sharp](https://github.com/lovell/sharp) | 32,966 | 2026-12-22 | [Apache-2.0，Windows 二进制另计](https://raw.githubusercontent.com/lovell/sharp/main/LICENSE) | [sharp 0.35.6](https://registry.npmjs.org/sharp/0.35.6) 947.3 KiB + [@img/sharp-win32-x64 0.35.6](https://registry.npmjs.org/@img%2fsharp-win32-x64/0.35.6) 19.11 MiB | Windows x64 N-API。缩放、转码、水印、拼接、裁剪、动图处理 | 按需安装。批处理性能好，按目标平台选择二进制。需审查附带库和元数据保留策略。 |
| [libvips/libvips](https://github.com/libvips/libvips) | 11,918 | 2026-12-23 | [LGPL-2.1-or-later](https://raw.githubusercontent.com/libvips/libvips/master/LICENSE) | 已计入 sharp Windows 平台包 | Windows DLL，经 sharp 调用，按需读取和多线程图像处理 | 优先复用。流式管线有利于控制内存，原生依赖须保留可替换性和对应源码信息。 |
| [FFmpeg/FFmpeg](https://github.com/FFmpeg/FFmpeg) | 70,663 | 2026-12-27 | [LGPL-2.1+，具体构建可适用 GPL](https://raw.githubusercontent.com/FFmpeg/FFmpeg/master/LICENSE.md)，选用的 Windows 包标记为 GPLv3 | [Gyan 9.1 Essentials](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) 7z 34.97 MiB，解出 ffmpeg 105.47 MiB、ffprobe 105.26 MiB | Windows CLI，转封装、转码、滤镜、提帧、音频处理及探测 | 按需。优势是通用和成熟，编解码器取决于构建。支持本地程序或按 [CLI 记录](docs/cli-assets.json) 获取上游发行物，避免重打包。 |
| [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp) | 56,493 | 2026-12-11 | [MIT，模型另核](https://raw.githubusercontent.com/ggml-org/whisper.cpp/master/LICENSE) | [v1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6) 指向 [b5907](https://github.com/ggml-org/whisper.cpp/releases/expanded_assets/b5907) CPU x64 ZIP 8.74 MB，tiny 75 MiB，base 142 MiB | Windows whisper-cli，离线语音转写、SRT/VTT，可先用 FFmpeg 转 WAV | 按需。无须上传音频，模型可能远大于工具本身。中文应选多语模型，CPU 速度因机器而异。 |

### Android 可选语音降噪

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [xiph/rnnoise](https://github.com/xiph/rnnoise) | 6,021 | 2025-02-22 | [代码 BSD-3-Clause](docs/licenses/rnnoise/RNNoise-COPYING.txt)，模型单独核查 | [0.2 系列源码](https://github.com/xiph/rnnoise/tree/372f7b4b76cde4ca1ec4605353dd17898a99de38)，构建时下载模型归档 22,270,507 字节 | C 语言逐帧语音降噪，Windows 可构建本地库。Android 通过下列单文件 WASM 模块复用 | 面向语音，无法保证所有噪声或录音条件下的效果。默认分支维护频率较低，固定来源，不直接分发权重。 |
| [jitsi/rnnoise-wasm](https://github.com/jitsi/rnnoise-wasm) | 196 | 2026-12-23 | [Apache-2.0 及原始 MIT 通知](https://github.com/jitsi/rnnoise-wasm/blob/cb529a59a8478fe604e57986fc96afdaecfa6fb7/LICENSE) | [@jitsi/rnnoise-wasm 0.2.1](https://registry.npmjs.org/@jitsi%2frnnoise-wasm/0.2.1) 解包 1.98 MiB | 兼容支持 WebAssembly 的浏览器和 WebView。Android 音频降噪按需获取同步版，Windows 沿用 FFmpeg | 体积小，不需额外原生接口。最近仓库活动与默认分支不同，后者最后提交为 2025-02-03。上游异步版使用旧模型，不混用。 |

实际选用 [rnnoise-sync.js](https://cdn.jsdelivr.net/npm/@jitsi/rnnoise-wasm@0.2.1/dist/rnnoise-sync.js)，1,933,102 字节，SHA-256 为 `05a553f523d59502d133a6d05dbf1878137c9e7bcff06edf5561f7001b62f95f`。同一脚本中已包含 1,440,118 字节 WASM 和权重。[上游提交](https://github.com/jitsi/rnnoise-wasm/tree/cb529a59a8478fe604e57986fc96afdaecfa6fb7) 固定的 Xiph 子模块在编译时读取[模型 0b50c45](https://media.xiph.org/rnnoise/models/rnnoise_data-0b50c45.tar.gz)。[核对脚本](research/rnnoise.py) 在内存中比较生成的 C 权重与发行文件，43 个完整数组逐字节匹配，另有 7 个浮点备选数组未匹配，对应的量化数组全部匹配。未读取或执行训练检查点中的序列化对象。

该模型归档内未见独立权重许可。[上游问题 284](https://github.com/xiph/rnnoise/issues/284) 和 [286](https://github.com/xiph/rnnoise/issues/286) 均在等待澄清。APK 未附带实现和权重，按用户选择从指定源获取，也可导入同一原件。在适用许可范围内本机处理有权使用的音频，避免分享缓存。详见[分发复核](docs/license-review.md)。

## 主体分割与移动端图像、视频处理

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [danielgatis/rembg](https://github.com/danielgatis/rembg) | 26,420 | 2026-12-26 | [MIT，仅限程序](https://github.com/danielgatis/rembg/blob/main/LICENSE.txt) | [rembg 2.0.98](https://pypi.org/project/rembg/2.0.98/#files) wheel 78.2 KiB，未含 Python、运行时及模型 | Windows 可调用 Python 库或 CLI，支持批处理、蒙版与多种分割模型 | 参考预处理规范，按需获取上游托管的轻量权重。不安装 Python 和整套 rembg 推理环境。代码授权与模型来源分开核对。 |
| [xuebinqin/U-2-Net](https://github.com/xuebinqin/U-2-Net) | 9,919 | 2024-06-26 | [Apache-2.0，数据集另计](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE) | 作者列出 U²-NetP 原始 .pth 约 4.7 MB。实际选择 [rembg v0.0.0 的 u2netp.onnx](https://github.com/danielgatis/rembg/releases/tag/v0.0.0)，4,574,861 字节 | Windows 11 使用系统 WinML 本地运行 ONNX 模型，提取主体透明度 | 按需选用轻量模型，适合清晰主体。仓库近期更新少，320 × 320 推理可能损失细发和半透明细节。转换权重来源链仍需留意。 |
| [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) | 326 | 2026-12-27 | [MIT，所带依赖另计](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) | [v1.32.0](https://github.com/microsoft/onnxruntime/releases/tag/v1.32.0) 官方 Windows x64 ZIP 96,945,131 字节，92.45 MiB | Windows 原生及 C# API 可部署独立推理环境，支持多种执行提供程序 | Windows 作为兼容性备选，Android 选用下文的 Web 版。独立版本便于固定算子支持，增加二进制和许可负担。当前调用 Windows 自带的 WinRT 接口，未捆绑此 ZIP。 |
| [jnordberg/gif.js](https://github.com/jnordberg/gif.js) | 4,998 | 2023-10-06 | [MIT](https://github.com/jnordberg/gif.js/blob/55bdbfea897753787fd2f4efc62f144371351522/README.md#license) 与 [NeuQuant 独立声明](https://github.com/jnordberg/gif.js/blob/55bdbfea897753787fd2f4efc62f144371351522/src/TypedNeuQuant.js) | [gif.js 0.2.0](https://registry.npmjs.org/gif.js/0.2.0) npm 解包 2.95 MiB，原始 Worker 16,636 字节 | 可在 Windows 浏览器和 Android WebView 中编码 GIF。只为手机引入编码 Worker | 纯 JS、依赖小，可离线使用。上游长期未更新，保留三个原始文件头后输入为 18,690 字节。需限制像素、帧数和内存，桌面沿用现有媒体组件。 |
| [Vanilagy/mediabunny](https://github.com/Vanilagy/mediabunny) | 7,707 | 2026-12-16 | [MPL-2.0](https://github.com/Vanilagy/mediabunny/blob/4a470008c6ec73c0ae614d7446e84374f78770ac/LICENSE)，参考实现另核 | [mediabunny 1.66.8](https://registry.npmjs.org/mediabunny/1.66.8) npm 解包 11.48 MiB，原版浏览器模块 767,157 字节 | 纯 TypeScript 读写媒体容器，配合 WebCodecs 执行转码、裁剪和缩放。Windows 新版 Chromium 及 Android WebView 取决于设备编解码能力 | Windows 沿用 FFmpeg。手机使用官方 ESM，按需下载或手动导入，核对摘要后在本机使用。PCM 参考实现授权未明确，APK 不附带该模块。 |

### 手机视频组件的源码与许可

[对应提交](https://github.com/Vanilagy/mediabunny/tree/4a470008c6ec73c0ae614d7446e84374f78770ac) 的 `src/` 中 68 个文件与 npm 原包一致。浏览器发行物还涉及 `shared/` 中的 5 个文件，仅给出 npm 归档会遗漏这部分源码。应用内另列完整源码地址、上游版权、MPL 全文和参考来源。固定的 `dist/bundles/mediabunny.min.mjs` 的 SHA-256 为 `e3792bdb58f6ea8de3d74a30b380057661a7621447a54df21090a0b3c8da8d8b`。

[PCM 转换代码](https://github.com/Vanilagy/mediabunny/blob/4a470008c6ec73c0ae614d7446e84374f78770ac/src/pcm.ts) 指向 [dystopiancode/pcm-g711](https://github.com/dystopiancode/pcm-g711/tree/5b8cc6a247c6eb4ee35dfb25904a89042a91438f)，未查到明确的独立再分发授权。按 [许可复核](docs/license-review.md) 保留参考声明，避免在 APK 和独立 HTML 内嵌入该模块。可用输出格式由系统实际支持的编解码器决定。

### 权重来源和适用范围

- [U²-Net 作者答复](https://github.com/xuebinqin/U-2-Net/issues/208) 说明原仓库发布的模型与代码遵循同一许可，并确认 U²-Net 和 U²-NetP 的训练集为 DUTS。作者建议在应用中引用项目或论文。原模型应署名 Xuebin Qin 等，论文见 [U²-Net: Going Deeper with Nested U-Structure for Salient Object Detection](https://arxiv.org/abs/2005.09007)。训练数据条款独立，不能凭代码许可推断数据集的权利。
- [rembg 作者说明](https://github.com/danielgatis/rembg/issues/837) 明确指出模型文件不在 rembg 的 MIT 许可范围内，托管不改变上游授权。对话中涉及转换记录缺失的具体回复针对较大的 `u2net.onnx`。截至采样，关于较小 `u2netp.onnx` 的后续询问尚无逐文件权利确认。当前仅允许用户从上游按需取得。主包不携带也不代为镜像该权重。若未来要重发，应重新核实转换来源、模型与训练数据条件、所需声明及修改标记。
- [rembg 接入代码](https://github.com/danielgatis/rembg/blob/v2.0.98/rembg/sessions/u2netp.py) 指向 [上游资产](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx)，其 MD5 与本机样本一致。GitHub 资产编号 85857953 未提供 SHA-256。本机样本测得 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`，与 [组件描述](src/shared/subject-model.json) 对应，仅用于固定内容和检查文件完整性。
- [WinML 适配器](native/Matte.cs) 调用 [Windows.AI.MachineLearning](https://learn.microsoft.com/en-us/uwp/api/windows.ai.machinelearning.learningmodel?view=winrt-26100) 并使用 CPU。按 [ONNX 数据结构](https://github.com/onnx/onnx/blob/main/onnx/onnx.proto) 读取该模型可见标准域 opset 11。[微软版本表](https://learn.microsoft.com/en-us/windows/ai/windows-ml/onnx-versions) 列出 Windows 10 2004 支持至 opset 9，Windows 11 所列范围到 12。系统提供接口不保证能执行任意模型，旧系统可使用纯色背景移除。
- Windows 线上版也不下载单独的 ONNX Runtime 发行包。表中 ONNX Runtime 的 Stars 保留[当次 GitHub API 快照](research/github.json)读数，推理方案主要按模型兼容、部署体积和系统可用性筛选。

### Android 单线程推理与语音转写

| 项目 | Stars | 最近推送 | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [openai/whisper](https://github.com/openai/whisper) | 115,865 | 2026-08-31 | [MIT，代码和原始模型](docs/licenses/mobile-ml/openai-whisper-MIT.txt) | [GGML 多语言 tiny Q5_1](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1) 为 32,152,673 字节，Windows 使用的非量化 tiny 为 77,691,713 字节 | Windows 原实现可用 Python 与 PyTorch。两端复用 whisper.cpp 和转换模型 | 选择体积更小的手机权重，支持中英文。量化及小模型会影响准确率，中文实测有错字。 |
| [mybigday/whisper.node](https://github.com/mybigday/whisper.node) | 9 | 2026-12-01 | [MIT](docs/licenses/mobile-ml/whisper-node-MIT.txt) | [@fugood/node-whisper-wasm 1.2.0-rc.3](https://registry.npmjs.org/@fugood%2fnode-whisper-wasm/1.2.0-rc.3) 解包 10,080,852 字节，选用单线程 JS 与 WASM 共 4,861,877 字节 | Windows 有 Node 接口，Android 仅加载浏览器 Worker 绑定 | 采用这个低星预发布版的原因是它通过了禁止通用脚本求值、没有共享内存的实测。固定摘要，显式激活，升级要复查接口和内存。 |
| [mybigday/whisper.rn](https://github.com/mybigday/whisper.rn) | 815 | 2026-12-01 | [MIT](docs/licenses/mobile-ml/whisper-rn-MIT.txt) | [实际子模块提交](https://github.com/mybigday/whisper.rn/tree/4b48946fa56332632f522e5197628024905f9cce) 对应源归档 5,267,538 字节 | React Native 绑定面向 Android 和 iOS。Windows 使用独立 CLI | 追踪 WASM 绑定实际采用的 whisper.cpp、ggml 和 VAD 来源。无需在应用中引入 React Native。 |
| [huggingface/transformers.js](https://github.com/huggingface/transformers.js) | 16,533 | 2026-12-23 | [Apache-2.0](https://github.com/huggingface/transformers.js/blob/87805fb5be2eed9b7a857b824720a7ceb0bdf284/LICENSE) | [4.3.2](https://registry.npmjs.org/@huggingface%2ftransformers/4.3.2) 解包 9,990,867 字节，浏览器入口 456,110 字节，推理引擎与权重另计 | Windows 浏览器或 Node 可选，支持语音和视觉模型 | 备选。模型生态丰富，但多份 ONNX、分词器和配置文件让离线导入及升级更繁琐。 |
| [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | 16,918 | 2026-12-26 | [Apache-2.0](https://github.com/k2-fsa/sherpa-onnx/blob/372085d359e260744843084ba9f5849a62ff96cb/LICENSE) | [2.0.4 Node 层](https://registry.npmjs.org/sherpa-onnx-node/2.0.4) 解包 75,280 字节，[Windows x64 原生包](https://registry.npmjs.org/sherpa-onnx-win-x64/2.0.4) 另计 24,531,005 字节，未计模型 | Windows 和 Android 均提供原生接入，另有浏览器示例 | 备选。适合语音流式应用，当前短音频和视频字幕由同一个单线程引擎覆盖，避免新增原生 ABI 和模型体系。 |

- Android 智能抠图三个原件合计 **19,500,737 字节**。[onnxruntime-web 1.31.1](https://registry.npmjs.org/onnxruntime-web/1.31.1) 解包 150,622,959 字节，实际仅取 JS 和 WASM 共 14,925,876 字节。[模型镜像](https://registry.npmjs.org/@rmbg%2fmodel-u2netp/0.0.1) 未声明许可，只读取与 Windows 所用 rembg 原件完全一致的 4,574,861 字节 ONNX 权重，不加载该包的 JS。
- Android 转写三个原件合计 **37,014,550 字节**。APK 不内置这六份文件。可按需取得，也支持手动导入。使用前在本机检查固定长度和 SHA-256。浏览器仿真中语音引擎的线性内存升至约 614 MiB，低内存真机仍需实测。
- 详见[独立实验、原件和限制](docs/android-ml-evaluation.md)、[锁定版本](scripts/mobile-assets.json)及[上游复核记录](research/mobile-ml.json)。开发期在线重查可运行 `py -3.9 -B research/mobile_ml.py`，无需进入应用获取资源。

## 文件、归档与系统

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [sharkdp/fd](https://github.com/sharkdp/fd) | 45,617 | 2026-12-24 | [MIT / Apache-2.0](https://raw.githubusercontent.com/sharkdp/fd/master/LICENSE-MIT) | [10.5.2](https://github.com/sharkdp/fd/releases/tag/v10.5.2)，MSVC x64 ZIP 1.49 MB，本机 10.4.2 EXE 3.87 MiB | Windows fd CLI，按文件名快速检索 | 按需。速度快。要明确 ignore、隐藏项与软链接策略，缺失时可用 Node 目录遍历。 |
| [BurntSushi/ripgrep](https://github.com/BurntSushi/ripgrep) | 71,286 | 2026-12-23 | [MIT / Unlicense](https://raw.githubusercontent.com/BurntSushi/ripgrep/master/LICENSE-MIT) | [16.0.0](https://github.com/BurntSushi/ripgrep/releases/tag/16.0.0)，MSVC x64 ZIP 1.70 MB，本机 15.2.0 EXE 4.15 MiB | Windows rg CLI，搜索本地文本和匹配行 | 按需。速度快、结构化输出明确。区分无匹配与出错，限制文件体积及结果数量。 |
| [qarmin/czkawka](https://github.com/qarmin/czkawka) | 36,689 | 2026-12-26 | [CLI MIT，素材与其他 GUI 另计](https://github.com/qarmin/czkawka#license) | [12.0.2](https://github.com/qarmin/czkawka/releases/tag/12.0.2)，Windows CLI 46.4 MB | Windows 独立 CLI，重复文件、相似图片、空目录等 | 备选。专用工具成熟，首批只读去重可用 Node 流式校验，避免引入清理行为。 |
| [sindresorhus/globby](https://github.com/sindresorhus/globby) | 2,741 | 2026-12-10 | [MIT](https://github.com/sindresorhus/globby/blob/main/license) | [globby 17.0.0](https://registry.npmjs.org/globby/17.0.0) 232.5 KiB | Windows Node glob 遍历，可处理忽略规则 | 备选。方便组合模式，额外抽象难以直接反映权限跳过、有限深度和取消进度。 |
| [archiverjs/node-archiver](https://github.com/archiverjs/node-archiver) | 2,983 | 2026-12-21 | [MIT](https://raw.githubusercontent.com/archiverjs/node-archiver/master/LICENSE) | [archiver 8.0.0](https://registry.npmjs.org/archiver/8.0.0) 38.7 KiB | Windows Node 流式 ZIP、TAR 打包 | 备选。多格式成熟，但 ZIP 单用途不需要其插件及额外依赖。 |
| [thejoshwolfe/yazl](https://github.com/thejoshwolfe/yazl) | 392 | 2026-03-14 | [MIT](https://raw.githubusercontent.com/thejoshwolfe/yazl/master/LICENSE) | [yazl 3.3.1](https://registry.npmjs.org/yazl/3.3.1) 57.4 KiB | Windows Node 流式 ZIP 写入，支持 UTF-8 文件名 | 优先。专用库体积小，控制条目和逐个读入。仅提供 ZIP，不承担解压或路径规范化。 |
| [thejoshwolfe/yauzl](https://github.com/thejoshwolfe/yauzl) | 836 | 2026-06-07 | [MIT](https://raw.githubusercontent.com/thejoshwolfe/yauzl/master/LICENSE) | [yauzl 3.4.0](https://registry.npmjs.org/yauzl/3.4.0) 107.3 KiB | Windows Node ZIP 索引与逐条读取 | 优先。支持限制并发和大小校验。宿主仍需校验路径、总展开量和 CRC，拒绝不支持的加密条目。 |
| [sebhildebrandt/systeminformation](https://github.com/sebhildebrandt/systeminformation) | 3,153 | 2026-12-26 | [MIT](https://raw.githubusercontent.com/sebhildebrandt/systeminformation/master/LICENSE) | [systeminformation 6.4.1](https://registry.npmjs.org/systeminformation/6.4.1) 1.30 MiB | 支持 Windows，Node SDK 可查询硬件、负载、进程 | 备选。覆盖多平台，当前需求集中于 Windows 只读数据。优先 Node OS 和有限的系统查询，减少额外采集。 |

## 桌面技术路线、搜索与界面

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [dotnet/winforms](https://github.com/dotnet/winforms) | 4,893 | 2026-12-24 | [MIT（现代 .NET 仓库）](https://github.com/dotnet/winforms/blob/main/LICENSE.TXT) | 复用系统 .NET Framework 4.8，不另带桌面运行时 | Windows WinForms，窗口、原生对话框、托盘、快捷键 | 优先宿主。复用系统能力。目标框架由 Windows 提供，现代仓库的 MIT 不代表所有 Windows 组件许可。 |
| [dotnet/wpf](https://github.com/dotnet/wpf) | 7,780 | 2026-12-24 | [MIT（现代 .NET 仓库）](https://raw.githubusercontent.com/dotnet/wpf/main/LICENSE.TXT) | 可复用系统 .NET Framework 4.8 | Windows WPF、XAML 原生 UI 或嵌入 WebView2 | 备选。高 DPI 和桌面布局成熟，纯 XAML 需要另建前端交互与富文本组件。 |
| [microsoft/microsoft-ui-xaml](https://github.com/microsoft/microsoft-ui-xaml) | 8,741 | 2026-12-27 | [MIT，运行时另计](https://raw.githubusercontent.com/microsoft/microsoft-ui-xaml/main/LICENSE) | 需 Windows App SDK，体积按架构和部署模式变化，未打包测量 | Windows WinUI 3，原生 Fluent 控件 | 参考。现代控件和系统一致性好，部署与运行时版本组合增加测试负担。 |
| [MicrosoftEdge/WebView2Samples](https://github.com/MicrosoftEdge/WebView2Samples) | 1,040 | 2026-12-21 | [样例根许可未确认，SDK BSD 三条款](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50) | SDK 1.0.4402.50，Core + WinForms + x64 Loader 0.895 MiB，另用系统 Runtime | Windows WebView2 托管本地 React。样例仅作文档索引 | 优先 SDK。复用 Evergreen，降低自带浏览器体积。启动须检测 Runtime，禁止任意网页使用宿主桥。 |
| [tauri-apps/tauri](https://github.com/tauri-apps/tauri) | 114,264 | 2026-12-26 | [MIT / Apache-2.0](https://raw.githubusercontent.com/tauri-apps/tauri/dev/LICENSE-MIT) | 复用 WebView2，另有 Rust 宿主，未编译测量 | Windows Rust 后端、React 前端、命令和插件接口 | 备选。安装包可小，本机缺少现成 Rust 构建工具，Node 插件仍需额外进程。 |
| [electron/electron](https://github.com/electron/electron) | 124,669 | 2026-12-27 | [MIT，Chromium 等另计](https://raw.githubusercontent.com/electron/electron/main/LICENSE) | [45.8.2](https://github.com/electron/electron/releases/tag/v45.8.2)，win32 x64 运行时 ZIP 151 MB | Windows 主进程、渲染器、IPC 与 Node 生态 | 暂缓。开发便利，独立 Chromium 增加包体和维护负担。轻量目标下优先系统 WebView2。 |
| [nodejs/node](https://github.com/nodejs/node) | 122,699 | 2026-12-27 | [MIT + 内含第三方条款](https://raw.githubusercontent.com/nodejs/node/main/LICENSE) | 本机 24.14.0 node.exe 87.15 MiB | Windows 独立后台，文件流、子进程、N-API、任务取消 | 采用。优先调用本机 Node 24+。缺少时按需获取 [24.24.0](https://nodejs.org/dist/v24.24.0/) 与同版许可。 |
| [react/react](https://github.com/react/react) | 251,658 | 2026-12-25 | [MIT](https://raw.githubusercontent.com/react/react/main/LICENSE) | [react 19.3.1](https://registry.npmjs.org/react/19.3.1) 174.5 KiB + [react-dom 19.3.1](https://registry.npmjs.org/react-dom/19.3.1) 7.69 MiB | Windows WebView2 本地渲染，组件和状态管理 | 优先。组件复用好，遵循单向数据流，避免把文件系统能力直接暴露给页面。 |
| [microsoft/TypeScript](https://github.com/microsoft/TypeScript) | 112,212 | 2026-12-23 | [Apache-2.0](https://raw.githubusercontent.com/microsoft/TypeScript/main/LICENSE.txt) | [typescript 5.9.3](https://registry.npmjs.org/typescript/5.9.3) 22.53 MiB | Windows 开发期类型检查，共享任务、插件和消息契约 | 优先。接口可维护，静态类型无法替代运行时输入检查。开发工具无需随包。 |
| [vitejs/vite](https://github.com/vitejs/vite) | 85,071 | 2026-12-25 | [MIT](https://raw.githubusercontent.com/vitejs/vite/main/LICENSE) | [vite 8.4.6](https://registry.npmjs.org/vite/8.4.6) 2.51 MiB | Windows 前端构建、按需导入与静态资源打包 | 备选。开发服务器和插件生态完善。当前用 esbuild 直接打包，降低开发依赖和配置成本。 |
| [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | 26,785 | 2026-12-26 | [ISC + 部分图标 MIT](https://raw.githubusercontent.com/lucide-icons/lucide/main/LICENSE) | [lucide-react 1.96.0](https://registry.npmjs.org/lucide-react/1.96.0) 35.89 MiB | Windows WebView2 React SVG 图标 | 优先。统一线宽和尺寸。只打包引用图标，避免整库动态导入。 |
| [zh-lx/pinyin-pro](https://github.com/zh-lx/pinyin-pro) | 4,790 | 2026-10-10 | [MIT](https://raw.githubusercontent.com/zh-lx/pinyin-pro/main/LICENSE) | [pinyin-pro 3.29.5](https://registry.npmjs.org/pinyin-pro/3.29.5) 928.0 KiB | Windows、Android 的工具名全拼和首字母索引 | 优先。两端均在构建时生成自有工具名的索引，发布包省去完整运行库和词典。保留中文及别名匹配，以便查找多音词。 |
| [krisk/Fuse](https://github.com/krisk/Fuse) | 20,568 | 2026-12-15 | [Apache-2.0](https://raw.githubusercontent.com/krisk/Fuse/main/LICENSE) | [fuse.js 7.5.0](https://registry.npmjs.org/fuse.js/7.5.0) 407.4 KiB | Windows JS 本地模糊查询，可给名称、别名和关键词分配权重 | 优先。工具目录无需服务端索引，短查询要控制噪声，适合搭配精确前缀。 |

## 开发者与科研工具

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [NaturalIntelligence/fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) | 3,155 | 2026-12-24 | [MIT](https://raw.githubusercontent.com/NaturalIntelligence/fast-xml-parser/master/LICENSE) | [fast-xml-parser 5.12.2](https://registry.npmjs.org/fast-xml-parser/5.12.2) 1.28 MiB | Windows JS 双向 XML/对象映射与验证 | 候选。无本机编译，需限制输入深度、实体和重复节点规则，转换可能有损。 |
| [markedjs/marked](https://github.com/markedjs/marked) | 37,380 | 2026-12-26 | [MIT + 部分 BSD 声明](https://raw.githubusercontent.com/markedjs/marked/master/LICENSE) | [marked 18.4.4](https://registry.npmjs.org/marked/18.4.4) 770.5 KiB | Windows JS Markdown 转 HTML | 候选。解析快，不自行净化输出。预览必须配合净化器和资源访问限制。 |
| [cure53/DOMPurify](https://github.com/cure53/DOMPurify) | 17,615 | 2026-12-26 | [Apache-2.0 或 MPL-2.0](https://raw.githubusercontent.com/cure53/DOMPurify/main/LICENSE) | [dompurify 3.5.2](https://registry.npmjs.org/dompurify/3.5.2) 809.7 KiB | WebView2 DOM 净化，限制标签、属性和危险 URI | 优先评估。可减少手工过滤错误，仍要独立限制远程图片、链接跳转及脚本执行。 |
| [KaTeX/KaTeX](https://github.com/KaTeX/KaTeX) | 20,640 | 2026-12-26 | [MIT，字体另核](https://raw.githubusercontent.com/KaTeX/KaTeX/main/LICENSE) | [katex 0.19.3](https://registry.npmjs.org/katex/0.19.3) 3.86 MiB | Windows WebView2 本地 LaTeX 公式排版 | 候选。离线预览快，需本地字体和不信任输入选项。无法处理完整 TeX 文档。 |
| [josdejong/mathjs](https://github.com/josdejong/mathjs) | 15,117 | 2026-12-10 | [Apache-2.0，另含 ISC](https://raw.githubusercontent.com/josdejong/mathjs/develop/LICENSE) | [mathjs 15.3.0](https://registry.npmjs.org/mathjs/15.3.0) 9.11 MiB | 跨端 ESM 科学计算、单位换算、基础统计与绘图采样 | 采用命名导出子集和表达式白名单，排除整包 UMD 与 CSparse 模块。许可边界见 [复核记录](docs/license-review.md)。 |
| [SheetJS/sheetjs](https://github.com/SheetJS/sheetjs) | 36,335 | 2024-04-18 | [社区版 Apache-2.0](https://raw.githubusercontent.com/SheetJS/sheetjs/github/LICENSE) | GitHub 镜像未作安装源，体积未测 | Windows JS Excel、CSV 读写与数据转换 | 暂缓。覆盖广，主仓库已迁至 [官方新站](https://git.sheetjs.com/SheetJS/sheetjs)。不能仅凭 GitHub 日期选择旧版。 |

## 文档转换、结构化文本与数据分析补充

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [adaltas/node-csv](https://github.com/adaltas/node-csv) | 4,292 | 2026-12-14 | [MIT](https://github.com/adaltas/node-csv#license) | [csv-parse 7.0.3](https://registry.npmjs.org/csv-parse/7.0.3) 1.54 MiB + [csv-stringify 6.9.0](https://registry.npmjs.org/csv-stringify/6.9.0) 940.6 KiB | Node 读写 CSV，处理引号、分隔符及字段内换行 | 优先。解析与序列化可分开接入。同步 API 适合受限预览，大文件应转流式。 |
| [exceljs/exceljs](https://github.com/exceljs/exceljs) | 15,542 | 2025-01-21 | [MIT](https://github.com/exceljs/exceljs#license) | [exceljs 4.4.0](https://registry.npmjs.org/exceljs/4.4.0) 20.81 MiB | Node 读取、生成 XLSX，表格预览与清理 | 优先。可读写工作簿，维护节奏与内存成本需要关注。限行、限列、限展开体积。 |
| [apache/echarts](https://github.com/apache/echarts) | 68,056 | 2026-12-15 | [Apache-2.0](https://github.com/apache/echarts#license) | [echarts 6.1.0](https://registry.npmjs.org/echarts/6.1.0) 57.50 MiB | WebView2 离线绘制交互图表，按需导入图表类型 | 优先。类型多、交互成熟。应裁减未用图表，控制传入前端的数据点数。 |
| [citation-js/citation-js](https://github.com/citation-js/citation-js) | 218 | 2026-12-23 | [MIT](https://github.com/citation-js/citation-js#license) | [@citation-js/core 0.9.0](https://registry.npmjs.org/@citation-js%2fcore/0.9.0) 156.3 KiB + [@citation-js/plugin-bibtex 0.9.0](https://registry.npmjs.org/@citation-js%2fplugin-bibtex/0.9.0) 200.7 KiB | Node 解析 BibTeX 并转统一条目，按需注册插件 | 优先。基础结构与解析器分离，便于扩展。非标准宏和自定义字段往返需另测，在线 DOI 查询单列。 |
| [eemeli/yaml](https://github.com/eemeli/yaml) | 1,726 | 2026-09-23 | [ISC](https://github.com/eemeli/yaml#license) | [yaml 2.9.1](https://registry.npmjs.org/yaml/2.9.1) 670.2 KiB | JS 读取与输出 YAML，转换 JSON 等格式 | 优先。显式模式与别名上限可以限制误解析和意外展开。跨格式时注释和类型信息可能丢失。 |
| [kpdecker/jsdiff](https://github.com/kpdecker/jsdiff) | 9,237 | 2026-12-23 | [BSD-3-Clause](https://github.com/kpdecker/jsdiff#license) | [diff 10.0.1](https://registry.npmjs.org/diff/10.0.1) 802.9 KiB | Node 本地逐字符、逐行和词语差异计算 | 优先。文本对比与相近版本筛选共用。长文本差异过多时需要限时和限长。 |
| [pillarjs/iconv-lite](https://github.com/pillarjs/iconv-lite) | 3,189 | 2026-12-23 | [MIT](https://github.com/pillarjs/iconv-lite#license) | [iconv-lite 0.7.3](https://registry.npmjs.org/iconv-lite/0.7.3) 336.1 KiB | Node 转码 UTF、GB 等常用文本编码 | 优先。纯 JS 易于安装。源编码要由用户确认，不可表示字符应提示。 |
| [sql-formatter-org/sql-formatter](https://github.com/sql-formatter-org/sql-formatter) | 2,905 | 2026-12-14 | [MIT](https://github.com/sql-formatter-org/sql-formatter#license) | [sql-formatter 15.10.1](https://registry.npmjs.org/sql-formatter/15.10.1) 2.99 MiB | Node SQL 按方言缩进和排版 | 优先。本地格式化，无需数据连接。依赖正确选定方言，无法替代数据库语义校验。 |
| [fb55/htmlparser2](https://github.com/fb55/htmlparser2) | 4,795 | 2026-12-25 | [MIT](https://github.com/fb55/htmlparser2#license) | [htmlparser2 12.0.0](https://registry.npmjs.org/htmlparser2/12.0.0) 229.6 KiB | Node 构建 HTML 文档树，提取结构与文字 | 优先。解析速度快，无需浏览器进程。对浏览器容错行为的模拟有限，输出到浏览器前仍需清理。 |
| [mixmark-io/turndown](https://github.com/mixmark-io/turndown) | 11,558 | 2026-12-06 | [MIT](https://github.com/mixmark-io/turndown#license) | [turndown 7.2.5](https://registry.npmjs.org/turndown/7.2.5) 188.7 KiB | Node HTML 转 Markdown，规则可扩展 | 优先。适合作为文档中间格式。复杂嵌套、布局和样式无法完整保留。 |
| [mwilliamson/mammoth.js](https://github.com/mwilliamson/mammoth.js) | 6,373 | 2026-12-13 | [BSD-2-Clause](https://github.com/mwilliamson/mammoth.js#license) | [mammoth 1.13.1](https://registry.npmjs.org/mammoth/1.13.1) 1.60 MiB | Node 将 DOCX 转 HTML 或提取纯文本 | 优先。无需安装 Office，保留标题等语义。复杂布局会简化，输出 HTML 要清理。 |
| [dolanmiu/docx](https://github.com/dolanmiu/docx) | 6,042 | 2026-12-24 | [MIT](https://github.com/dolanmiu/docx#license) | [docx 9.21.0](https://registry.npmjs.org/docx/9.21.0) 20.36 MiB，Windows online 仅按需获取 [CJS 核心](https://cdn.jsdelivr.net/npm/docx@9.21.0/dist/index.cjs) 1,119,068 字节 | Node 按段落、列表、表格生成 DOCX | 优先。首次缓存后离线写入标准 Office 文件。复杂排版、跨格式转换另由 Pandoc 补充。 |
| [101arrowz/fflate](https://github.com/101arrowz/fflate) | 3,154 | 2026-12-07 | [MIT](https://github.com/101arrowz/fflate#license) | [fflate 0.8.4](https://registry.npmjs.org/fflate/0.8.4) 816.5 KiB | JS 从受限文档包解出选定 XML 等成员 | 优先。适合小体积二进制数据，整包同步解压须限额。通用 ZIP 工具使用专用流式库。 |

## 图像、文字与底层构建依赖补充

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [MikeKovarik/exifr](https://github.com/MikeKovarik/exifr) | 1,261 | 2024-03-29 | [MIT](https://github.com/MikeKovarik/exifr#license) | [exifr 7.1.3](https://registry.npmjs.org/exifr/7.1.3) 1.23 MiB | Node 读取图片元数据，按标签或分组过滤 | 优先。可与 sharp 的移除元数据功能配合。不同相机私有字段不保证完整，定位信息可能敏感。 |
| [cozmo/jsQR](https://github.com/cozmo/jsQR) | 4,059 | 2026-05-15 | [Apache-2.0](https://github.com/cozmo/jsQR#license) | [jsqr 1.4.0](https://registry.npmjs.org/jsqr/1.4.0) 273.2 KiB | JS 从 RGBA 像素离线识别二维码 | 优先。无需额外识别进程。受模糊、畸变与输入分辨率影响，返回内容仅供用户处理。 |
| [soldair/node-qrcode](https://github.com/soldair/node-qrcode) | 8,197 | 2024-08-23 | [MIT](https://github.com/soldair/node-qrcode#license) | [qrcode 1.5.4](https://registry.npmjs.org/qrcode/1.5.4) 132.2 KiB | Node 生成 PNG、SVG 二维码，支持容错等级 | 优先。与 jsQR 互测可做读回校验。应控制码长和导出尺寸。 |
| [mapbox/pixelmatch](https://github.com/mapbox/pixelmatch) | 7,056 | 2026-11-24 | [ISC](https://github.com/mapbox/pixelmatch#license) | [pixelmatch 8.0.0](https://registry.npmjs.org/pixelmatch/8.0.0) 35.9 KiB | Node 对齐同尺寸 RGBA 像素，生成差异图 | 优先。便于比较图片与渲染后的 PDF 页面。需先约定分辨率和抗锯齿策略。 |
| [omgovich/colord](https://github.com/omgovich/colord) | 1,914 | 2026-12-23 | [MIT](https://github.com/omgovich/colord#license) | [colord 2.14.1](https://registry.npmjs.org/colord/2.14.1) 167.4 KiB | JS 解析与转换 HEX、RGB、HSL 等颜色 | 优先。基础包小，可按需加入空间转换插件。注意透明度、范围和舍入差异。 |
| [Hopding/upng](https://github.com/Hopding/upng) | 13 | 2022-03-18 | [MIT](https://github.com/Hopding/upng#license) | [@pdf-lib/upng 1.0.1](https://registry.npmjs.org/@pdf-lib%2fupng/1.0.1) 691.0 KiB | Node 解析 PDF 图片相关 PNG、APNG，纯 JS | 仅限与 pdf-lib 配套使用。分支更新少，已在 PDF 依赖链内。限制尺寸和总像素，避免重复引入编码器。 |
| [Hopding/fontkit](https://github.com/Hopding/fontkit) | 31 | 2023-12-29 | [MIT（分支声明）](docs/licenses/fontkit/fork-license-excerpt.txt) | [@pdf-lib/fontkit 1.1.1](https://registry.npmjs.org/@pdf-lib%2ffontkit/1.1.1) 4.10 MiB | Node 通过 pdf-lib 注册字体并嵌入子集 | 按需。与 pdf-lib 接口匹配，支持中文字体。分支维护较少，许可说明见 README，字体另行核验。 |
| [foliojs/fontkit](https://github.com/foliojs/fontkit) | 1,694 | 2026-12-23 | [MIT](docs/licenses/fontkit/foliojs-fontkit-LICENSE.txt) | [fontkit 3.1.1](https://registry.npmjs.org/fontkit/3.1.1) 1004.8 KiB | Node 字形解析、排版、字体子集，供上游复核 | 参考。原始 MIT 许可和署名可复核。与 pdf-lib 的专用分支需分别验证接口，避免重复安装。 |
| [google/skia](https://github.com/google/skia) | 11,119 | 2026-12-26 | [BSD-3-Clause](https://raw.githubusercontent.com/google/skia/37e919d8669ebe4a8912dcef03db14b9b55f70c7/LICENSE) | 已计入 Canvas Windows 平台包 | Windows 通过 @napi-rs/canvas 调用原生光栅化 | 间接依赖。原生绘制成熟。静态链接的字体、编解码、ICU 和其他组件各有独立许可。 |
| [lovell/sharp-libvips](https://github.com/lovell/sharp-libvips) | 216 | 2026-12-22 | [Apache-2.0，库另计](https://raw.githubusercontent.com/lovell/sharp-libvips/2f980c03e4bdb18da89c4761bfd9828d6b4dd158/THIRD-PARTY-NOTICES.md) | 脚本不随包，DLL 计入 sharp Windows 平台包 | Windows 预构建 libvips 整理与二次打包脚本 | 复核构建来源。上游提供具体依赖版本和声明。不得将脚本许可推及整套 DLL。 |
| [libvips/build-win64-mxe](https://github.com/libvips/build-win64-mxe) | 122 | 2026-12-24 | [MIT，库另计](https://github.com/libvips/build-win64-mxe/blob/v8.18.8/LICENSE) | 仅构建用，运行时已计入 sharp Windows 平台包 | 通过交叉编译生成 Windows x64 依赖和 libvips DLL | 复核构建来源。可定位编解码库、补丁及构建参数。自行分发需准备匹配版本的对应源码。 |

## 异步调度、构建和回归测试

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [sindresorhus/p-queue](https://github.com/sindresorhus/p-queue) | 4,310 | 2026-10-16 | [MIT](https://github.com/sindresorhus/p-queue#license) | [p-queue 10.0.0](https://registry.npmjs.org/p-queue/10.0.0) 101.0 KiB | Node ESM 并发任务排队与限流 | 优先。控制同时运行的重任务数。运行中的操作仍需各插件响应取消信号。 |
| [evanw/esbuild](https://github.com/evanw/esbuild) | 40,406 | 2026-08-09 | [MIT](https://github.com/evanw/esbuild#license) | [esbuild 0.28.2](https://registry.npmjs.org/esbuild/0.28.2) 143.9 KiB + [@esbuild/win32-x64 0.28.2](https://registry.npmjs.org/@esbuild%2fwin32-x64/0.28.2) 11.15 MiB | Windows 构建前端和 Node 后台，支持按入口拆分 | 采用。构建直接，开发二进制无需进入发行包。类型检查用 TypeScript 单独执行。 |
| [privatenumber/tsx](https://github.com/privatenumber/tsx) | 12,287 | 2026-12-17 | [MIT](https://github.com/privatenumber/tsx#license) | [tsx 4.23.16](https://registry.npmjs.org/tsx/4.23.16) 395.8 KiB | Windows Node 直接执行 TypeScript 测试 | 采用。无需预生成测试文件，与 node:test 配合。开发依赖，运行时仍使用构建产物。 |
| [microsoft/playwright](https://github.com/microsoft/playwright) | 103,540 | 2026-12-26 | [Apache-2.0](https://github.com/microsoft/playwright#license) | [playwright-core 1.66.1](https://registry.npmjs.org/playwright-core/1.66.1) 13.50 MiB | Windows 浏览器自动化，驱动界面测试和截图 | 测试采用。复用已有浏览器，核心包不含浏览器。仍需补测宿主快捷键与系统文件对话框。 |
| [steambap/png-to-ico](https://github.com/steambap/png-to-ico) | 182 | 2026-07-06 | [MIT](https://github.com/steambap/png-to-ico#license) | [png-to-ico 3.0.2](https://registry.npmjs.org/png-to-ico/3.0.2) 23.4 KiB | Windows 构建期从 PNG 生成 ICO 图标 | 构建采用。支持标准图标容器。源图各分辨率仍需人工检查，转换器无需随包。 |

## 视觉资源与作者溯源

| 项目 | Stars | 最近推送 UTC | 许可 | 版本与体积 | Windows 能力与接入方式 | 权衡与选择 |
|---|---:|---|---|---|---|---|
| [microsoft/fluentui-system-icons](https://github.com/microsoft/fluentui-system-icons) | 11,087 | 2026-12-25 | [MIT](https://github.com/microsoft/fluentui-system-icons/blob/1.1.316/LICENSE) | 1.1.316，图标通过下列包提供 | Fluent 彩色图标可通过内联 SVG 在 WebView2 显示 | 历史备选。图形语言契合 Windows。现按极简咖褐与黑色界面设计统一采用 Lucide 线条图标。 |
| [iconify/icon-sets](https://github.com/iconify/icon-sets) | 1,106 | 2026-12-22 | [Fluent Color 为 MIT](docs/licenses/fluent-color/LICENSE.txt) | [@iconify-json/fluent-color 1.2.21](https://registry.npmjs.org/@iconify-json%2ffluent-color/1.2.21) 1.68 MiB | 用 JSON 索引 890 枚彩色图标，构建时可抽取所需子集 | 历史备选，已移除构建依赖。可本地抽取，集合内各套图标授权独立，包内 info.json 指向 Microsoft。 |
| [fontsource/font-files](https://github.com/fontsource/font-files) | 545 | 2026-12-27 | [Nunito 为 OFL-1.1](docs/licenses/Nunito/LICENSE) | [@fontsource-variable/nunito 6.0.0](https://registry.npmjs.org/@fontsource-variable%2fnunito/6.0.0) 326.0 KiB | 本地自托管 WOFF2 可变字体，WebView2 的 CSS 指向应用资源 | 便于按字符集、字重和字形选取文件。每种字体独立核查授权，仓库 MIT 不适用于所有字体。 |
| [googlefonts/nunito](https://github.com/googlefonts/nunito) | 163 | 2025-02-26 | [OFL-1.1](docs/licenses/Nunito/LICENSE) | Latin 常规可变 WOFF2 39.0 KiB，已计入 Fontsource | 拉丁文字和数字，中文需使用系统字体回退 | 已归档，用于核对原作者和授权。采用锁定的 Fontsource 发行物，保留原有版权和 OFL。 |

## 轻量化路线复核

Tauri 与 C# 均可复用系统 WebView2。当前机器能直接使用 .NET 工具和 Node 24，Rust 工具链缺失，短期优先 C#。原生 WinUI/WPF 可行，但丰富文本编辑、图表和公式将需要额外桌面组件。Electron 的优势在统一开发环境，代价是单独维护 Chromium。Python + PySide6 便于复用 OCR、数据处理生态，但仅 [PySide6 Essentials 6.12.1](https://pypi.org/project/PySide6-Essentials/6.12.1/#files) Windows x64 下载约 78.1 MiB，另需解释器、插件和模型。Qt 各模块需按 [官方开源条款说明](https://www.qt.io/development/download-open-source) 分别核验。依附现有工具箱能快速复用部分 UI，却难统一拖放、队列、文件副本和工作流语义。

本机测得 Node 24.14.0 为 91,380,224 字节。WebView2 SDK 1.0.4402.50 的 net462 Core、WinForms 与 x64 Loader 合计 938,056 字节，未含系统共享运行时。Windows 压缩包不内置 Node.js，缺少时从官方按需获取 Node 24.24.0 的运行程序与许可。sharp、Canvas、PDF.js 从官方 npm 注册表按需获取，本机预装的 Data 目录不纳入分发 ZIP。开发环境 node_modules 大小不能代表出包体积。主要原生组件与字库的分发核对见 [Windows 许可复核](docs/license-review.md)。

## 许可与分发需特别检查的边界

- [FFmpeg 构建许可](https://ffmpeg.org/legal.html) 会随配置变化。本机 Gyan 8.1 使用 --enable-gpl、--enable-version3、--enable-libx264 等选项。不能按默认 LGPL 直接打包。外部 CLI 优先保留本地配置，缺失时指向官方来源。
- [Stirling-PDF 的根许可](https://github.com/Stirling-Tools/Stirling-PDF/blob/main/LICENSE) 明确将部分目录单列，包括专有功能、SaaS、编辑器及引擎等。不得把整个发行包视为单一 MIT。[Czkawka 的说明](https://github.com/qarmin/czkawka#license) 也将 CLI、Krokiet 和多媒体素材分别处理。
- [sharp Windows 二进制](https://registry.npmjs.org/@img%2fsharp-win32-x64/0.35.6) 在本次采样版本声明 Apache-2.0 AND LGPL-3.0-or-later。与 [libvips 上游](https://github.com/libvips/libvips#readme) 及 JS 包分别核查。若分发需保留可替换的 DLL、完整许可、声明和对应版本源码获取说明，并逐项检查底层编解码库。[上游预构建脚本](https://github.com/lovell/sharp-libvips)
- [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) 同时包含 ISC 和源自 Feather 的 MIT 声明。Node 自带多个独立上游，WebView2 SDK 的 LICENSE.txt 与 NOTICE.txt 应保留。运行时的分发条款与示例仓库独立。模型、语料、字库和图标均需单列核验。
- [whisper.cpp 1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6) 的 Windows 二进制需按该发行说明链接到 [b5907 资产](https://github.com/ggml-org/whisper.cpp/releases/expanded_assets/b5907)。模型体积见 [项目内存与磁盘表](https://github.com/ggml-org/whisper.cpp#memory-usage)。PaddleOCR 体积仅包含 [Python 接口](https://pypi.org/project/paddleocr/3.8.0/#files) 与 [示意 CPU 推理包](https://pypi.org/project/paddlepaddle/3.3.1/#files)，不代表完整可运行环境。

## 可复核数据

[仓库快照](research/github.json) · [发行物](research/assets.json) · [上游许可文件摘要](research/licenses.json) · [npm 和 PyPI 体积](research/packages.json)。快照不含令牌、用户文件或下载执行逻辑。许可摘要仅用于定位原文变更，不能代替再分发时应携带的许可全文。GitHub 自动识别有时只列双许可证之一，也可能为 NOASSERTION，选型表按上游原文与包声明修正。

从项目根目录使用 Python 3.9+ 和 curl 手动更新数据。GitHub 未认证访问配额有限，以下第二步应在配额恢复后运行。首次建立空快照可用 `--resume` 只补缺失项。更新后需手工复核 Markdown 与实际锁定版本，不能将动态 latest 当作安装清单。

```powershell
py -B research/sizes.py
py -B research/collect.py
py -B research/collect.py --part github --github-offset 55
py -B research/collect.py --part licenses --resume
py -B research/verify.py
```

[离线验证脚本](research/verify.py) 核对每行项目、Stars、最近推送、版本、直接生产依赖、原文摘要及 Rust 声明索引。此步骤确认快照和文档的一致性，未取得的外部许可将单独列出。完整维护方式见 [分发复核](docs/license-review.md)。

## 2026-12-28 增补的工程取舍

此前 96 个候选的快照保持原始日期。以下比较作为工程参考，未分发这些项目的代码。Windows 对话框参考 [React Spectrum](https://github.com/adobe/react-spectrum/blob/main/packages/react-aria-components/src/Modal.tsx) 的交互边界，复用 WebView2 自带的对话框顶层、焦点限制和返回行为。为避免引入一整套组件库，按钮仍复用本地样式。

交付流程对照 [GoReleaser 的公开构建配置](https://github.com/goreleaser/goreleaser/blob/main/.goreleaser.yaml) 和 [WinGet 的完整性检查说明](https://github.com/microsoft/winget-pkgs/blob/master/doc/ValidationFailureGuide.md)。采用稳定文件名、逐件发布物的 SHA-256 和配套清单，复用现有 Node 工具链和 yauzl。只构建本地文件，不接入远程发布服务。

长文本预览比较 [CodeMirror 的视图层](https://github.com/codemirror/view)、[react-window 的长列表](https://github.com/bvaughn/react-window) 与 [Intl.Segmenter](https://github.com/tc39/proposal-intl-segmenter)。完整编辑器和固定行高列表都需要适配跨平台软换行、输入法和选择范围。当前复用浏览器原生编辑框和 Unicode 分段，只建立轻量页码索引，不引入其他运行库。

## 工作区搜索与长文本

对照 [W3C ARIA APG](https://github.com/w3c/aria-practices) 的组合框与焦点管理示范，在现有 React 和搜索索引上使用系统焦点与键盘事件，保留输入法状态。比较了 [Comlink](https://github.com/GoogleChromeLabs/comlink) 的代理调用与 [Vite 的 Worker 模块](https://github.com/vitejs/vite/blob/main/packages/vite/src/node/plugins/worker.ts)。安卓 APK 的入口需保持单文件，当前任务是一次请求与一次返回，因此沿用 esbuild 和原生 Web Worker，取消时终止对应线程。分页使用平台 `Intl.Segmenter` 与字符串偏移，差异计算继续用 [jsdiff](https://github.com/kpdecker/jsdiff)。本轮未复制上述示范源码，也没有增加第三方程序包。

## 偏好迁移和分片

- 参考 [VS Code 的配置导入导出测试场景](https://github.com/microsoft/vscode/issues/148058) 及 [PowerToys 的按工具导出讨论](https://github.com/microsoft/PowerToys/issues/49790) 中的局部迁移思路。考察 [Ajv](https://github.com/ajv-validator/ajv/blob/master/docs/guide/getting-started.md) 的 JSON Schema 编译。当前文件固定六个字段，采用现有 TypeScript 校验方式，先预览与本机可用工具的交集，再由用户应用。没有引入云服务、外部配置执行机制或额外运行库。
- 对照 [GNU split](https://github.com/coreutils/coreutils/blob/master/src/split.c)、[7-Zip](https://github.com/ip7z/7zip/releases) 和 [PeaZip](https://github.com/peazip/peazip.github.io/blob/master/peazip4-changelog.txt) 的分卷方式。为保留任意字节和旧 Windows 数据，复用项目已有的编号、总数和本地流式读写。安卓继续使用系统 Blob。未复制外部源码。这里的合并不解析压缩分卷或音视频容器。

## 2026-12-29 首页、目录和文件识别

- 参考 [Microsoft 的 Windows 导航设计指南](https://learn.microsoft.com/zh-cn/windows/apps/design/basics/navigation-basics) 和 [PowerToys 命令面板说明](https://github.com/MicrosoftDocs/windows-dev-docs/blob/docs/hub/powertoys/command-palette/overview.md)。首页专注输入和拖放。高频任务保留在主导航。组件管理放进设置，七个分类集中到「工具」，收藏和最近使用在同处切换。
- 对照 [DevToys 的功能与智能检测](https://github.com/DevToys-app/DevToys)、[DevToys 目录讨论](https://github.com/DevToys-app/DevToys/issues/504) 和 [Raycast 的命名约定](https://github.com/raycast/extensions/blob/main/docs/information/terminology.md)，用「首页」「工具」「工作流」「任务」概括入口。搜索框保留图标，额外说明进入无障碍标签、悬停提示和文档。
- 复核 [Fuse.js 对近似匹配的说明](https://github.com/krisk/Fuse/blob/main/docs/fuzzy-search.md) 和 [PowerToys 搜索准确性反馈](https://github.com/microsoft/PowerToys/issues/46269)。两端优先返回名称、拼音、别名或扩展名的直接匹配。搜索 `tpys` 不应命中「清除图片元数据」首字母的中间片段。没有直接匹配时仍可通过 Fuse.js 处理错拼。
- 参考 [PowerToys 高级粘贴的格式转换入口](https://github.com/MicrosoftDocs/windows-dev-docs/blob/docs/hub/powertoys/advanced-paste.md)。文件匹配复用本机已有的 JSON、Markdown、SQL、表格和文本差异处理器。选择工具后才读取用户选中的一至两份文本。未新增运行时依赖或网络服务。

这些产品只提供设计参考。第三方实现和许可仍以两端实际构建清单为准。
