# super-slime · Android

安装 `release/super-slime.apk` 即可。支持 Android 8.0 及以上，建议使用 Chromium 125 或更新的 Android System WebView。安装前核对来源和文件摘要。构建脚本不会连接手机、开启调试或更改设备设置。

## 用起来

- **首页** 点搜索框右侧的文件夹图标或中间的 Logo 选文件，也可在支持拖放的设备上拖入文件。点搜索框会显示常用工具，收藏和最近使用的工具优先。试试「压缩图片」、`tpys`、`.png` 或 `PNG 转 JPG`。打开匹配的转换工具会预选本次输出格式。
- **工具** 通过「全部」「收藏」「最近」切换列表，或按图片、音视频、PDF 与文档、文件、文本与开发、数据与计算、系统筛选。点星标即可收藏。
- **工作流** 用现成模板或自选 2 至 8 步。兼容的 Windows 配置可以通过 JSON [导入或导出](workflows.md)。
- **任务** 展开记录查看结果。点「修改输入」带回表单，核对后再运行。点「重新执行」会直接排队。确认清空任务或关闭应用前，请另存需要保留的结果。
- **设置** 点右上角齿轮，切换主题和配色，管理工具、缓存与偏好。原始声明位于「第三方组件与开源许可」。

### 文件与隐私

在「匹配工具」点「添加文件」继续选入，原有文件和关键词都会保留。点文件名展开列表，可以按名称排序、倒序、用箭头微调或点 × 移除单项。名称中的数字按大小排序。在同一列表中可撤销最近 10 次调序或移除。添加文件、重选或清空会重置撤销记录。

比如先选一份 PDF，再添加第二份，点「PDF 合并」。从工具返回匹配页时会保留调整后的顺序。直接在工具中选入的文件也可点「换工具」重新匹配。点「重选」换一批。

选一份 JSON 后点「JSON 格式化」带入内容。报错时，若有行列号，点「定位错误」可在全文中跳到对应位置。也可选择两份文本后点「文本差异比较」。手机首页的文本编辑入口适用于非空的 UTF-8 文件，合计最多 2,000,000 字节。文件只在选择工具后读取，输入过大时可先用文件工具分批整理。

一次最多选 64 个本机文件，各工具另有格式与体积限制。也可以使用 [Android 系统分享](android-share.md)，先确认接收再选择工具。目录分析只读取你明确授权的子目录信息，也能查看选中的 ZIP。详见[目录与空间](mobile-folder.md)和[系统摘要](mobile-system.md)。

每份输出上限 32 MiB。点击保存，再在系统对话框选择位置。保存使用新建文档流程，重名时系统可以自动编号。写入失败可能留下不完整的副本。输入和任务只保留在本次会话。

粘贴需确认，仅读取第一段纯文字，最多 131,072 个 UTF-16 代码单元。确认两分钟后失效。返回键优先收起输入焦点，再退出当前页面。

文字工具在本次会话中暂存最近一份未处理的文字，最多 200 万字符。重新打开同一工具的空白输入页，可以点「恢复草稿」或「丢弃」。关闭应用后草稿失效。剪贴板工具、DOI 查询和工作流的运行输入不暂存文字草稿。

「DOI 文献工具」在本机检查编号并生成链接。点「查询文献」并确认后，Crossref 可见该 DOI 和网络 IP。取消或失败后不会自动重试。

## 下载与离线使用

首次启动和浏览目录无需下载组件。用到相关工具时，程序只获取缺少的文件。需要照片、音视频等输入的工具会先检查所选文件。组件来自 jsDelivr，语音模型来自 Hugging Face，服务方可见请求地址和客户端 IP。处理文件、文件名及正文留在本机。

组件通过长度和 SHA-256 校验后存入 IndexedDB，相同内容可跨重启和升级复用。点「设置 → 工具缓存」可查看版本、占用和清理选项。卸载、清除应用数据、系统回收存储或组件更新后可能需要重新获取。连接失败时，可复制「所需组件」里的地址，在另一台设备取得对应原件，再点「从文件导入」。支持一次导入多份，无需解压语言包或改名。

| 场景 | 首次使用时可能需要的内容 |
| --- | --- |
| PDF、二维码识别、照片信息、公式、SQL 排版、绘图 | 对应的 JS 文件。公式字体单独校验，按组清理 |
| [短视频与字幕](mobile-subtitles.md) | Mediabunny |
| [人声降噪](mobile-denoise.md) | RNNoise |
| [文字识别](mobile-ocr.md) | 识别引擎及所选语言包。选 PDF 时另需 PDF 解析器 |
| [智能抠图](mobile-cutout.md) | ONNX Runtime 与 U²-NetP，约 18.6 MiB |
| [短音视频转写](mobile-speech.md) | Whisper 脚本、WASM 和模型，约 35.3 MiB。实验功能，支持 1 至 30 秒，占用约 615 MiB WASM 线性内存 |

共 40 个锁定文件，名称、来源和摘要见 [Android 许可清单](android-licenses.md)。手机使用系统 WebView，不需要桌面端 Node.js 或 FFmpeg。编解码能力、系统文件选择器和设备内存会影响实际体验。

## Windows 本地构建

双击项目根目录的 `Build-Android.cmd` 可完成前端检查、构建和打包。手动构建时使用 Node.js 24 或更新版本，第一次先执行 `npm.cmd ci`，再在项目根目录运行以下命令。

```powershell
npm.cmd run build:mobile
.\android\build.cmd
```

打包脚本要求 Python 3.9 及以上版本和 Windows 自带的 `curl.exe`。优先使用 JDK 11 或更新版本，可通过 `SUPER_SLIME_JDK` 指定根目录。首次获取的四份 Maven 构建工具共 151,623,481 字节。缺少 JDK 时下载校验过的 Corretto 21 ZIP，另需 202,681,918 字节及解压空间。下载位置为项目下的 `.cache/android`，不修改系统环境变量。无需安装 Android Studio、Gradle 或模拟器。

| 命令 | 用途 |
| --- | --- |
| `.\android\build.cmd` | 将 `dist/mobile-shell/index.html` 与构建清单核对后打包 |
| `.\android\build.cmd --offline` | 仅使用已校验的本机构建工具，生成同一 APK |
| `.\android\build.cmd --portable-jdk` | 使用项目缓存中的 Corretto 21 |
| `.\android\build.cmd --smoke` | 用最小页面验证工具链和签名，仅输出到 `.cache/android/smoke` |

初次下载中断可重试。固定来源、长度与 SHA-256 见 [tools.lock.json](../android/tools.lock.json) 和 [corretto.lock.json](../android/corretto.lock.json)。`--offline` 只限制构建工具的下载。

### 签名与升级

应用 ID 固定为 `app.superslime.toolbox.shell`，保留原按需安装的升级路径。清单仅声明 `android.permission.INTERNET`。覆盖安装需保持应用 ID 和签名证书相同，升级编号应递增。公开构建为内部升级编号预留了低位区间，既有用户可保留数据。个人构建使用本地开发证书，首次在新机器构建会生成新证书。签名目录 `.cache/android/signing/` 请妥善保管，勿分享、提交或随缓存清理。项目未在应用商店签名或发布。

输出为 `release/super-slime.apk` 和同目录的 `super-slime.apk.sha256`。报告 `.cache/android/report.json` 记录应用 ID、版本、证书指纹、页面与 APK 的 SHA-256、实际大小、权限和组件地址。可用以下命令核验，验签不需要私钥。

```powershell
.\android\build.cmd --offline --verify release\super-slime.apk
Get-FileHash -Algorithm SHA256 -LiteralPath release\super-slime.apk
```

请用可信渠道保留的证书指纹核对输出。首次在另一台机器复查可去掉 `--offline` 取得工具。脚本通过 apksig 检查 v1、v2、v3 签名，还核对应用 ID、目标 API 35、启动类、权限、备份与调试关闭、明文流量禁用、DEX 接口、图标、ZIP CRC 和资源表对齐。打包时要求入口页面和构建清单的摘要一致，APK 内的页面也必须与输入逐字节相同。

## 运行边界与扩展

[MainActivity.java](../android/src/app/superslime/toolbox/MainActivity.java) 只加载已签名 APK 内的 `assets/index.html`。使用 [loadDataWithBaseURL](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content) 建立本地安全源 `https://appassets.androidplatform.net/`，域名不指向远程页面。禁止外部导航、弹窗、混合内容、任意文件和内容提供器 URL 访问，并拒绝摄像头、麦克风和定位等网页权限请求。WebView 调试、Cookie、表单保存均关闭。启用 DOM 存储，供偏好与已校验组件持久化。若系统 WebView 启动失败、缺少关键浏览器能力或渲染进程终止，原生界面提供检查提示及重新打开按钮。

- 组件下载使用 [PackSource.java](../android/shell/PackSource.java)。前端只允许对锁定版本的 jsDelivr npm 发行文件及一个固定版本的 [Whisper 官方模型](https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin) 发起 GET。原生层比对完整 URL，不转发用户请求头和正文，单份上限 64 MiB。常规重定向禁止。针对 [Hugging Face 的文件分发方式](https://huggingface.co/docs/hub/main/models-downloading)，仅接受锁定模型的一次 302 跳转，原生层逐一核对协议、存储主机及对象路径，不把临时链接交给页面。更换对象或来源时需重新审定。网络不可达时可本地导入。
- 文献查询独立于 40 个固定组件的下载通道。[DoiSource.java](../android/shell/DoiSource.java) 限定 HTTPS 单次 GET 至 `api.crossref.org/works/`，仅接受一个规范化的 DOI 标识。拒绝重定向，响应限制 2 MiB，查询时限 15 秒。
- 页面拒绝外部脚本和页面导航。内联主脚本由 CSP 的 SHA-256 锁定，已验证的组件通过 `blob:` 和 Web Worker 载入。仅启用 WebAssembly 所需的 `wasm-unsafe-eval`。字体由内置资源或校验后的 FontFace 载入。[vendor-mobile.mjs](../scripts/vendor-mobile.mjs)、[mobile-assets.json](../scripts/mobile-assets.json) 与 [cache.ts](../mobile/cache.ts) 共同定义固定资源和复核逻辑。修改来源时还要同步修改原生和 CSP 允许列表并重新构建。
- [Documents.java](../android/src/app/superslime/toolbox/Documents.java) 根据 [Android Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files) 发起 `ACTION_OPEN_DOCUMENT` 与 `ACTION_CREATE_DOCUMENT`，仅处理当前选择器返回的有效 `content://` URI，不请求永久授权或广泛存储权限。目录工具另用 `ACTION_OPEN_DOCUMENT_TREE` 读取用户指定本机子目录的有限条目信息。HTML 使用 `<input type="file" multiple>`，脚本收到用户所选的 File，无需传递系统路径。
- [PageMessages.java](../android/src/app/superslime/toolbox/PageMessages.java) 对事件数据进行 JSON 转义。Android 返回键调用 `window.superSlimeBack()`，仅当该函数严格返回 `true` 时视为页面已处理。缺少函数、抛错、返回其他值或超时会回退到系统操作。选择文件、保存和粘贴请求互斥，应用在前台且入口受信任时才接受请求。

| 前端接口 | 行为 |
| --- | --- |
| `window.SuperSlimeAndroid.saveBase64(name, mime, base64)` | 传入不含 data URL 前缀的标准 Base64。返回布尔值表示是否受理。文件名会清理非法字符，用户确认后才分块写入。完成事件 `super-slime-save` 的 `detail` 包含 `ok`、`name` 和 `error` |
| `window.SuperSlimeAndroid.copyText(text)` | 写入纯文本，返回是否成功 |
| `window.SuperSlimeAndroid.requestPaste()` | 请求用户确认后读取纯文本，返回是否受理。完成事件 `super-slime-paste` 的 `detail` 包含 `ok`、`text` 和 `error` |
| `beginSave`、`appendSave`、`finishSave`、`abortSave` | 超过 512 KiB 时每次传送 192 KiB 原始字节的 Base64。保存、取消、写入失败和超时使用同一个请求标识，单份仍限 32 MiB |
| `requestDoi(id, value)` 和 `cancelDoi(id)` | 对当前一个 DOI 逐次询问。确认窗口两分钟超时，按请求 ID 匹配 `super-slime-doi` 事件。未确认不会发起请求 |
| `systemSnapshot(scope)` | 只读系统配置和存储容量。主动请求时才采集 |
| `startFolderScan(id,depth,limit)` 和 `cancelFolderScan(id)` | 本机目录选择、读取和取消，状态由 `super-slime-folder` 事件传回 |

面向移动端的新工具优先复用 [mobile/plugins/](../mobile/plugins/) 和 [mobile/io.ts](../mobile/io.ts) 的统一读写接口。避免向受限桥增加任意执行、任意路径读写或任意 URL 请求能力。架构参考 [Android 原生桥注意事项](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges)、[WebView 生命周期](https://developer.android.com/develop/ui/views/layout/webapps/managing-webview) 及 [Chromium 本地源行为](https://github.com/chromium/chromium/blob/main/android_webview/docs/web-platform-compatibility.md)。

## 开源选型与许可

GitHub 数据采样于 2026-12-27，日期为仓库最近推送的 UTC 日期，未将推送时间等同于稳定版本发布日期。下表项目只参与开发选型和本机构建。WebView 来自 Android 系统，APK 内前端依赖的版本与声明由前端构建时单独内联。

| 仓库 | Stars · 最近推送 | 许可、平台与选择 |
| --- | --- | --- |
| [robolectric/robolectric](https://github.com/robolectric/robolectric) | 6,130 · 2026-12-26 | 项目主许可 MIT，部分源另有 Apache-2.0 等声明。本次只在 Windows Java 环境使用 Maven 发布的 AOSP `android-all` 作为资源链接、编译与边界测试类库，不把系统框架加入 APK |
| [androidx/androidx](https://github.com/androidx/androidx/tree/androidx-main/webkit) | 6,179 · 2026-12-24 | Apache-2.0，AndroidX WebKit 的资源加载方案适合多文件。当前单文件页面采用系统 API，避免增加运行时 AAR |
| [google/bundletool](https://github.com/google/bundletool) | 4,062 · 2025-12-15 | Apache-2.0，跨平台 Java 工具，适合 AAB 和拆分发布。本项目仅交付通用 APK，未引入 |
| [AndroidIDEOfficial/AndroidIDE](https://github.com/AndroidIDEOfficial/AndroidIDE) | 3,615 · 2024-10-18 | GPL-3.0，已归档。面向 Android 设备上的完整 IDE，体积及目标不适合当前 Windows 构建流程，未复制源码 |
| [corretto/corretto-21](https://github.com/corretto/corretto-21) | 127 · 2026-12-26 | OpenJDK 官方下游发行版，GPL-2.0 与适用的 Classpath Exception，按包内 `legal/` 逐项声明。可直接解压到项目缓存，适配 Windows x64 |
| [Gilzone/html-open](https://github.com/Gilzone/html-open) | 13 · 2026-09-02 | 任意 HTML 打开器，许可未明确。仅作交互参考，不复用代码或分发 |

构建专用工具均来自发行方的 Maven 或官方 JDK 下载源。下表为实际下载体积，完整校验值以锁文件为准。构建工具、AOSP 框架、测试依赖和签名私钥均不随 APK 分发。

| 工具及核对来源 | 版本 | 字节 | 许可与用途 |
| --- | --- | ---: | --- |
| [AAPT2](https://dl.google.com/dl/android/maven2/com/android/tools/build/aapt2/8.7.3-12006047/aapt2-8.7.3-12006047.pom) | 8.7.3-12006047 | 2,053,791 | POM 标注 Apache-2.0，保留原包 NOTICE，资源编译与清单核查 |
| [apksig](https://dl.google.com/dl/android/maven2/com/android/tools/build/apksig/8.7.3/apksig-8.7.3.pom) | 8.7.3 | 506,969 | Apache-2.0，APK 签名及验证 |
| [R8 中的 D8](https://dl.google.com/dl/android/maven2/com/android/tools/r8/8.7.18/r8-8.7.18.pom) | 8.7.18 | 17,650,417 | 项目 BSD-3-Clause，POM 另列 Apache、MIT、BSD、CDDL/GPL 与 Classpath Exception、LGPL、EDL 等依赖许可。仅调用 D8 转换 Java 字节码 |
| [android-all](https://repo.maven.apache.org/maven2/org/robolectric/android-all/10-robolectric-5803371/android-all-10-robolectric-5803371.pom) | 10-robolectric-5803371 | 131,412,304 | POM 标注 Apache-2.0。编译、资源链接和部分 AOSP 类测试，不代表已经运行完整 Android |
| [Amazon Corretto](https://docs.aws.amazon.com/corretto/latest/corretto-21-ug/downloads-list.html) | 21.0.13.1.2 | 202,681,918 | 仅本地 JDK 不满足条件或指定 `--portable-jdk` 时使用，原 ZIP 保留许可及第三方声明 |

## 实测与复验

以下命令以 Windows、已准备的依赖和 Python 3.9 为例，其他 Python 3.9 及更高版本可替换 `py -3.9`。先按前文生成 APK，再从项目根目录运行。

```powershell
py -3.9 -B android\tests\test_build.py
node scripts/licenses.mjs --mobile --check
node scripts/mobile-assets.mjs --prepare
node android/tests/browser.mjs
node android/tests/apk-browser.mjs
node android/tests/apk-pdf-reader.mjs
node scripts/mobile-selection.mjs
node scripts/mobile-cache.mjs
node scripts/mobile-doi.mjs
node scripts/mobile-test.mjs android-check --live
```

`--prepare` 为测试下载并校验样本。`--live` 使用真实组件来源，输出放在 `artifacts/android-check`。浏览器测试可省略 `--live` 来复用本地样本。另可用 `node scripts/vendor-mobile.mjs --check-cdn` 单独核验下载。日常安装和构建都无需预取样本。

如已保留一份可信的旧 APK，可运行 `node scripts/mobile-upgrade-test.mjs "旧包路径"`，新包默认取 `release/super-slime.apk`。脚本比对应用 ID、签名和升级编号，在全新隔离的浏览器目录依次打开两个签名包内的实际页面。报告保存在 `artifacts/android-upgrade`。

| 验证层 | 覆盖 |
| --- | --- |
| 构建时 JVM | AOSP Intent、文件选择、粘贴、系统分享、目录扫描、保存、DOI 确认、组件下载与响应校验 |
| Python 与 apksig | 8 组测试，涵盖入口与签名包逐字节比对、版本、同名保护、损坏副本拒绝、CSP 和来源解析 |
| 浏览器与 Java 接口 | 中文与空格路径、JSON 粘贴复制、取消保存、PDF 合并后重新解析、WAV 重采样、PDF 阅读与 32 MiB 分段写入 |
| 签名包内页面 | 两个全新隔离配置分别验证损坏内容拒绝与重试、网络不可达时手动导入。重启后 40 个组件均可断网复用。报告与截图位于 `.cache/android` |
| 升级 | 同一签名下保留收藏、最近使用、停用项、默认参数、工作流和配色，已缓存且未变更的 SQL 与二维码组件不再下载 |

**实机范围**　当前主机上的 JVM 和 Edge 触屏测试使用真实打包页面与模拟设备事件，未在手机或 Android 模拟器安装。厂商选择器权限、文件落盘、返回手势、输入法、状态栏安全区、低内存和设备网络仍需[实机验收](android-checklist.md)。

## 首次准备的输入检查

照片转 PDF 与常规图片编辑的上限不同。转 PDF 可接收长截图，单边不超过 16384 像素且总像素不超过 2400 万。语音识别先尝试取得本机可解码的音轨。超限、音轨缺失或字幕文件重复时，页面会先提示原因。输入变化后重新检查，旧的选择回调不会覆盖新文件。音量或主体可辨识程度仍取决于实际执行效果。

结果定位会尊重系统提供的减少动态效果偏好。

## 带走收藏和外观

在「设置 → 收藏与外观」点「导出」，保存小型 JSON 文件。Windows 与 Android 可互传。在新设备上选择「导入」先看待加入的收藏，勾选需要的内容后点「应用偏好」。原有收藏和隐藏状态不变。同名的新收藏只按工具标识添加一次。希望保留本机外观时请取消第二项。工作流另行导出。此文件不包含用户正文、照片、路径、历史、操作参数或缓存。

## 长文和偏好恢复

较长的正文、比较文本与文字结果自动分页。切换到「编辑全文」即可修改。复制和保存针对完整结果，详情见[文字工具](desk.md)。长文行整理、字数统计及文本比较在独立线程中运行，仍可取消。遇到系统 WebView 版本过低或耗时过长的提示，可分段处理。

偏好记录损坏时应用会尽量恢复可用项，浏览工具期间保留原记录。在主动更改偏好前先检查收藏、默认参数和工作流。如果系统存储写入失败，本次会话仍能使用当前设置，退出前请导出重要工作流。
