# Windows 与 Android 组件许可及分发复核

复核日期为 2026-12-29。下列结论按本项目锁定的版本、Windows x64 与 Android WebView 的实际构建方式整理。升级版本、更换平台或改变下载方式时应重新核对。工程清单分别见 [Windows 清单](../THIRD_PARTY_LICENSES.md) 和 [Android 清单](android-licenses.md)。原文来源、字节数和 SHA-256 记录见 [补充许可索引](licenses/SOURCES.json)。

## 交付边界

| 场景 | 处理方式 |
|---|---|
| Windows · `super-slime.zip` | 保留 WebView2 SDK、随包代码、图标和字体的版权及许可。另核对按需获取的 7 个 JS 文件、20 款 KaTeX 字体及相关声明。ZIP 不含 Node.js、Data、组件缓存和测试文件 |
| Android · `super-slime.apk` | 系统提供 WebView。页面内含工具目录、适配代码、Nunito 字体和许可。40 个组件文件按需下载并校验，也支持本地导入。文件明细见 [Android 清单](android-licenses.md) |
| 本机个人运行目录 | 本机可预装 sharp、Canvas、PDF.js。保留各组件内部的原始许可、说明、依赖版本表和软件物料清单。此目录含按需组件和用户数据，应单独管理 |
| 用户按需安装 | 「设置 → 组件」列明依赖。程序按锁定来源和校验值获取组件。避免将安装完的 Data 目录、缓存、模型、命令行程序一并重新打成可传播的 ZIP |

单独提供组件链接不等于取得了重打包组件的全部权利。若未来将二进制复制到自有服务器或离线分发包，应按下列义务准备完整资料，并把程序、源代码、许可、第三方声明和必要的构建说明作为同一版本复核。现有记录仅覆盖已查明的主要上游。项目自有部分的 [MITNC 许可](../LICENSE) 不改变第三方组件的许可。

## Node 与 WebView2

- 开发机 Node 24.14.0 的 `node.exe` SHA-256 为 `63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088`，与 [官方校验清单](https://nodejs.org/dist/v24.14.0/SHASUMS256.txt) 的 win-x64 条目相符。[上游全文](https://github.com/nodejs/node/blob/v24.14.0/LICENSE) 已另存为 [开发环境许可备份](licenses/Node/LICENSE-v24.14.0.txt)，包含 Node 本身及其内置依赖。
- Windows 需要后台且本机没有合适运行时时，下载 [Node 24.24.0 Windows x64](https://nodejs.org/dist/v24.24.0/)。[官方校验值](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt) 中 ZIP 为 `97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc`，独立 node.exe 为 `48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e`。[构建清单](../host/runtime.json) 同时锁定 7z、ZIP、node.exe 和许可文件的摘要。程序将 node.exe 及 [同版本 LICENSE](https://github.com/nodejs/node/blob/v24.24.0/LICENSE) 保存到 `Data/runtime/`。若未来同时带 npm、Corepack 等程序，须按实际分发清单追加它们与其依赖的声明。
- [Microsoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50) 的 SDK 包中，`LICENSE.txt` 为 BSD 三条款形式，要求复制版权、条件与免责条款，并限制用 Microsoft 或贡献者名义背书。保留 [LICENSE.txt](licenses/WebView2/LICENSE.txt) 和 [NOTICE.txt](licenses/WebView2/NOTICE.txt) 原文。此处只涵盖托管程序集和 x64 Loader。
- WebView2 Evergreen Runtime 由系统共享。通过启动检查和官方安装指引处理缺失环境。单独重发完整浏览器运行时需另核 [Microsoft 部署指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) 与对应发行条款。示例仓库、SDK、浏览器运行时分别核对。

## sharp 0.35.6 与 Windows 原生库

[sharp 源码](https://github.com/lovell/sharp/tree/7fc8ce09e7ec0f57555ab6dec4f47a0a85a4dea7) 使用 Apache-2.0。[Windows 包声明](https://registry.npmjs.org/@img%2fsharp-win32-x64/0.35.6) 为 **Apache-2.0 AND LGPL-3.0-or-later**。包内名为 LICENSE 的文件只有 Apache 条款，因此补充保存 [LGPLv3](licenses/sharp-win32-x64/LGPL-3.0.txt)、[GPLv3](licenses/sharp-win32-x64/GPL-3.0.txt)、[MPL 1.1](licenses/sharp-win32-x64/MPL-1.1.txt) 和 [第三方说明](licenses/sharp-win32-x64/THIRD-PARTY-NOTICES.md)。LGPLv3 的标准文本用于说明版本 3，程序包保留原先的“或以后版本”授权。

实际原生文件为 `sharp-win32-x64-0.35.6.node`、`libvips-42.dll` 和 `libvips-cpp-8.18.8.dll`。完整组件版本见 [versions.json](licenses/sharp-win32-x64/versions.json)。[随包 README](licenses/sharp-win32-x64/README.md) 说明 libvips、glib、fribidi、libexif、libheif、librsvg、pango、proxy-libintl 等按 LGPLv3 使用，cairo 按 MPL 1.1 使用。另有 AOM、FreeType、fontconfig、mozjpeg、libpng、libwebp 等独立许可。不得仅保留 sharp 的 Apache 文件。

### 对应版本的来源

| 内容 | 可核对来源 |
|---|---|
| JS、N-API 与 Windows 绑定 | [v0.35.6 源码](https://github.com/lovell/sharp/tree/v0.35.6)、[编译入口](https://github.com/lovell/sharp/blob/v0.35.6/install/build.js) |
| libvips 及依赖版本选择 | [@img/sharp-libvips-win32-x64 1.3.5](https://registry.npmjs.org/@img%2fsharp-libvips-win32-x64/1.3.5)、[确切提交的版本表](https://github.com/lovell/sharp-libvips/blob/2f980c03e4bdb18da89c4761bfd9828d6b4dd158/versions.properties) |
| Windows 二次打包脚本 | [build/win.sh](https://github.com/lovell/sharp-libvips/blob/2f980c03e4bdb18da89c4761bfd9828d6b4dd158/build/win.sh) 选择 `vips-dev-x64-web-8.18.8-static.zip` |
| Windows 交叉编译链 | [build-win64-mxe v8.18.8](https://github.com/libvips/build-win64-mxe/tree/v8.18.8)、[编译脚本](https://github.com/libvips/build-win64-mxe/blob/v8.18.8/build.sh)、[对应发行资产](https://github.com/libvips/build-win64-mxe/releases/tag/v8.18.8) |
| libvips 主库 | [8.18.8 源码与发布说明](https://github.com/libvips/libvips/releases/tag/v8.18.8) |

### 若改为自带 DLL

1. 依 [LGPLv3 第 4 节](https://spdx.org/licenses/LGPL-3.0-or-later.html) 显著说明库的使用，附带 LGPL 与 GPL 全文。保留修改库及调试这些修改所需的权利。共享库方式应允许用户替换为接口兼容的修改版本并正常使用。若无法满足该机制，需核实可重新组合或链接所需的应用材料、必要的安装信息等其他条件。
2. 分发 DLL 本体还要处理 [GPLv3 第 6 节](https://spdx.org/licenses/GPL-3.0-or-later.html) 对相应源码的要求。维护与所交付构建匹配的各库源码、补丁和用于生成、安装、重新链接的脚本。在网络分发场景，应在提供二进制的位置提供明确、等效、免费取得相应源码的方式，并承担持续可用的责任。仅有上游主页链接不足以验证这一步。
3. 上游采用 web-static 构建，DLL 中包含其他依赖。单独保留 libvips 两个可替换 DLL 并不能证明所有内嵌库都满足要求。另核 [MPL 1.1 第 3 节](https://www.mozilla.org/en-US/MPL/1.1/) 的源码可得性、修改记录和声明要求。保留各实际依赖要求的通知，包括相应字体与图像库的版权或致谢。
4. 目前未生成这一整套可供第三方重建的对应源码归档。采用官方包按需安装，不将这些 DLL 写入公开分发候选 ZIP。

## @napi-rs/canvas 1.2.1

[JS 封装源码](https://github.com/Brooooooklyn/canvas/tree/040880ce4d72e7353319657d816536878fd478f8) 采用 MIT，包内 [完整声明](licenses/canvas/LICENSE) 同时包含 Chromium 缺图图标的 BSD 条款。Windows 原生包有 `skia.win32-x64-msvc.node`、`icudtl.dat` 和 [CycloneDX SBOM](licenses/canvas-native/sbom.cdx.json)。本次声明中的原生模块 SHA-256 为 `6a158c616aa57a0fcd3b60e9e7b883ef0e67af1265947d37040e9e170a6951ea`。

- 上游源代码固定的 [Skia 子模块](https://github.com/google/skia/tree/37e919d8669ebe4a8912dcef03db14b9b55f70c7) 使用 [BSD 三条款](licenses/canvas-native/Skia-LICENSE.txt)。原生包的 [ICU 对应提交](https://chromium.googlesource.com/chromium/deps/icu/+/d578f2e8b7bd5938e21cfb6bf15c079e0aa5b738/LICENSE) 指向 Git 对象 `5a2eda629500c36c75377c1d693d8b584fcf40e6`。从 Unicode 官方仓库获取同一对象，核对 Git 对象标识和 SHA-256 后保存 [含附加条款的 ICU 全文](licenses/canvas-native/ICU-LICENSE.txt)。[Unicode v3](licenses/canvas-native/Unicode-3.0.txt) 仅对应明确采用该条款的部分依赖。
- SBOM 含 144 个条目，包括原生文件本身、Rust 包以及 12 个 Skia 相关依赖。列出依赖不等于确认每一项均进入最终机器码。构建工具、平台条件、静态链接范围和源码许可仍需结合实际构建核对。
- 已从 crates.io 获取 SBOM 中有 SHA-256 的全部 129 个 Rust 归档，逐一验算后仅提取 [88 份去重的声明](licenses/canvas-native/rust/NOTICES.txt)。其中八个包未使用常规许可文件名。按归档的 `.cargo_vcs_info.json` 定位源提交，五个 napi 系列包对应 [napi-rs MIT](licenses/canvas-native/rust/official/napi-rs-MIT.txt)，base64-simd 和 vsimd 对应 [simd MIT](licenses/canvas-native/rust/official/simd-MIT.txt)。[selectors 0.43.0](https://github.com/servo/stylo/tree/32359dc3f17780ee269980cb7a3a7f8597a1dc0e/selectors) 的清单声明 MPL-2.0。原始归档和对应提交记录分开保存，避免误以为源仓库的许可文件来自归档内部。
- 四个 Rust 包在清单中声明 MPL-2.0，分别是 [cssparser 0.38.0](https://crates.io/crates/cssparser/0.38.0)、[cssparser-macros 0.7.1](https://crates.io/crates/cssparser-macros/0.7.1)、[dtoa-short 0.3.5](https://crates.io/crates/dtoa-short/0.3.5)、[selectors 0.43.0](https://crates.io/crates/selectors/0.43.0)。若其可执行代码由本项目向外分发，应按 [MPL 2.0 第 3.2 节](https://www.mozilla.org/en-US/MPL/2.0/) 告知接收者获取这些受覆盖部分及其修改源码的方式。[MPL 全文](licenses/canvas-native/MPL-2.0.txt) 已附。
- 建议继续保留原始 npm 包的依赖信息。若需要自带二进制，应复核每项实际嵌入的第三方许可，特别是字体、图像编解码、ICU、Rust 库和其通知文件。现有资料不能作为已完成所有原生依赖再分发核验的证明。

## 浏览器发行物与内联二次组件

[清单脚本](../scripts/licenses.mjs) 对实际输出有字节贡献的 npm 模块归档，补上由上游预先打入单一 JS 文件的组件。Android 读取 `.cache/build-mobile.json` 中的实际构建记录、下载清单和页面摘要。Windows 读取 `.cache/build-release.json` 中的界面记录及实际打包后台的 `.cache/build-online.json`，将实际输出的 `vendor:` 适配模块与 [Windows 下载清单](../scripts/vendor-windows.mjs) 对照。每个发行文件均按固定的包名、版本、文件路径、来源 URL、字节数及 SHA-256 复核。二次组件可复用主表中同版本的独立声明，另有版本的则单独归档。构建生成的 `manifest.json` 的 `browserFiles` 记录原件及共享的声明，`included` 列出随包组件，`onDemandPackages` 列出仅供下载文件使用的 npm 包及依赖，二者的 `embedded` 字段记录单独追溯的内联包。引擎和模型等独立参考声明见 `externalBrowser`。

| 浏览器发行物 | 平台 | 字节 | 二次组件及核查结果 |
|---|---|---:|---|
| [pdf-lib 1.17.1](https://github.com/Hopding/pdf-lib/tree/v1.17.1) | 两端 | 525,099 | 对照 `dist/pdf-lib.js.map` 和 [上游 yarn.lock](https://github.com/Hopding/pdf-lib/blob/v1.17.1/yarn.lock)。标准字体度量、UPNG 与 pako 1.0.11 复用主表声明。另附 [pako 1.0.10 MIT](licenses/vendored/pdf-lib/pako-1.0.10/LICENSE) 与 [Zlib 文件头](licenses/vendored/pdf-lib/pako-1.0.10/zlib-1.txt)，以及 [tslib 1.11.1 的 Apache 条款](licenses/vendored/pdf-lib/tslib-1.11.1/LICENSE.txt) 和 [微软署名](licenses/vendored/pdf-lib/tslib-1.11.1/CopyrightNotice.txt)。保留 base64-arraybuffer、Mozilla、XPDF 及 [PDFKit](licenses/pdf-lib/pdfkit-LICENSE.txt) 改编声明 |
| [jsQR 1.4.0](https://registry.npmjs.org/jsqr/1.4.0) | 两端 | 256,885 | Apache-2.0。包未声明额外运行依赖。检查 `dist/jsQR.js` 未发现独立包的许可段落 |
| [exifr 7.1.3](https://registry.npmjs.org/exifr/7.1.3) | 两端 | 75,848 | MIT。包未声明额外运行依赖。`full.umd.js` 中的 Copyright 标签属于 EXIF 等文件元数据字段 |
| [KaTeX 0.19.3](https://registry.npmjs.org/katex/0.19.3) | 两端 | 273,249 | MIT。保留 `dist/katex.js` 里来自早期 React 的辅助函数改编说明与 Apache 全文。另附 SVG 字形的 Design Science 和 Khan Academy 署名、SIL OFL 1.1 与保留字体名。脚本按同版 TTF 名称表的 nameID 13 逐组核查 |
| [SQL Formatter 15.10.1](https://registry.npmjs.org/sql-formatter/15.10.1) | 两端 | 319,808 | MIT。浏览器文件有 nearley 运行时代码，同版 `dist/sql-formatter.min.cjs.map` 唯一外部包路径标明 [nearley 2.20.1](https://registry.npmjs.org/nearley/2.20.1)。复用其主表 MIT 全文与 Kartik Chandra、Tim Radvan 署名 |
| [@pdf-lib/fontkit 1.1.1](https://registry.npmjs.org/@pdf-lib%2ffontkit/1.1.1) | Windows | 758,440 | MIT 分支，另有多项内联代码与第三方文字排版来源，详见下文 |
| [docx 9.21.0](https://cdn.jsdelivr.net/npm/docx@9.21.0/dist/index.cjs) | Windows | 1,119,068 | [MIT](https://github.com/dolanmiu/docx/blob/9.21.0/LICENSE)。只在需要 Word 输出时取得 CJS 核心。内嵌 [nanoid 6.0.2](licenses/vendored/docx/nanoid-6.0.2/LICENSE)、[fflate 0.8.3](licenses/vendored/docx/fflate-0.8.3/LICENSE) 和 stream-browserify 3.0.0 改编声明，与 ESM 核心共享 |
| [KaTeX WOFF2 字体](../scripts/katex-fonts.json) | 两端 | 259,792 | 同一上游包中 20 个字体原件。两端均按需获取。核对每个 URL、字节数、摘要、字族、字重、样式及 `science.latex` 用途。保留原有 OFL 及保留字体名 |
| [Apache ECharts 6.1.0](https://registry.npmjs.org/echarts/6.1.0) | Android | 1,121,883 | 检查 `dist/echarts.js.map`，复用 zrender 6.1.0 与 tslib 2.3.0 的许可。保留 ECharts 的 Apache LICENSE、NOTICE、D3 附加声明，以及 zrender 的 2013 年文件头和 2017 年 BSD 全文。Windows 直接打入的 ESM 组件也有相同声明 |
| [PDF.js 主模块 6.5.438](https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.min.mjs) | Android | 537,769 | 按原 JS 模块读取，校验见下文 |
| [PDF.js Worker 6.5.438](https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs) | Android | 1,327,591 | 与主模块配套，另含 Brotli 和编解码包装代码 |
| [Mediabunny 1.66.8](https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs) | Android 外部可选 | 767,157 | 仅核验原始 ESM。APK 不分发实现，来源与授权边界见下文 |
| [ocr-core](https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.js) | Android 外部可选 | 89,271 | Tesseract.js-core 7.0.0 的 JS 接口 |
| [ocr-wasm](https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm) | Android 外部可选 | 2,857,601 | 配套的 SIMD、LSTM WebAssembly 模块 |
| [ocr-chi](https://cdn.jsdelivr.net/npm/@tesseract.js-data/chi_sim@1.0.0/4.0.0_best_int/chi_sim.traineddata.gz) | Android 外部可选 | 1,718,768 | 简体中文整数模型，解压为 2,471,033 字节 |
| [ocr-eng](https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz) | Android 外部可选 | 2,952,873 | 英文整数模型，解压为 5,199,098 字节 |
| [@jitsi/rnnoise-wasm 0.2.1](https://cdn.jsdelivr.net/npm/@jitsi/rnnoise-wasm@0.2.1/dist/rnnoise-sync.js) | Android 外部可选 | 1,933,102 | 带权重的同步 WASM 和绑定脚本，未单独取得模型转发授权 |
| [ort-js](https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs) | Android 外部可选 | 77,024 | ONNX Runtime Web 1.31.1 浏览器绑定，包含 WASM 加载器 |
| [ort-wasm](https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm) | Android 外部可选 | 14,848,852 | 同版 WASM 引擎，调用时指定单线程 |
| [u2netp](https://cdn.jsdelivr.net/npm/@rmbg/model-u2netp@0.0.1/u2netp.onnx) | Android 外部可选 | 4,574,861 | U²-NetP 的 ONNX 格式权重。与桌面版来源的字节相同，镜像包未声明许可 |
| [whisper-js](https://cdn.jsdelivr.net/npm/@fugood/node-whisper-wasm@1.2.0-rc.3/wasm/whisper-node.js) | Android 外部可选 | 128,967 | whisper.node 预发布版单线程加载器 |
| [whisper-wasm](https://cdn.jsdelivr.net/npm/@fugood/node-whisper-wasm@1.2.0-rc.3/wasm/whisper-node.wasm) | Android 外部可选 | 4,732,910 | 同版 WASM，另核上游子模块、Emscripten 与 musl |
| [whisper-model](https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin) | Android 外部可选 | 32,152,673 | 多语言 tiny Q5_1，固定模型仓库提交和 LFS 摘要 |

**Word 核心复核。** Windows 声明核对 `dist/index.cjs` 的 SHA-256 `e531946b0c8c00c8451ca6978bb7aee5ae706c737299b8d28b3d2c02d491a3c1`，另以 `dist/index.mjs` 对照。两份文件里的 nanoid 字符表、非安全随机标识生成器和 fflate 浏览器实现三段内容分别相同。按 [9.21.0 锁文件](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) 保留对应的 MIT 全文，另单独核验 stream-browserify 改编段落中 Joyent 和 James Halliday 的 MIT 声明。Word 的 HTML 适配依赖仍按原构建核对，未将其算入这个 CJS 文件。

**数学组件的范围。** 两端均采用 mathjs 15.3.0 的源模块子集，保留 Apache LICENSE、NOTICE 和改编自 [lru-queue 的 ISC 条款](licenses/mathjs/lru-queue-LICENSE.txt)。[上游说明](https://github.com/josdejong/mathjs/blob/0f5c9095c38db71180a175990c73407db4a0db70/README.md) 单独列出 CSparse 的 LGPL-2.1+。早期预览使用整包浏览器构建，含 18 个稀疏代数实现文件，不适用本轮交付清单。当前 [构建检查](../scripts/math-subset.mjs) 与许可脚本会拒绝实际有字节贡献的 `function/algebra/sparse/` 或 `lib/browser/` 代码。再次恢复整包时应重新评估相应义务。

### Android 可选抠图与语音转写

APK 不内置这六份引擎或模型文件。相关工具在用户选好文件后按需获取，下载失败时也可从本地导入。仅在设备上使用，任务输入不属于下载请求。外部组件授权信息独立于实装 npm 清单。应用不提供二次镜像，也不把下载后的缓存随包分发。

**智能抠图。** [onnxruntime-web 1.31.1](https://registry.npmjs.org/onnxruntime-web/1.31.1) 声明 MIT。npm 原包未单列完整许可证，按同版上游保留 [Microsoft MIT](licenses/mobile-ml/onnxruntime-MIT.txt) 与[完整项目的第三方声明](licenses/mobile-ml/onnxruntime-ThirdPartyNotices.txt)。后者 338,088 字节，源码审查资料保留全文，移动端声明提供上游地址。该文件涵盖多个构建配置，不能据此断言每个模块都已链接到本版 WASM。JS 映射有 39 个来源，其中 21 个来自 onnxruntime-common，17 个来自 Web 层，另一个为 WASM 加载器。映射中未见额外 npm 第三方路径。如改为内置二进制，须先核对该构建的实际依赖和随附声明。

- [原始项目](https://github.com/xuebinqin/U-2-Net/issues/208) 说明代码及原模型适用 [Apache-2.0](licenses/mobile-ml/U-2-Net-Apache-2.0.txt)，署名 Xuebin Qin 等，参见 [U²-Net 论文](https://arxiv.org/abs/2005.09007)。训练集 DUTS 的条款另计。
- [rembg 作者说明](https://github.com/danielgatis/rembg/issues/837) 区分了 [rembg 的 MIT](licenses/mobile-ml/rembg-MIT.txt) 与上游模型授权。该讨论中特指的较大文件为 `u2net.onnx`，不能据此确定较小转换版 `u2netp.onnx` 的再分发权。[@rmbg/model-u2netp 0.0.1](https://registry.npmjs.org/@rmbg%2fmodel-u2netp/0.0.1) 没有许可字段。只读其模型数据，未加载其 JS。数据与 [rembg 的原件](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) 相同。保留 `LicenseRef-U2NetP-ONNX-Unconfirmed` 以标明尚未确认的转换版授权。

**语音转写。** [whisper.node 版本提交](https://github.com/mybigday/whisper.node/tree/b474a15d218825d2e8d5acecf5140680db760cab) 与 npm 归档的 gitHead 一致。[MIT 原文](licenses/mobile-ml/whisper-node-MIT.txt) 列出 ggml / whisper.cpp contributors、Jhen-Jie Hong 和 Hans Chen。另核查了[配套子模块](https://github.com/mybigday/whisper.rn/tree/4b48946fa56332632f522e5197628024905f9cce) 和 [vendor 版本表](https://github.com/mybigday/whisper.rn/blob/4b48946fa56332632f522e5197628024905f9cce/vendor/VERSIONS)。

- 保留 [whisper.rn MIT](licenses/mobile-ml/whisper-rn-MIT.txt)、[whisper.cpp MIT](licenses/mobile-ml/whisper-cpp-MIT.txt) 及 [vad.cpp MIT](licenses/mobile-ml/vad-cpp-MIT.txt)。子模块对应 whisper.cpp 1.9.6、ggml 1.1.0，Whisper 上游提交为 `9f255e3bcee6300e98c70815cb2b6ff95b30135a`，VAD 提交为 `adf856b7e68cc1fff8db5da2688e34b6fb46da7e`。绑定还导出 VAD、Parakeet 等入口。此次仅用 Whisper，不获取其他模型。
- 按构建脚本中的工具链保留 [Emscripten](licenses/mobile-ml/Emscripten-LICENSE.txt) 和 [musl](licenses/mobile-ml/musl-COPYRIGHT.txt) 声明。默认 4.0.13 与 ARM64 备选 4.0.14 的对应声明一致。此处为来源复核，未重构 npm 二进制的确切编译环境。
- [OpenAI Whisper](https://github.com/openai/whisper#license) 的代码及原始权重采用 [MIT](licenses/mobile-ml/openai-whisper-MIT.txt)。使用 [ggerganov 发布的量化版本](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1)。复核固定提交的 LFS 对象 ID、文件长度和 SHA-256。只记录公开文件 URL 与固定的内容分发路径，不记录临时签名。

[离线核验](../research/verify.py) 和[许可脚本](../scripts/licenses.mjs) 将[六份原件元数据](../scripts/mobile-assets.json)与[取证记录](../research/mobile-ml.json)对照，校验用途、来源、版本、字节数及摘要。需要重新联网核对 npm 归档 SHA-512、实际 CDN 字节和模型版本时，可运行 `py -3.9 -B research/mobile_ml.py`。该脚本只读取公开原件到内存，不运行下载代码。设备要求及实测限制见[实验报告](android-ml-evaluation.md)。

### Android 可选 RNNoise 语音降噪

APK 只携带来源、校验信息、设备端适配代码和许可说明。用户在 `audio.denoise` 中选择音频后才获取组件，也可从本地导入。请在适用条款允许的范围内自行取得组件，在本机处理有权使用的音频。不要将本地缓存、脚本、WASM 或模型另行打包转发。没有将用户音频发送到组件来源。

- [Jitsi 固定提交](https://github.com/jitsi/rnnoise-wasm/tree/cb529a59a8478fe604e57986fc96afdaecfa6fb7) 和 [npm 原包](https://registry.npmjs.org/@jitsi/rnnoise-wasm/-/rnnoise-wasm-0.2.1.tgz) 的同步发行文件逐字节匹配。其 npm 旧式 `licenses[]` 声明 Apache-2.0。脚本核对原始 [LICENSE](https://github.com/jitsi/rnnoise-wasm/blob/cb529a59a8478fe604e57986fc96afdaecfa6fb7/LICENSE) 并完整保留后附的 2013 ESTOS GmbH 与 BlueJimp SARL MIT 通知。异步版仍用早期模型，未纳入审核。
- [子模块](https://github.com/xiph/rnnoise/tree/372f7b4b76cde4ca1ec4605353dd17898a99de38) 代码为 BSD-3-Clause，保留 [COPYING](licenses/rnnoise/RNNoise-COPYING.txt) 及 [文件头声明](licenses/rnnoise/source-notices.txt)，后者另列 Gregor Richards、CSIRO、Octasic 等作者。二进制再分发需要在文档或随附材料中保留版权、条件和免责声明。作者名称和组织名称不得擅用于背书。
- [构建脚本](https://github.com/jitsi/rnnoise-wasm/blob/cb529a59a8478fe604e57986fc96afdaecfa6fb7/build.sh) 选用 emmalloc，Dockerfile 固定 [Emscripten 3.1.14](https://github.com/emscripten-core/emscripten/tree/3.1.14)。WASM 符号包含 emmalloc、memcpy 和 memset。另附 [Emscripten 许可](licenses/rnnoise/Emscripten-LICENSE.txt) 与 [musl 版权](licenses/rnnoise/musl-COPYRIGHT.txt) 作为实现来源参考，不表示已还原上游完整链接清单。
- [训练权重归档](https://media.xiph.org/rnnoise/models/rnnoise_data-0b50c45.tar.gz) 由子模块自动获取。五个成员中未见独立许可。核对 1,440,118 字节的内嵌 WASM，找到 43 个与 `src/rnnoise_data.c` 逐字节一致的权重、偏置、索引和缩放数组，7 个未匹配的浮点备选数组均有对应的已匹配 int8 版本。[上游 284](https://github.com/xiph/rnnoise/issues/284) 和 [286](https://github.com/xiph/rnnoise/issues/286) 尚未澄清权重授权。`LicenseRef-RNNoise-Weights-Unconfirmed` 仅标记这项不确定性。
- [研究快照](../research/assets.json) 只保留散列、长度、数组偏移和来源，不保存或执行模型。用 `py -B research/sizes.py --verify-cdn '@jitsi/rnnoise-wasm'` 核查 npm 及 CDN 字节，用 `py -B research/collect.py --part assets jitsi/rnnoise-wasm` 对照官方模型。离线核查使用 `py -B research/verify.py`。

### Android 可选 OCR 组件

**APK 不附带 OCR 引擎、脚本或模型。** 四个文件和三个 npm 来源列在外部参考声明。已把 [上游固定提交](../research/assets.json) 的 Git 文件标识、[npm 归档与文件](../research/packages.json) 的 SHA-512 和 SHA-256 以及 jsDelivr 原件逐项核对。许可脚本还会核验解压后两份模型的长度、摘要和页面中是否意外嵌入原文件。

- [核心包](https://github.com/naptha/tesseract.js-core/tree/acffef2b66eb44a31df297e11d905f4b39001068) 的作者字段为 antimatter15，贡献者为 jeromewu，随包 [Apache-2.0 全文](licenses/ocr/core-Apache-2.0.txt)。[编译脚本](https://github.com/naptha/tesseract.js-core/blob/acffef2b66eb44a31df297e11d905f4b39001068/build-with-docker.sh) 使用 [Emscripten 4.0.15](licenses/ocr/Emscripten-LICENSE.txt)。[源依赖表](https://github.com/naptha/tesseract.js-core/blob/acffef2b66eb44a31df297e11d905f4b39001068/.gitmodules) 指向 [Balearica 对 Tesseract 5.3.0 的分支](https://github.com/Balearica/tesseract/tree/2a9c1c49c360462733c386d2a44fcd22c4e21411)，另列 [上游作者名单](licenses/ocr/Tesseract-AUTHORS.txt) 和 [Leptonica 1.83.0 的 BSD 声明](licenses/ocr/Leptonica-LICENSE.txt)。
- 上游 [build.sh](https://github.com/naptha/tesseract.js-core/blob/acffef2b66eb44a31df297e11d905f4b39001068/build.sh) 还列出 [GIFLIB](licenses/ocr/giflib-COPYING.txt)、[IJG JPEG](licenses/ocr/libjpeg-README.txt)、[libpng](licenses/ocr/libpng-LICENSE.txt)、[libtiff](licenses/ocr/libtiff-COPYRIGHT.txt)、[WebP](licenses/ocr/libwebp-COPYING.txt) 及其[专利说明](licenses/ocr/libwebp-PATENTS.txt)、[OpenLibm](licenses/ocr/openlibm-LICENSE.md) 和 [zlib](licenses/ocr/zlib-README.txt)。这些是对应提交的构建输入，并未断言所有可选功能最终都保留在 WASM 中。libtiff 主站本次访问受限，两个同提交源码镜像的版权文件逐字节一致。原始路径、镜像和摘要均见 [索引](licenses/SOURCES.json)。
- [语言包对应提交](https://github.com/naptha/tessdata/tree/b86746569320a6103cea84cc2b8d9ee74f0f45d3) 的作者字段为 Balearica，贡献者为 Balearica 和 jeromewu。两个 npm 包元数据标 MIT，未附 MIT 全文。应用单列作者字段和通用 MIT 条款。[后续仓库](https://github.com/naptha/tessdata/tree/806cd9adc8c6e8abc11c782db1818c990576bebc) 已附 [Apache-2.0](licenses/ocr/naptha-tessdata-Apache-2.0.txt)，不能把后来的许可文件当作旧归档中的文件。
- [整数化脚本](https://github.com/naptha/tessdata/blob/b86746569320a6103cea84cc2b8d9ee74f0f45d3/gzip-integerize-traineddata.sh) 使用 `combine_tessdata -c` 后 gzip 压缩。所选 `4.0.0_best_int` 对应 [tessdata_best 原始模型](https://github.com/tesseract-ocr/tessdata_best/tree/e9f15884bc503cf905c8a1dbbc9cb14458152628)，其 README 明确全部数据使用 [Apache-2.0](licenses/ocr/tessdata_best-Apache-2.0.txt)。本轮核对了发布文件、仓库快照和转换途径，未独立重训或重做量化。分发模型时须另行复核版权及修改说明，不宜只按 npm 的 MIT 字段处理。

### Android 可选视频组件 Mediabunny 1.66.8

**APK 不附带该模块的代码。** 使用相关视频工具时获取原件，也可由用户从本地导入。文件长度须为 767,157 字节，SHA-256 须为 `e3792bdb58f6ea8de3d74a30b380057661a7621447a54df21090a0b3c8da8d8b`。许可脚本将它单列在 `manifest.json` 的 `externalBrowser`，`browserFiles` 中标记为 `external-only`，不计入 `included`。关于页另列参考声明。

- [npm 原包](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) 和锁文件 SHA-512 一致，主包许可证为 [MPL 2.0](licenses/mediabunny/MPL-2.0.txt)。[上游构建脚本](https://github.com/Vanilagy/mediabunny/blob/4a470008c6ec73c0ae614d7446e84374f78770ac/scripts/bundle.ts) 以 `src/index.ts` 为入口。对照同版未压缩的 `dist/bundles/mediabunny.mjs`，看到 65 个 `src/` 模块和 5 个 `shared/` 模块，未发现第三方 npm 运行库路径、编解码扩展包或 WASM。包声明的两个 `@types` 依赖只提供类型。
- [完整源码树](https://github.com/Vanilagy/mediabunny/tree/4a470008c6ec73c0ae614d7446e84374f78770ac) 与 [源码 ZIP 入口](https://github.com/Vanilagy/mediabunny/archive/4a470008c6ec73c0ae614d7446e84374f78770ac.zip) 按 npm 的 `gitHead` 固定。已用 [GitHub 的递归树接口](https://api.github.com/repos/Vanilagy/mediabunny/git/trees/4a470008c6ec73c0ae614d7446e84374f78770ac?recursive=1) 对照 npm 中全部 68 个 `src/` 文件的 Git 对象标识，逐项一致。npm 包缺少 `shared/` 和构建脚本，故源码入口指向完整提交。相关对象标识见 [调研快照](../research/packages.json)。
- [Mozilla FAQ 第 16 问](https://www.mozilla.org/en-US/MPL/2.0/FAQ/#minified) 将压缩 JS 视为可执行形式。依 [MPL 第 3 节](https://www.mozilla.org/en-US/MPL/2.0/#distributing) 对外分发时应使接收者能及时、以合理方式取得对应源码，告知获取途径，保留源文件声明，并保障其源码权利。若将来得到许可并改为自带，还应复核上游链接持续可用，必要时随附对应源码。修改受 MPL 覆盖的文件时须提供相应修改后的源码。独立的应用代码可另行授权。
- [PCM 转换源码](https://github.com/Vanilagy/mediabunny/blob/4a470008c6ec73c0ae614d7446e84374f78770ac/src/pcm.ts) 明示参考 [bogdan 2012 年的 G.711 实现](https://github.com/dystopiancode/pcm-g711/tree/5b8cc6a247c6eb4ee35dfb25904a89042a91438f)。其 README、C/头文件和仓库目录未见明确许可，关联的外部文章本次无法访问。依据 [GitHub 对未授权仓库的说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)，仅凭公开可读无法确认独立再分发权。这是本次避免随包附带该组件的原因，未据此判定上游违法。
- [Vorbis 解析](https://github.com/Vanilagy/mediabunny/blob/4a470008c6ec73c0ae614d7446e84374f78770ac/src/codec-data.ts#L2457) 提到 [FFmpeg 的 vorbis_parser.c](https://github.com/FFmpeg/FFmpeg/blob/4bb39122545d627f11db62ff3fb503c1d27218aa/libavcodec/vorbis_parser.c)，参考声明保留 Justin Ruggles 署名及 LGPL-2.1-or-later 链接。另保留 [Hallo Weeks 的 MIT 声明](licenses/mediabunny/halloweeks-MIT.txt)。这些参考来源需在任何改为内置的计划中重新评估。它们不计作独立随包 npm 依赖。

### Android GIF 编码 Worker

[gif.js 0.2.0](https://registry.npmjs.org/gif.js/-/gif.js-0.2.0.tgz) 仅使用 `dist/gif.worker.js`。原文件共 16,636 字节，SHA-256 为 `ca9e3048557ec05d619e18b83403cd3669c88939e5fa2d6034ce7625d445970d`。只在实际输出含该模块时加入以下声明。此文件由本地页面提供，不计入通过 CDN 获取的文件。

- 从 [对应提交的 README](https://github.com/jnordberg/gif.js/blob/55bdbfea897753787fd2f4efc62f144371351522/README.md#license) 和 npm 原件提取 Johan Nordberg 2013 年的 MIT 全文与致谢。许可清单同时保留 [GIFEncoder](https://github.com/jnordberg/gif.js/blob/55bdbfea897753787fd2f4efc62f144371351522/src/GIFEncoder.js) 和 [LZWEncoder](https://github.com/jnordberg/gif.js/blob/55bdbfea897753787fd2f4efc62f144371351522/src/LZWEncoder.js) 的作者与改编说明。原始 ActionScript 项目 [as3gif 存档](https://storage.googleapis.com/google-code-archive/v2/code.google.com/as3gif/project.json) 也标记 MIT。
- [TypedNeuQuant](https://github.com/jnordberg/gif.js/blob/55bdbfea897753787fd2f4efc62f144371351522/src/TypedNeuQuant.js) 含 Anthony Dekker 1994 年的独立授权，要求版权声明保持完整，使用 `LicenseRef-NeuQuant-1994` 标注。[构建脚本](../scripts/build-mobile.mjs) 在进入 Blob 前为 Worker 前置上述三个源文件的首个完整块注释，合计 18,690 字节。清单脚本复核三个注释的摘要及预处理输入长度。
- Worker 的源映射还含 [browser-pack](https://github.com/browserify/browser-pack) 的 442 字节加载代码。上游未附完整构建锁文件。核对当时匹配 Browserify 13.1.1 的 6.0.1 和 6.0.2 两个 npm 原包，加载代码和 [MIT 全文](licenses/gif-js/browser-pack-LICENSE.txt) 分别逐字节相同，清单只保留一份。两个包的 SHA-512 和加载代码摘要记录在 [索引](licenses/SOURCES.json)。

## pdfjs-dist 6.5.438

### Android 两个 JS 模块

两个固定文件来自 [Mozilla v6.5.438](https://github.com/mozilla/pdf.js/tree/v6.5.438) 对应的 [npm 归档](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz)。Android 在工具需要时下载原件并校验，后续复用本机缓存。归档的 `legacy/build/pdf.mjs.map`、`pdf.worker.mjs.map` 仅用于核查同版未压缩构建的来源，不随应用加载。二者分别列有 267 和 322 个输入，其中 core-js 模块记录为 192 和 183 条，两个压缩文件的运行时代码都明确标注 core-js 3.51.0。

- [Apache-2.0 全文](licenses/pdfjs-dist/LICENSE) 与两个模块共有的 Mozilla 页首、各年份版权、Opera Software ASA 和 Glyph & Cog 署名单列保留。代码实际含 [core-js 3.51.0](licenses/vendored/pdfjs-dist/core-js-3.51.0/LICENSE)，采用 [Mozilla 锁文件](https://github.com/mozilla/pdf.js/blob/v6.5.438/package-lock.json) 的 SHA-512 校验归档。
- Worker 的 [Brotli 解码代码](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/brotli) 保留 Google 2017 年文件头与 [Brotli Authors 的 MIT 全文](licenses/pdfjs-dist/brotli/LICENSE_BROTLI)。另有 [JBIG2](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/jbig2)、[OpenJPEG](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/openjpeg)、[qcms](https://github.com/mozilla/pdf.js/tree/v6.5.438/external/qcms) 的 JS 包装代码。归档使用下表对应的三份 `LICENSE_PDFJS_*`，其上游存放路径是 `wasm/`。Android 没有打入 WASM 文件，也没有打入独立 CMap、字体、ICC、QuickJS 或查看器图标。
- 核验只允许上述两份文件同时出现，缺少其一、加入额外资源或改动校验值均中止。PDF.js 或其额外资源意外内置时构建将中止。Windows 继续单独管理完整的 PDF.js npm 组件。

### Windows 完整 npm 组件

[项目主许可](licenses/pdfjs-dist/LICENSE) 是 Apache-2.0。以下文件来自 [锁定版本](https://registry.npmjs.org/pdfjs-dist/6.5.438) 的 npm 发布物，属于不同的资源和许可。建议保留上游目录布局，避免精简脚本按扩展名误删 LICENSE 开头的无后缀文件。

| 目录 | 内容与原始许可 | 分发处理 |
|---|---|---|
| cmaps | [Adobe CMap 许可](licenses/pdfjs-dist/cmaps/LICENSE) | 保留版权、条件、免责和名称使用限制 |
| standard_fonts | [PDFium / Foxit 的 BSD 声明](licenses/pdfjs-dist/standard_fonts/LICENSE_FOXIT) | 同字体资源保留全文 |
| standard_fonts | [Liberation 字体协议及 GPLv2](licenses/pdfjs-dist/standard_fonts/LICENSE_LIBERATION) | 当前包附 Red Hat 的 GPLv2 与字体例外，按本版原文处理。例外允许在文档中嵌入时不因字体本身使文档受 GPL 约束，重新分发字体文件仍应复核源码、修改与商标限制 |
| iccs | [CC0 1.0](licenses/pdfjs-dist/iccs/LICENSE) | 保留原始声明便于追溯 |
| wasm | [JBIG2](licenses/pdfjs-dist/wasm/LICENSE_JBIG2) 与 [Mozilla 包装层](licenses/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2) | 包含 PDFium BSD、Apache 条款和包装代码说明 |
| wasm | [OpenJPEG](licenses/pdfjs-dist/wasm/LICENSE_OPENJPEG) 与 [包装层](licenses/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG) | 保留两份 BSD 类声明 |
| wasm | [qcms](licenses/pdfjs-dist/wasm/LICENSE_QCMS) 与 [包装层](licenses/pdfjs-dist/wasm/LICENSE_PDFJS_QCMS) | 保留两份 MIT 类声明 |
| wasm | [QuickJS](licenses/pdfjs-dist/wasm/LICENSE_QUICKJS) 与 [包装层](licenses/pdfjs-dist/wasm/LICENSE_PDFJS_QUICKJS) | 保留两份 MIT 类声明，包括回退脚本使用的通知 |

## @pdf-lib/fontkit 1.1.1

[发布包元数据](https://registry.npmjs.org/@pdf-lib%2ffontkit/1.1.1) 与 [分支说明](https://github.com/Hopding/fontkit#license) 明示 MIT。作者栏列 Andrew Dillon，贡献者列 Devon Govett。该包的根目录没有独立 LICENSE 文件。[分支 README 中的许可声明](licenses/fontkit/fork-license-excerpt.txt) 已存档，另附 [原始项目 MIT 许可](licenses/fontkit/foliojs-fontkit-LICENSE.txt) 与 [内嵌通知](licenses/fontkit/embedded-notices.txt)。原始项目许可保留了 Devon Govett 署名，未将其冒充为该分支单独发布的许可文件。

Windows 使用时获取 UMD，另用同版 ESM 交叉核验。两种格式均含预打包的 JS。原包缺少 source map 和 `gitHead`。从 npm 另取 [1.1.0 归档](https://registry.npmjs.org/@pdf-lib/fontkit/-/fontkit-1.1.0.tgz)，核对 npm 的 SHA-512 后，将四份 `dist/fontkit.{es,umd}{,.min}.js` 与 1.1.1 逐字节对照，结果完全相同。使用 [1.1.0 的公开锁文件](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock)、[Rollup 配置](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/rollup.config.js) 和实际代码标记核对。版本归属是按这些证据追溯的结果，缺少上游逐个模块的最终发布构建记录。

- 补入 30 组内联来源，含 Babel 辅助函数、Buffer、base64-js、iconv-lite、[ieee754 的 BSD 声明](licenses/vendored/fontkit/ieee754-1.1.13/LICENSE)、解压、Unicode 属性和比较函数等。UMD 内嵌 pako，ESM 单独引用。UMD 复用已有的 pako 1.0.11 许可。对照上游归档摘要，并在索引保留每份原包 SHA-512。五个只有 MIT 声明的库保留作者字段和 README 许可段，另附 [通用 MIT 条款](licenses/spdx/MIT.txt)。
- 保留 [浏览器端 Node 移植说明](licenses/fontkit/browser-ports.txt)、Joyent 和 Niklas von Hertzen 的声明、Google 的 [Apache-2.0 全文](licenses/fontkit/Apache-2.0.txt)。加入 [Unicode 数据许可说明](licenses/fontkit/Unicode-2020.txt)。上游还注明文字排版参考或改编自 HarfBuzz，未标注确切提交，补充 1.8.8 的 [COPYING](licenses/fontkit/harfbuzz/COPYING) 及 [Indic](licenses/fontkit/harfbuzz/hb-ot-shape-complex-indic.cc.txt)、[Arabic](licenses/fontkit/harfbuzz/hb-ot-shape-complex-arabic.cc.txt)、[Fallback](licenses/fontkit/harfbuzz/hb-ot-shape-fallback.cc.txt) 文件头。这里记录 JS 改编的参考来源，不包括任何 HarfBuzz 或 ICU 本地二进制。
- 新版更换上游文件时需重新确认内联组件。用户自备字体的嵌入或子集处理还受相应字体的独立许可约束。

## 界面图标和 Nunito 字体

- 当前采用 [Lucide](https://github.com/lucide-icons/lucide) 线条图标，保留 ISC 和源自 Feather 的 MIT 声明。早期评估的 [@iconify-json/fluent-color 1.2.21](https://registry.npmjs.org/@iconify-json%2ffluent-color/1.2.21) 已从构建和依赖清单移除。该包的 info.json 指向 Microsoft 的 1.1.316 图标集。已归档 [同版 MIT 许可](licenses/fluent-color/LICENSE.txt) 与 [原仓库文件](https://github.com/microsoft/fluentui-system-icons/blob/1.1.316/LICENSE)，仅作调研留档。
- [@fontsource-variable/nunito 6.0.0](https://registry.npmjs.org/@fontsource-variable%2fnunito/6.0.0) 声明 SIL Open Font License 1.1。随附 [原始版权和许可全文](licenses/Nunito/LICENSE)。按 [OFL 条款](https://openfontlicense.org/open-font-license-official-text/) 与程序搭配分发时保留字体作者和许可。字体单独销售、改名、修改版本使用保留字体名等另有限制。若使用未修改的发行包 WOFF2 文件，可避免自行裁剪引起额外的字体修改与名称复核。

### 工具名拼音索引

自 0.6.0 起，[Windows](../scripts/build.mjs) 和 [Android](../scripts/build-mobile.mjs) 在构建时使用 [pinyin-pro 3.29.5](https://registry.npmjs.org/pinyin-pro/-/pinyin-pro-3.29.5.tgz) 为本项目的工具名生成全拼和首字母。上游作者为 zh-lx，采用 [MIT](https://github.com/zh-lx/pinyin-pro/blob/main/LICENSE)。[MIT 条款](https://opensource.org/license/mit) 要求在软件副本或实质性部分中保留版权和许可。本轮产物只包含自身名称的转换结果，未分发拼音库、原始字典或批量导出的词库，因此将其列作构建工具。若以后恢复运行时拼音库，清单脚本会依据实际输入归档原始许可。若单独导出词典数据，需重新核查来源。

## 复核与维护

- 完成对应构建后以 `node scripts/licenses.mjs --check` 和 `node scripts/licenses.mjs --mobile --check` 离线复核。两端都读取当前安装包里的发布文件和上游映射，校验声明的来源、摘要及合并文本中的实际字节。移动端关于页还单独附带 `mobile/plugins/text/NOTICE.txt`。
- Android 清单逐项对照 [下载文件清单](../scripts/vendor-mobile.mjs)，要求 PDF.js 的主模块和 Worker 齐全。来源、摘要、长度变化，或意外打包 PDF.js、原生库、未审核的稀疏数学模块时都会中止。
- `--mobile --check` 将发布入口与构建摘要、第三方清单、原文和源码说明比对。针对 Mediabunny、OCR、语音降噪、抠图和转写等外部实现，脚本还检查典型原文和 Base64 片段，防止意外内置。
- 对于单独获取的六个模型或引擎文件，HTML 核验拒绝包含 NUL 的二进制数据和两个加载器的固定标志。连续 Base64 字符串则解码前 768 字节并对照摘要。此检查不覆盖任意重编码或拆分。

- 在已安装锁定依赖并完成 SDK 构建缓存后运行 `py -B research/capture_notices.py`，从已安装包和官方来源恢复声明。脚本保留原文，并将来源、原包路径与摘要写入 [SOURCES.json](licenses/SOURCES.json)。许可证和声明按上游原文提供。
- [Rust 声明采集脚本](../research/canvas_crates.py) 仅针对当前原生包的 SBOM，按包和 SHA-256 核对后在内存中读取许可证。不会执行下载内容。生成的 [原文合集](licenses/canvas-native/rust/NOTICES.txt) 和 [来源索引](licenses/canvas-native/rust/SOURCES.json) 是补充核查材料。部分包可能没有独立许可文件，完整性需按索引和 SBOM 复核。
- 打包前检查 ZIP 条目，确认用户的 Data、个人设置、临时输出与按需下载目录均未混入。核对运行时版本和许可文件的对应关系。若有新原生模块、字库或模型，重新记录其源地址、版本、完整性校验及授权范围。
- `py -B research/verify.py` 可在离线状态核对快照、明细和许可原文字节。脚本会单列尚未获取的 Rust 包以及缺少常规许可文件的条目。通过校验只代表当前记录可复核，不能作为重新分发全部第三方原生模块的授权证明。

## 当前本地构建复核

- Windows 清单覆盖 101 个随包 npm 包版本、7 个只用于按需组件的包版本和 WebView2 SDK，共 224 项许可与补充声明。程序包使用 27 个按需获取的浏览器发行文件，包括 20 个字体文件。运行时和第三方工具另按由本机提供或在使用时取得的实际原件核验。
- Android 清单覆盖 45 个随包 npm 包版本、10 个只用于按需组件的包版本、9 项独立外部参考，共 169 项许可与补充声明。`pdf-lib` 采用上游预构建件，保留其中实际使用的 `tslib 1.11.1` 等声明。只供未交付 ESM 代码使用的 `tslib 1.14.1` 不计入。
- 由于打包器会把内嵌字体字节归入 CSS，[字体核对脚本](../scripts/mobile-fonts.mjs) 单独复核输入与成品页面。页面仅内嵌一份 Nunito，必须包含原作者和 [原包 OFL](licenses/Nunito/LICENSE)。20 份 KaTeX 字体按需获取并校验。条款参考 [SIL OFL 1.1](https://openfontlicense.org/open-font-license-official-text/)。
- 历史预览产物曾漏列 Nunito 包名或作者声明。请勿分发历史包、旧源码构建出的 Android 包或应用数据。
- 复查了 Lucide 与 Feather 的声明、七种 ICO 图像、SVG 和 Android 启动矢量。自有图标未授予公开许可。Android 图形和文档引擎另核对了 NeuQuant 声明和 PDF.js 内部测试字形。开发依赖、按需原件与随包分发内容不等同。

公开发布前请权利人核定自有授权范围和图标条款，妥善保存用于后续更新的签名，单独评估自托管外部引擎所需的许可与对应源代码。参考 [GitHub 仓库许可说明](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository)、[Android 签名](https://developer.android.com/studio/publish/app-signing) 和 [FFmpeg 许可](https://ffmpeg.org/legal.html)。
