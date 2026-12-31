# super-slime 测试报告

## 1.0.1 · 2026-12-31

| 项目 | 本次核验结果 |
| --- | --- |
| 自动化测试 | Windows 工具及公共逻辑 193 项通过，跳过 1 项可选的 Crossref 联网测试。移动端 312 项、交付脚本 16 项、Android 构建脚本 8 组均通过 |
| 工作流与任务 | 两端均验证了步骤搜索、返回后恢复、保存，以及失败任务带回原文和参数。编辑后需手动运行才会新建任务 |
| 多文件处理 | 两端各用 11 份 PDF 验证自然排序、倒序、移除、连续撤销和切换工具，合并后逐页核对顺序 |
| Windows | ZIP 内 118 个文件通过哈希校验。验证了首次安装、重复运行、升级备份、保留 Data 和额外文件，以及冲突保护。桌面程序版本为 1.0.1.0 |
| Android | APK 版本号 1.0.1，版本码 3000002，v1、v2、v3 签名验证通过。与公开的 0.1.0 APK 对比，包名与签名证书一致。升级测试保留偏好和工作流，SQL 格式化与二维码识别复用缓存，下载量为 0 字节 |

Android 验证使用签名 APK 内的页面、Edge 触屏视口及 JVM 测试环境。尚未在真机或模拟器上安装，系统分享、文件授权与软键盘等项目仍需[设备验收](docs/android-checklist.md)。

---

**0.1.0 历史报告 · 2026-12-29 · 构建与回归验证**

Windows 11 x64、150% 缩放、系统 WebView2、Node.js 24.14.0。首次准备的应用专用运行时为 Node.js 24.24.0。Android 在 Windows 上使用签名 APK 的实际页面、Edge 触屏视口、JDK 21、AOSP 接口与隔离存储。样本由测试生成或取自已核对的本机引擎。测试使用独立临时配置和含中文、空格的路径。

## 结果概览

| 项目 | 核验结果 |
| --- | --- |
| Windows 工具及公共逻辑 | 186 项通过，0 失败、0 取消、0 跳过 |
| 移动端 | 310 项通过，0 失败、0 取消、0 跳过 |
| 交付脚本 | 16 项通过。覆盖项目许可原文、单一产物、字体声明、源文件过滤、资源来源、测试日志及组件完整性 |
| 工具清单 | Windows 114 个、Android 109 个。10 类需求共 119 行，手机有 4 行缺少对应能力。详见[逐项边界](docs/coverage.md) |
| 对应关系 | [测试索引](docs/tool-tests.md)中 Windows 116 项、手机 137 项代表用例全部在本轮通过日志内。已关联全部注册 ID，未穷举所有设备、文件和选项组合 |
| Android 构建 | Python 8 组通过，Java 构建期检查共 757 项。另有 116 项分块保存检查，与构建期计数分列 |
| 调研与声明 | [快照校验](research/verify.py)覆盖 96 个候选仓库、135 份补充许可记录及 129 个 Rust 归档索引。两端重新生成并复核许可清单 |

**设备缺口**　没有在 Android 真机或模拟器上安装。系统分享菜单、文件提供器授权、保存后落盘、低内存、状态栏、安全区、返回手势、软键盘和硬件编解码需要[设备验收](docs/android-checklist.md)。另待验证干净 Windows 10 环境、混合 DPI 多屏和不同的系统策略。桌面程序未做商业代码签名，APK 使用本机开发证书。

## 实际安装文件

| 产物 | 大小 | 复核 |
| --- | ---: | --- |
| `super-slime.zip` | 1,924,653 字节 | 118 个程序文件，共 4,557,156 字节。逐项校验 CRC、SHA-256、组件来源及文档链接。ZIP 无个人 Data |
| `super-slime.apk` | 840,297 字节 | 签名 v1、v2、v3 通过。最低 API 26、目标 API 35，仅声明 INTERNET。入口 2,494,114 字节，解包后与当前前端逐字节相同 |

这些大小不含系统共享运行时、WebView 用户数据、模型与首次获取的引擎。校验值在文件旁的 `.sha256` 中。不同时间重新编译原生程序或使用不同签名，打包文件摘要会变化。

## 首页与匹配

- Windows 实际启动了项目和解压目录的两个 `Start.cmd`。同一配置重复启动能把带空格的中文 JSON 路径交给已有窗口。两次均验证首页、匹配、回车带入及原文不变。程序退出后测试连接关闭。
- 两端首页无搜索占位文字、常驻说明和首次下载面板。搜索和分类浏览没有触发组件获取。界面只保留首页、工具、工作流、任务及独立设置。七组工具不重不漏，收藏与最近可切换。缺少原生监控桥的浏览器显示 108 个工具，Android 原生清单和带桥测试覆盖 109 个。
- 实际检查 Windows 的首页、目录、JSON、组件与设置共 5 个页面，覆盖 730 × 490 至 1440 × 900、125% 至 200% 的 7 组布局。Android 页面检查 320、360、390、430 和 768 像素宽度。已保存[桌面首页](docs/screenshots/windows.png)、[工具页](docs/screenshots/windows-tools.png)、[手机首页](docs/screenshots/android.png)和[手机目录](docs/screenshots/android-tools.png)。
- Windows 使用 WebView2 的文件拖放事件，手机在触屏浏览器中传递真实 File 对象。验证单份 PDF 优先拆分、[两份 PDF 优先合并](docs/screenshots/windows-files.png)、[单份 JSON 直接格式化](docs/screenshots/android-files.png)、两份文本按顺序比较、Markdown 带入、错误 UTF-8 拒绝。文件只在选中对应编辑器后读取。Android 分享与手选 JSON Lines 回读一致。
- 验证 `tpys`、`tupianyasuo`、倒序英文、错拼、全角字符和扩展名。精确命中不再混入相似词。搜索时可用上下方向键和回车，中文输入法、组合键和长按不会提交额外任务。正在编辑时拖入文件会先保留输入并显示操作入口。
- 修复后复测了多文件夹的数量约束、过大的手机 PDF 和双文本、搜索中接收资源管理器文件时的标志错位、损坏配置的首次写入备份、旧版测试定位和拒绝消息。

## Windows 运行与交付

1. **冷启动。** 首次隔离启动到页面就绪为 1,520 ms，复开 1,288 ms。首次首页快照中 C# 宿主私有内存约 35 MiB，6 个 WebView2 相关进程合计约 204 MiB，后台 Node 进程为 0。JSON 处理后仍为 0。转换数据格式时启用 1 个 Node 进程，约 64 MiB。数据来自自动化窗口的单次快照，包含浏览器开销，仅作参考。
2. **按需准备。** Windows 压缩包的 90 个分块中，27 个独立库及字体未预装。选择文件前、无效输入和无关格式不取件。慢速准备时可改参数、暂停和继续。验证共享依赖、缺件、同长度损坏、定向清理、修复和断网复开。ZIP 与 7z 两种运行时来源的取消、断点续传、服务器忽略 Range、错误分段、超时和完整性检查均通过。
3. **真实下载。** [Windows 联网专项](scripts/windows-live-test.mjs)读取交付 ZIP 中的实际组件清单和本地分块，用空缓存顺序准备 114 个工具入口及两项按输出格式加载的依赖。共向固定来源发出 27 次请求，校验 7 个库和 20 个字体共 3,588,189 字节。重新创建加载器并禁止联网，全部复用，网络请求 0 次。此项仅覆盖模块准备，大型引擎和模型另测。
4. **缺失环境。** 在无可用系统 Node 的测试进程里，检查 15 个轻量工具、本机资源监控、档案读取和重试。分别使用本地固定原件及官方运行时来源，按需取得专用运行时后重开，未再次下载。12 项本地引擎探测、23 种无效配置与 7 种 FFmpeg / FFprobe 路径、取消和恢复场景通过。
5. **解压运行。** 使用临时中文路径解压 ZIP，运行宿主、服务与工作进程。已核对 11 项引擎及模型安装和实际输出，包括 Sharp、U²-NetP、Canvas、PDF.js、Tesseract、Pandoc、fd、ripgrep、FFmpeg、whisper.cpp 和 tiny。FFprobe 随 FFmpeg 使用。验证 H.264/AAC 解码、16 kHz 单声道音频逐字节回读、英语语音字幕和时间轴。
6. **任务和输出。** 真实回读 PDF 页序与宽度、图片尺寸、Word 正文与归档、二维码 PNG 和图表。验证同名输出、原件不变、双任务并行、等待中和执行中取消、失败回滚、重试、临时目录释放以及历史记录不含原文。解压包服务专项观察到的 176 个进程均退出。此项使用 27 次本地 npm 原件响应，外部请求 0 次，另有独立联网测试。
7. **升级。** 用本地旧包和当前包执行首次启动、升级、回退与复开。最近一次升级复用 30 个相同分块，合计 952,519 字节。工作目录部署前后配置摘要一致。已有程序被手动改动、路径冲突与清单异常时停止，原件及额外文件保留。

## Android 运行与交付

1. 使用两个独立配置验证首次获取、损坏响应拒绝、失败重试、本地导入和断网重开。40 个固定组件均可复用。签名 APK 页面测试使用本机固定原件。另一轮浏览器使用真实组件地址，语音模型通过系统网络配置获取同一固定文件。测试不提交用户文件。
2. 复测 PDF 合并和按页回读、中英文 OCR 按需选择、Word 和 Excel 解析、WebM 转 MP4 与重新解码、48 kHz WAV、抠图像素及语音字幕。断网后重新 OCR、转写与复用视频组件成功。20 份公式字体支持离线排版和定向清理后重新获取。
3. 复核原生分享授权、选择器、剪贴板确认、逐次 DOI 查询、受限组件下载与资源回收。JVM 文档接口完成 32 MiB 分段写入回读、取消和提供方故障。签名包中的 PDF 阅读流程创建 3 个对象，全部关闭。
4. 同一应用 ID 和证书下模拟覆盖升级。保留外观、收藏、停用、最近、工作流和默认参数。已缓存的 SQL 格式化和二维码识别两项组件在升级后新下载 0 字节。此处复用的是相同来源前端存储，未在 Android 包管理器实际覆盖安装。

## 跨端、复建与维护

- Windows 导出工作流，手机编辑成 480 × 360、执行并导回 Windows，原工作流和副本独立。偏好交换检查取消、选择性合并、重载、去重及排除私人数据。Windows 20 万行文本分 50 页逐页比对，手机 34,000 行分 9 页比对，另存全文和双栏差异均通过。
- 将源码包展开到独立的中文空格目录，使用锁文件安装 361 个 npm 包，仅复用 WebView2 SDK、锁定 Android 构建工具与本机 JDK。确认实际依赖来自新目录。两份一键构建脚本、交付测试、ZIP 内容与 WebView2 启动通过。没有带入原配置、原程序目录或开发签名。
- 独立重编的 Windows ZIP 与交付物相比，118 个条目中只有两个新编译的可执行文件及 `checksums.json` 不同。Android 的应用 ID、权限、平台和页面字节一致，新测试证书独立，无法用于覆盖原签名安装。复建验证功能和内容一致性，不保证整包逐字节重现。

### 复核入口

先按 [README](README_zh.md) 构建两端。引擎、测试数据和联网条件见[服务测试](docs/service-test.md)与[安卓说明](docs/android.md)。跳过项单独记录，不能当作通过。

```powershell
npm.cmd test
npm.cmd run test:mobile
npm.cmd run test:release
npm.cmd run test:packages
node scripts/ui-test.mjs release/super-slime/super-slime.exe verification --layouts --textdrop --finder --full --science
node scripts/cold-test.mjs release/super-slime/super-slime.exe
node scripts/local-engines-test.mjs release/super-slime
node scripts/probe-only-test.mjs
node scripts/runtime-resume-test.mjs
node scripts/runtime-test.mjs --7z
node scripts/mobile-test.mjs mobile-verification --textdrop
node scripts/mobile-selection.mjs
node scripts/mobile-cache.mjs
node scripts/mobile-doi.mjs
py -3.9 -B android/tests/test_build.py
node android/tests/apk-browser.mjs
node android/tests/apk-pdf-reader.mjs
py -3.9 -B research/verify.py
```

桌面专项另用独立标签分别执行 `--exchange --maintenance`、`--preferences`、`--large`、`--profile`、`--profile --utf16` 和 `--profile --broken`。Windows 联网专项运行 `node --import tsx scripts/windows-live-test.mjs --live`。移动端联网专项给 `mobile-test.mjs` 追加 `--live`。`node scripts/test-evidence.mjs --logs <Windows 日志> <移动端日志>` 使用 Node spec 完整输出核对已通过的代表用例。交付目录验证见[源码归档](docs/source-archive.md)。

日志、测试样本、配置文件、签名材料及本地构建目录均不纳入源码归档。
