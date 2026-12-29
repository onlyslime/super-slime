# super-slime 功能覆盖与验收边界

2026-12-29，按最初十类需求逐项核对两端源码和构建清单。界面的「工具」页把这些能力归到七个常用分组。下表按注册 ID 去重，分项明细按实际操作拆分。例如同一个文档转换工具支持多个导出格式。同名工具在两端支持的格式、体积和输出质量可能不同。

<!-- coverage:start -->
Windows 注册 **114** 个工具，Android 注册 **109** 个工具。
共列 **119** 个功能行，Android 缺少其中 **4** 行的直接实现。按插件去重后有 **5** 个桌面 ID 尚未在手机端注册。

| 平台 | PDF | 图片 | 视频 | 音频 | 文档 | 文件 | 开发者 | 系统 | 科研与数据 | 其他 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Windows | 17 | 18 | 14 | 7 | 8 | 14 | 13 | 9 | 12 | 2 |
| Android | 17 | 18 | 14 | 7 | 7 | 14 | 13 | 5 | 12 | 2 |
<!-- coverage:end -->

- 分项表内代码是可运行的插件 ID。横线表示该端缺少这一项的直接实现。合并与拆分、文字与视觉对比分别列出。
- **Windows** 依据 [验收记录](../TEST_REPORT.md) 和各模块测试。核对已验证的主要处理路径，未覆盖所有输入组合、系统策略和驱动。
- **Android** 的处理逻辑在隔离 Edge 触屏环境中验证。可执行 `npm.cmd run test:mobile`，包含 PDF 阅读和 XLSX 测试。另单独复测了 [Office 转换与正文提取](../tests/mobile-documents.test.mjs) 及 [分块保存桥接](../tests/mobile-bridge.test.mjs)。APK 的签名、清单和解包页面验证见 [Android 构建与验证](android.md)。**Android 实机验收仍待完成**，包括系统文件选择和落盘、剪贴板授权、返回手势、编解码兼容和低内存行为。
- **本地与联网**　文件和正文在本机处理。Windows 与 Android 首次使用某项功能时获取缺少的依赖，之后可离线复用校验通过的组件。两端的组件来源按清单限定。查询 DOI 时每次都需确认。
- **文件与副本**　Windows 文件操作生成结果副本，重命名和分类也保留原件。手机仅处理经系统选择的文件或用户授权的本机目录信息。Android 宿主单次最多选择 64 项，单份另存结果最多 32 MiB，各工具还可能有更低的上限。下文容量按二进制单位计算。

## 1. PDF

依据 [桌面 PDF 与文档](pdf.md)、[手机 PDF](mobile-pdf.md)、[编辑测试](../tests/mobile-pdf.test.mjs) 和 [阅读测试](../tests/mobile-pdf-reader.test.mjs)。按页重建的 PDF 可能丢失交互表单、签名和书签。手机单份 PDF 最多 24 MiB、400 页。文字提取、对比与逐页渲染使用 PDF.js 主模块和 Worker，部分依赖外部字符映射、特殊编解码器和字体的文档会报错或有显示差异。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| 合并 PDF | `pdf.merge` | `pdf.merge` | 至少两份，按列表顺序合页。手机一次最多 32 份 |
| 拆分 PDF | `pdf.split` | `pdf.split` | 按固定页数或自定义页码分组。手机一次最多输出 80 份 |
| 提取页面 | `pdf.extract` | `pdf.extract` | 按页码、区间、奇偶页取页 |
| 删除页面并导出副本 | `pdf.delete` | `pdf.delete` | 排除所选页，拒绝生成零页文档 |
| 页面旋转 | `pdf.rotate` | `pdf.rotate` | 指定部分或全部页面，按 90° 的整数倍附加旋转 |
| 页面排序 | `pdf.extract` | `pdf.extract` | 输入目标页序，支持倒序和重复取页。没有拖动缩略图排序 |
| PDF 压缩 | `pdf.compress` | `pdf.compress` | 两端均有结构压缩，可在未缩小时保留原样副本。桌面另可重压嵌入照片，或把扫描页栅格化。栅格化后文字层、链接和表单失效 |
| PDF 转图片 | `pdf.toImages` | `pdf.toImages` | 逐页渲染 PNG、JPEG 或 WebP。桌面需 PDF.js 和图像组件。手机 36 至 240 DPI，单页最多 800 万像素且单边不超过 8,192 像素，每批最多 80 张 |
| 图片转 PDF | `pdf.fromImages` | `pdf.fromImages` | 一张一页。桌面多页 TIFF 仅取首页。手机最多 24 张 JPEG、PNG 或 WebP，白底 JPEG 重编码 |
| 提取 PDF 文本 | `pdf.text` | `pdf.text` | 按页提取既有文字层为 UTF-8。手机可保留分页符，每批最多 400 个选定页、正文总共 2 MiB。纯扫描件需先做 OCR |
| 提取 PDF 图片 | `pdf.images` | `pdf.images` | 两端解码内嵌位图为 PNG，同一页的重复引用只导出一次。矢量图、遮罩不独立导出 |
| 添加页码 | `pdf.number` | `pdf.number` | 可指定格式、起始号、位置及页码范围。手机中文标签用设备字体渲成图层 |
| 添加水印 | `pdf.watermark` | `pdf.watermark` | 文字水印，可居中或平铺，调整角度与透明度 |
| OCR 识别 | `pdf.ocr` | `pdf.ocr` | 两端用 Tesseract 及简中或英文模型。桌面输出文字或可搜索 PDF。手机处理图片及扫描 PDF，每批最多 6 份、8 页，导出纯文本。识别结果需校对 |
| 查看元数据 | `pdf.info` | `pdf.info` | 文档标题、作者、页数及文件大小等属性 |
| 编辑或清除元数据 | `pdf.metadata` | `pdf.metadata` | 仅文档级 Info 与 XMP。不会清除正文、批注和附件内的个人信息 |
| PDF 文字对比 | `pdf.compare` | `pdf.compare` | 按原版、新版顺序比对文字层增删行。手机页码选择同时作用于两份文件，单份最多 40 万个 UTF-16 单元。图片和排版变动另做视觉对比 |
| PDF 视觉对比 | `pdf.visual` | `pdf.visual` | 按页码、左上角对齐后标色输出，包含页面尺寸变化和缺页。重新排版可能产生大量差异 |

## 2. 图片

依据 [桌面媒体](media.md)、[手机图片](mobile-media.md) 和 [手机测试](../tests/mobile-media.test.mjs)。常规编辑只处理动图首帧。手机编辑通常限单张 20 MiB、2,400 万像素，设备可用内存也会影响解码。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| 批量格式转换 | `image.convert` | `image.convert` | 两端可导出 JPEG、PNG、WebP，桌面另有 AVIF、TIFF。重编码副本不保留 EXIF |
| 图片压缩 | `image.compress` | `image.compress` | 有损压缩，体积可能增大。桌面 PNG 使用索引色，手机导出 JPEG 或 WebP，可限制最长边 |
| 修改分辨率 | `image.resize` | `image.resize` | 等比缩放、裁满或补边，超出输入及画布上限时拒绝 |
| 裁剪 | `image.crop` | `image.crop` | 中心或指定坐标矩形裁剪，手机支持居中方图 |
| 旋转和翻转 | `image.rotate` | `image.rotate` | 批量旋转、左右镜像及上下翻转 |
| 图片拼接 | `image.join` | `image.join` | 顺序横拼或竖拼，透明区域填背景色。桌面最多 120 张，手机最多 8 张 |
| 批量添加水印 | `image.watermark` | `image.watermark` | 文字水印，位置、字号与透明度可调，中文效果依赖可用字体 |
| 纯色背景移除 | `image.remove-bg` | `image.remove-bg` | 按颜色抠除纯色背景，主体同色区域也可能变透明。两端使用相同的 RGBA 颜色容差处理，桌面只需要 Sharp |
| 智能抠图与换底色 | `image.cutout` | `image.cutout` | Windows 11 用户可按需取得 U²-NetP 权重，使用系统 WinML 推理。单图上限 2,400 万像素，适合主体分明的照片。手机在本机进行 U²-NetP 推理，PNG 透明或纯色，单张最多 1280 万像素、每批最多 3 张，需要较多内存 |
| 查看 EXIF | `image.exif` | `image.exif` | 默认隐藏 GPS，作者和设备等字段仍可能含个人信息 |
| 清除 EXIF | `image.clean` | `image.clean` | 重编码去掉元数据，不会移除画面中的文字或水印 |
| 图片颜色提取 | `image.palette` | `image.palette` | 主色板占比从缩略图估算，透明区域按白色计。手机另可按坐标读取像素 |
| 图片相似度比较 | `image.compare` | `image.compare` | 比较两张缩略图的像素匹配比例，差异标红。第二张按比例补边，无语义或人脸识别 |
| 重复图片查找 | `image.duplicates` | `image.duplicates` | 桌面比对方向校正后静态图的尺寸及完整 RGBA 像素，忽略元数据。手机逐段比较完整文件字节。两端都只列出结果 |
| SVG 转换 | `image.svg` | `image.svg` | 自包含静态 UTF-8 SVG 转 PNG、WebP 或 JPEG，拒绝脚本与外部资源。桌面最多 10 MiB，手机每份 512 KiB，限特定标签与属性 |
| GIF 制作 | `image.gif` | `image.gif` | 按列表顺序用图片合成。桌面最多 100 帧、合计 3,600 万像素，手机最多 24 张输入、合成 1,200 万像素 |
| 二维码生成 | `image.qrcode` | `image.qrcode` | 文本、网址或多行内容生成 PNG 或 SVG。手机最多 32 张 |
| 二维码识别 | `image.scan` | `image.scan` | 从用户已选图片中每张提取一个二维码。不会打开识别出的链接，未接入相机扫码 |

## 3. 视频

依据 [桌面媒体](media.md)、[手机音视频](mobile-av.md) 和 [手机测试](../tests/mobile-av.test.mjs)。桌面转换依赖 FFmpeg 与 FFprobe，通常只保留首条视频和音频轨。手机依赖 WebView 对实际编码的支持。手机的转换、压缩、时段与画面裁切、分辨率调整使用 [Mediabunny 与 WebCodecs](mobile-film.md)，读取 MP4、M4V、MOV、MKV、WebM，输出 MP4 或 WebM。单个输入限 60 秒、32 MiB，最多 3 个输入，只保留单条音轨。使用时获取所需组件，也可以手动导入指定文件。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| 格式转换 | `video.convert` | `video.convert` | 桌面导出 MP4、MOV、MKV、WebM。常规转码不保留其他轨道、章节或附件 |
| 压缩 | `video.compress` | `video.compress` | 桌面导出 H.264 MP4，可调压缩强度与最长边，输出未必更小 |
| 裁剪时间片段 | `video.trim` | `video.trim` | 桌面按开始时间及持续时间导出 MP4 |
| 裁切视频画面 | `video.crop` | `video.crop` | 桌面按宽高和位置裁切，输出宽高需为偶数 |
| 视频合并 | `video.merge` | `video.merge` | 桌面最多 16 段，按首段尺寸统一，比例不同补黑边，缺音轨补静音。手机可无损拼接 2 或 3 段同规格 MP4 或 WebM，合计 24 MiB、60 秒。 |
| 提取音频 | `video.audio` | `video.audio` | 桌面提取首条音轨，有六种输出格式。手机仅支持 WebView 可解码的短视频，导出 16 位 PCM WAV，每份最多 90 秒、16 MiB |
| 提取视频帧 | `video.frame` | `video.frame` | 指定时刻或间隔。桌面每视频最多 500 帧，单次最多 2,000 张。手机每视频最多 15 分钟，单次最多 24 张，定位可能偏到邻帧 |
| 视频转 GIF | `video.gif` | `video.gif` | 桌面最长 60 秒，合计最多 9,600 万像素。手机依赖 WebView 解码，选段最长 8 秒，单份最多 60 帧 |
| 倍速处理 | `video.speed` | `video.speed` | 桌面 0.25 至 4 倍，音轨保持音高。手机支持 0.5 至 2 倍五档，速度改变时音调随之变化。 |
| 修改分辨率 | `video.resize` | `video.resize` | 桌面等比缩放、裁切或补边 |
| 字幕合并 | `video.subtitle-add` | `video.subtitle-add` | 桌面把所选外部文本字幕转为 SRT 后封入 MKV。软字幕可开关，原有字幕和样式不保留。手机将 UTF-8 VTT 或 SRT 作为 WebVTT 封入 WebM，不重编码音视频。 |
| 字幕提取 | `video.subtitle-extract` | `video.subtitle-extract` | 桌面仅提取内封文字轨，导出 SRT、VTT 或 ASS。硬字幕和位图字幕不适用。手机支持 WebM、MKV、MP4、MOV、M4V 中的部分内封文字轨，可导出 SRT 和 VTT，单份最多 32 MiB |
| 视频参数分析 | `video.info` | `video.info` | 桌面 FFprobe 读取编解码器、帧率和轨道。手机读尺寸、时长、文件大小并估计总码率，限 1 小时 |
| 本地语音转字幕 | `video.transcribe` | `video.transcribe` | 桌面需 FFmpeg、FFprobe、whisper.cpp 与本地模型，输出 SRT 或 VTT。中文需多语言模型并人工校对。手机实验功能，量化 tiny，识别单段 1–30 秒、16 MiB 内音画等长的短片，需约 615 MiB 线性内存 |

## 4. 音频

依据 [桌面测试](../tests/media-av.test.ts) 和 [手机音视频验证](mobile-av.md)。手机 WAV 处理每份最多 90 秒、16 MiB，整批最多 180 秒、输入 32 MiB，输出共计最多 32 MiB。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| 格式转换 | `audio.convert` | `audio.convert` | 桌面导出 MP3、WAV、M4A、FLAC、Opus 或 Ogg。手机可调声道和采样率，仅导出 16 位 PCM WAV |
| 音频裁剪 | `audio.trim` | `audio.trim` | 按起点和时长截取音轨，手机输出 WAV |
| 音频合并 | `audio.merge` | `audio.merge` | 按列表顺序拼接。桌面最多 32 段，统一为 48 kHz 双声道。手机可选采样率与单声道 |
| 音量调整 | `audio.volume` | `audio.volume` | 按分贝调整增益，可限制峰值。手机输出 WAV |
| 音频降噪 | `audio.denoise` | `audio.denoise` | 桌面频谱滤波，适合持续平稳的背景噪声。手机用 RNNoise 减轻人声录音的环境噪声，导出 48 kHz 单声道 WAV。 |
| 语音识别 | `audio.transcribe` | `audio.transcribe` | 桌面本地 Whisper 模型转写为 TXT、SRT 或 VTT。已用中英文样本验证，不保证逐字准确。手机实验功能，量化 tiny，单人讲话 1–30 秒、16 MiB 内，需约 615 MiB 线性内存 |
| 音频信息查看 | `audio.info` | `audio.info` | 桌面 FFprobe 读取音轨参数。手机按体积和时长估算码率，采样率、位深与声道仅取可读 WAV 头 |

## 5. 文档

依据 [桌面文本](desk.md)、[文档转换测试](../tests/pdf-documents.test.ts)、[手机文本](mobile-desk.md) 和 [手机文档测试](../tests/mobile-documents.test.mjs)。手机格式转换和正文提取每批最多 6 份、总共 8 MiB，单份普通 DOCX 最多 3 MiB，其余最多 1 MiB。结果保留正文和基本结构，忽略图片、页眉页脚、批注和复杂样式。宏、加密文档和嵌入对象会被拒绝。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| Markdown 编辑与预览 | `document.markdown` | `document.markdown` | 可编辑原文并预览标题、代码块和表格。手机超过 10 万字符时暂停预览 |
| Markdown 转 Word | `document.convert` | `document.convert` | 按结构生成 DOCX，支持标题、正文、列表与简单表格。桌面另支持可用的内嵌图片。手机输入最多 10 万字符 |
| Markdown 转 HTML | `document.convert` | `document.convert` | 导出静态 HTML，清除可执行和远程内容。手机链接只保留显示文字 |
| Markdown 转 PDF | `document.convert` | `document.convert` | 桌面重新排版生成带页码的 PDF。手机用系统字体排版，输出图像 PDF，适合阅读和打印，无法选取文字。复杂样式可能改变 |
| Word、HTML 等文档格式转换 | `document.convert`、`document.pandoc` | `document.convert` | 手机可在 DOCX、HTML、Markdown 和 TXT 间转换，也可由这些格式导出 PDF。旧 DOC 需先转 DOCX。桌面另处理 PDF 文字层，可选 Pandoc 沙箱支持 ODT、RTF、EPUB 等 |
| 文档文字提取 | `document.extract` | `document.extract` | 从 DOCX、HTML、Markdown 或 TXT 导出 UTF-8 正文。手机表格用制表符分列。桌面兼读 PDF，手机 PDF 另用文字层提取工具 |
| 文本差异比较 | `document.diff` | `document.diff` | 比较两段文字，逐行或逐字符显示增删。手机两段合计最多 2 MiB |
| 文本编码转换 | `document.encoding` | `document.encoding` | 两端都能读 GB18030、Big5 等。桌面有八种输出编码选项，手机仅输出 UTF-8、带 BOM 的 UTF-8 或 UTF-16 LE / BE |
| 批量查找和替换 | `document.replace` | `document.replace` | 按字面匹配，留空替换为删除。桌面保留原编码和 BOM。手机旧编码需选 Unicode 输出，最多 50 份，输入和输出各限 2 MiB |
| 字数统计 | `document.count` | `document.count` | 统计汉字、单词、行和 Unicode 码点。末尾换行另算一行 |

## 6. 文件

依据 [桌面文件与系统](files.md)、[手机文件](mobile-files.md) 和 [手机测试](../tests/mobile-files.test.mjs)。桌面目录扫描跳过链接及不可访问的子项，有深度和条目上限。手机按名称和大小筛选时，也能选择一个授权目录。全文搜索只读取明确选择的文件。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| 批量重命名 | `file.rename` | `file.rename` | 桌面支持模板、文字替换和预览。手机按前缀与序号命名，结果在另存时生效。均不修改原件 |
| 重复文件查找 | `file.duplicates` | `file.duplicates` | 大小与 SHA-256 相同的文件列为一组，不自动删除。桌面可扫目录，硬链接可能重复计数。手机单份上限 32 MiB，整批 128 MiB |
| 相似文件查找 | `file.similar` | `file.similar` | 桌面按文件名模糊匹配，或按短文本词语编辑差异排序。单篇最多 64 KiB，最多 300 个文本候选，不表示语义近似。手机针对用户选择的文件，按名字或最多 64 KiB 的短文本比较。 |
| 大文件分析 | `file.large` | `file.large` | 桌面按目录扫描并按逻辑大小排列。手机只读已选文件或[授权目录](android-folders.md)的元数据，可按扩展名汇总。目录中大小未知的项目单列 |
| 文件夹空间分析 | `file.space` | `file.space` | 桌面汇总一级目录和根目录散放文件，按逻辑字节统计，可能与实际占用磁盘块不同。手机以用户授权的本机目录或 ZIP 统计已知的逻辑大小，无法获取大小的文件单列 |
| 快速文件搜索 | `file.search` | `file.search` | 桌面按文件名中的字面文字检索，含隐藏项，支持 fd 加速或内置扫描，无常驻索引。手机按文件名、扩展名、大小筛选已选文件或[授权目录](android-folders.md)。目录模式先筛选排序，最多展示 256 行。 |
| 全文搜索 | `file.grep` | `file.grep` | 两端查找字面关键词并列出行号、上下文。桌面可用 ripgrep 或内置扫描。手机单份上限 2 MiB，整批 12 MiB，最多显示 300 行 |
| 文件分类 | `file.classify` | `file.classify` | 桌面按类型、扩展名或修改月份整理副本。类型依据扩展名识别。手机把选中的文件分类到一个 ZIP，按目录处理重名。 |
| 文件夹目录树 | `file.tree` | `file.tree` | 桌面生成可复制文本树，可仅列目录或附带大小，默认 4 层，最多 1 万项。手机可选本地子目录或 ZIP，最多 8 层、1000 个条目，ZIP 额外限制 64 个文件 |
| 文件合并 | `file.merge` | `file.merge` | 原始字节拼接。双端检查新格式分片的编号、总数和大小关系，旧式 .001 文件无法判断是否缺少末片。手机合并上限 32 MiB。建议回验摘要 |
| 文件分割 | `file.split` | `file.split` | 双端统一使用 part 序号与总数。桌面上限 2,000 片，手机最多 256 MiB 输入、64 片。请保留原文件名 |
| 文件压缩 | `file.zip` | `file.zip` | 仅 ZIP。桌面支持目录、隐藏文件与空目录，最多 2 万项。手机打包已选文件，最多 64 份、合计 28 MiB |
| 文件解压 | `file.unzip` | `file.unzip` | 仅 ZIP 存储或 Deflate，拒绝加密、链接和路径冲突。桌面保留子目录。手机逐份另存扁平副本，最多 8 包、128 项、64 个文件，整批展开上限 32 MiB |
| 文件完整性校验 | `file.hash` | `file.hash` | 两端可计算与核对 SHA-256。桌面另支持 SHA-512 和旧清单用的 MD5。文件摘要匹配不代表已确认发布者身份 |

## 7. 开发者

依据 [桌面格式测试](../tests/desk-formats.test.ts)、[桌面基础工具测试](../tests/desk-tools.test.ts) 和 [手机开发与文本测试](../tests/mobile-desk.test.mjs)。文本差异功能与文档分类共用同一个 ID。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| JSON 格式化 | `dev.json` | `dev.json` | 缩进、紧凑输出、校验和按键名排序。测试覆盖长整数和小数字面量 |
| JSON、YAML、XML、CSV 转换 | `dev.convert` | `dev.convert` | 另含 JSON Lines。五种格式的 25 种组合已有回读用例。CSV 首行为列名，XML 属性用 @_，不承诺任意文档结构无损互转 |
| 正则表达式测试 | `dev.regex` | `dev.regex` | JavaScript 语法，位置按 UTF-16 代码单元计，最多显示 2,000 项。手机独立 Worker 限时 2 秒 |
| 时间戳转换 | `dev.timestamp` | `dev.timestamp` | Unix 秒、毫秒与日期时间互转。自动模式下 12 位及以上整数按毫秒，无时区日期按本地时间 |
| Base64 编解码 | `dev.base64` | `dev.base64` | UTF-8 文本和 URL 安全字母表。不能用作任意二进制文件解码器 |
| URL 编解码 | `dev.url` | `dev.url` | 区分单个参数和保留网址结构的整条 URL |
| Unicode 转换 | `dev.unicode` | `dev.unicode` | 字符与转义序列互转，区分 UTF-16 单元和 Unicode 码点 |
| 颜色转换 | `dev.color` | `dev.color` | HEX、RGB、HSL 和 CSS 颜色名称，支持透明度 |
| 文本差异比较 | `document.diff` | `document.diff` | 从文档分类打开同一个逐行或逐字符比较工具 |
| SQL 格式化 | `dev.sql` | `dev.sql` | 十种方言与关键字大小写，仅排版，不连接数据库 |
| UUID 生成 | `dev.uuid` | `dev.uuid` | 批量随机 UUID v4 |
| 进制转换 | `dev.radix` | `dev.radix` | 2 至 36 进制有符号整数转换，不支持小数 |
| Markdown 表格生成 | `dev.table` | `dev.table` | 将 CSV、制表符等分隔文本转成表格，处理换行、竖线及标记字符 |
| 补充功能 · 文本行整理 | `dev.lines` | `dev.lines` | 按行去重、去空白、自然排序和转换换行符 |

## 8. 系统

依据 [桌面系统测试](../tests/files-system.test.ts)、[监控与剪贴板测试](../tests/extras.test.ts) 和 [手机剪贴板测试](../tests/mobile-files.test.mjs)。Windows 权限或系统配置可能限制可获取的信息。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| CPU、GPU 和内存信息 | `system.info` | `system.info` | 桌面读取 Windows CIM 与 Node 系统概况。CIM 不可用时降级为基础信息，可能缺少显卡或驱动字段。手机显示 Android 版本、可用逻辑处理器数和内存，不收集 GPU 和设备标识。 |
| 磁盘状态查看 | `system.disks` | `system.disks` | 桌面仅列本地可读的固定卷和可移动卷容量、剩余空间和使用率。缺少 SMART 健康度、温度与网络卷。手机查询应用所在数据卷的总容量和可用空间。 |
| 系统配置导出 | `system.export` | `system.export` | 导出硬件、驱动、本地卷概况 JSON，排除用户名、主机名、IP、序列号和环境变量。手机仅导出本次系统概况与应用卷快照。 |
| 已安装软件清单 | `system.software` | — | 读取 Windows 卸载登记。便携程序和部分商店应用可能未登记 |
| 自启动项目查看 | `system.startup` | — | 只读 Run、RunOnce 和启动目录的名称及来源。登记未必实际启用，不含服务或计划任务 |
| 环境变量与敏感值隐藏 | `system.env` | — | 仅列当前进程可见变量。值需通过名称与格式检查，其余值含用户路径均隐藏 |
| 系统资源监控 | `system.monitor` | `system.monitor` | Windows 实时查看 CPU、物理内存使用率，未接入 GPU 利用率或磁盘吞吐。Android 安装版仅在前台采样，每 5 秒显示整机内存、应用所在卷可用空间和宿主进程 CPU 的变化。CPU 以一个逻辑核为基准，多线程可超过 100%。可暂停并导出最近 120 条。 |
| 窗口管理 | `system.windows` | — | 仅列可见应用窗口，不记录标题。变更需指定目标并确认。测试脚本创建透明专用窗口，已实测左半屏、右半屏、居中、最大化、恢复及最小化。混合 DPI 待验收 |
| 剪贴板工具 | `system.clipboard` | `system.clipboard` | 只处理显式粘贴的文字，可整理断行、空白和大小写。无持续监听或剪贴板历史。手机粘贴需确认，原生桥限 131,072 个 UTF-16 单元 |

## 9. 科研与数据

依据 [桌面科研与数据](science.md)、[手机科研与数据](mobile-science.md)、[手机表格读写测试](../tests/mobile-science.test.mjs) 和 [文献测试](../tests/science-references.test.ts)。桌面每个表格文件最多 8 MiB、2 万行、256 列、20 万个单元格。手机每份最多 2 MiB、5,000 行、80 列。手机 CSV、TSV 和 JSON 限 8 万格，普通 XLSX 限 2.4 万格，按包含表头和稀疏位置的矩形计算。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| LaTeX 公式预览 | `science.latex` | `science.latex` | KaTeX 单公式排版，最多 4,096 个字符。禁用外部资源和 HTML 命令，不能编译完整论文 |
| 单位换算 | `science.unit` | `science.unit` | 12 类预设单位，单批最多 1,000 个值。区分 MB 与 MiB |
| 科学计算器 | `science.calculator` | `science.calculator` | 双精度实数表达式、角度与弧度、对数和阶乘，单次最多 64 行 |
| 函数绘图 | `science.plot` | `science.plot` | 同一坐标系最多四条曲线，区间内等距采样。不连续函数应按定义域分段 |
| CSV 数据预览 | `science.preview` | `science.preview` | 分页查看 CSV、TSV 或 JSON 表格，支持选择分隔符及常用文本编码 |
| Excel 数据预览 | `science.preview` | `science.preview` | 两端可选择单张 XLSX 表，读取公式缓存且不重算。手机默认首张可见表，缺少缓存时尽量显示公式文本。仅普通 XLSX，拒绝旧 XLS、加密和宏文件 |
| 数据格式转换 | `science.convert` | `science.convert` | CSV、TSV、JSON、XLSX 数据互转。每次仅读取选定表，导出单表副本，不保留原工作簿的样式、公式和其他工作表 |
| 数据清洗 | `science.clean` | `science.clean` | 去首尾空格、清空白行、按列去重并填补空值，输出副本。疑似公式的 CSV 或 TSV 文本会加单引号 |
| 基础统计分析 | `science.stats` | `science.stats` | 逐列描述统计，区分样本和总体，缺失和非数值项另计，分位数线性插值 |
| 图表生成 | `science.chart` | `science.chart` | 柱状图、折线图和散点图，最多四组数据。图表结果生成与 UI 渲染分层测试 |
| BibTeX 整理 | `science.bibtex` | `science.bibtex` | 桌面本地检索、排序和按 DOI 或引用键去重，最多 1,000 条、合计 2 MiB。导出会重排格式。手机也可离线检索、去重和导出。 |
| 合并文献库 | `science.bibliography` | `science.bibliography` | 桌面合并多个 BIB，导出 BibTeX、CSL JSON 或引用键，去重保留首条，不保留宏和注释。手机支持相同的三种导出格式。 |
| DOI 文献信息查询 | `science.doi` | `science.doi` | 默认只做本机格式检查。Windows 和 Android 经逐次确认可向 Crossref 发送单个 DOI。缺少原生桥的测试页面只做格式检查并生成链接。未收录或离线时无法获得在线元数据 |

## 10. 其他补充工具

依据 [扩展工具回归](../tests/extras.test.ts)。另有跨文献库合并、PDF 视觉对比和文本行整理等扩展，已在各自分类列出。

| 功能 | Windows | Android | 关键边界 |
| --- | --- | --- | --- |
| 随机抽取、打乱和均衡分组 | `other.draw` | `other.draw` | 按行读入名单，可忽略重复行。最多 10 万项，抽取数不能超过有效人数 |
| 日期计算 | `other.dates` | `other.dates` | 计算日期加减、间隔和周一至周五天数。按左闭右开区间计数，不处理法定假日和调休 |

## 待验收与后续重点

1. **Android 真机**。优先复验文档选择及保存、首次下载与离线复开、剪贴板确认、低内存场景和中文路径。浏览器的文件选择模拟不覆盖系统文档提供器。
2. **手机文档与数据**。用设备网络复核 DOI 查询的原生确认、取消和弱网提示。对带复杂版式、特殊字体和公式的文档，需继续验证转换后的可读性与准确性。
3. **媒体与目录**。继续评估手机长视频、内封文字轨编码、语音识别内存占用及不同厂商文档提供器的目录行为。桌面纯色抠除、文本字幕、短文本相似度和磁盘容量各有适用范围，按对应行判断。
4. **桌面窗口**。已用自建测试窗口核对左右分屏、居中、最大化、最小化与恢复，混合 DPI、多屏和应用最小尺寸限制仍需实机验证。

## 如何复核

在项目根目录安装锁定的开发依赖后运行。脚本只读源码与清单，不执行工具任务、不打包，也不联网。

```powershell
node scripts/check-coverage.mjs
node scripts/check-coverage.mjs --built
node scripts/check-coverage.mjs --built --summary
```

第一条命令按两端构建脚本的入口规则读取所有插件，检测缺失或重复 ID、缺少运行函数、错误分类、文档遗漏和过期统计，并核对 PDF 阅读、Office 转换和 XLSX 表格的格式声明。第二条另核对 `dist/main/tools.json` 与 `.cache/mobile-tools.json` 中的 ID、名称、分类、输入方式、批量上限及文件格式。第三条根据注册表和逐项明细打印最新统计区块，供维护时替换本页顶部的汇总。校验器不判断功能语义、处理质量或 APK 安装结果。新增工具需同步更新本表、模块测试与实际限制。
