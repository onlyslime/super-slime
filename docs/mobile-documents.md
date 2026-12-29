# 手机端文档转换与正文提取

打开「工具 → PDF 与文档」，可批量选择普通 Word 文档、网页、Markdown 和文本。所有处理在本机完成。核对结果后选择位置保存副本。

| 工具 | 输入 | 结果 |
| --- | --- | --- |
| 文档格式转换 `document.convert` | `.docx`、`.html`、`.htm`、`.md`、`.markdown`、`.txt` | 选择 Word、HTML、Markdown、纯文本或图像型 PDF，每份生成一个 `_转换` 文件 |
| 文档提取正文 `document.extract` | 同上 | 每份生成 UTF-8 `_正文.txt`。单份正文不超过 40,000 个 UTF-16 码元时同时提供可复制文本 |

同名文件会自动编号。输入格式与目标格式相同时也会读取正文、清理内容并重新排版。纯文本中的尖括号保留为文字。网页或 Markdown 中的正文上限会受结构复杂度影响。

## 能保留什么

- 适用于会议记录、课程笔记、文章和简单表格。支持段落、六级标题、常见粗体和斜体、简单引用、代码块、单层列表和基础表格。输出 Word 使用 A4 页面与内置段落样式。HTML 为本地静态网页，带打印友好的基础排版。
- 数字列表从 1 开始，层级、起始值与自定义编号可能改变。复杂列表会被简化。表格按行和实际单元格读取，合并关系、列宽和单元格内的样式可能丢失。Markdown 表格按第一行为表头，纯文本以制表符分列。嵌套表格会提示先简化。
- 网页和 Markdown 仅保留链接文字及普通图片的替代文字。清除外部引用、页面样式、表单和可执行内容。清理不计算 CSS 的实际可见性，原网页中仅通过样式隐藏的文字仍可能保留。请在分享前检查正文。
- Word 只读取常见过渡格式 DOCX 主正文。保留直接文本、常见段落样式、插入内容和域的已显示结果。跳过已删除内容、明确标记隐藏的文字和域指令。忽略页眉页脚、批注、脚注、修订记录、图片、公式对象、文本框、打印设置及文档属性。无法还原精确版式和所有字体。扫描件请先进行 OCR，旧版 `.doc` 请另存为普通 `.docx`。
- 文本编码仅作用于网页、Markdown 和文本输入。自动模式优先识别 BOM，无标记时按 UTF-8、GB18030 依次尝试。遇到乱码可手动指定 UTF-8、GB18030 / GBK、UTF-16 LE / BE 或 Big5。输出文本统一使用 UTF-8。

## 导出图像型 PDF

在「文档格式转换」里选中源文件，目标格式选择「PDF（图像型，文字不可选择）」。默认使用 A4 纵向纸张，也可改用 Letter 或横向。应用按正文结构重新分页，输出名称形如 `中文 计划_转换.pdf`。单击保存后再选择设备中的目标位置。

**输出为图像型 PDF，文字无法直接选择、搜索或朗读。** 希望复制、搜索或继续编辑时，可同时保留原件或另导一份 Word、HTML 或纯文本。始终核对中文字体、罕见字、公式、表格等内容，排版结果会受到设备已安装字体的影响。二维码、插图、扫描件和源网页样式不属于此转换范围。

- 中文和英文优先按词换行，超长词按字素簇拆行。组合音标和表情尽量作为整体。制表符展开成四个空格。保留常见标题、项目编号、引用、代码缩进、加粗、斜体、下划线和删除线。复杂双向文字、分栏和竖排请用原编辑器核对。
- 识别 TXT 中的换页符、普通 Word 主段落的显式分页符和段前分页。合并连续的空白页，忽略开头与结尾的纯空白分页。不会还原原始 Word 的节、自动分页位置或空白打印页。正文中的多余空行可把后续文字推到下一页。
- 简单表格按内容分配列宽，能完整放入下一页的行整体移到下一页。单行特别长时，按单元格文字行分段续排。首行被识别为表头时在每个后续表页重复。列数超出可用宽度时，可改用横向纸张或先拆分表格。
- 选好文件并将输出设为 PDF 后，程序会获取并校验「PDF 编辑」组件（`pdf-lib`），与 PDF 工具共用缓存。其余四种格式互转及「文档提取正文」无需该组件。PDF 导出不加载 PDF.js、字体包或字体处理库，也不发送用户文件。

## 处理边界

界面中的 MB 按 1,048,576 字节计算。字符上限按 UTF-16 码元计算。

| 范围 | 限额 |
| --- | --- |
| 每批 | 1 至 6 份文件，输入合计最多 8 MB，PDF 输出合计最多 32 MB，其他目标输出合计最多 12 MB |
| 单份输入 | DOCX 最多 3 MB，其余最多 1 MB，文本源最多 30 万字符 |
| Markdown | 最多 10 万字符，每行最多 8,192 字符 |
| HTML | 输入或由 Markdown 生成的网页最多 100 万字符、30,000 个左尖括号，元素嵌套最多 48 层 |
| DOCX 包 | 最多 128 个条目，合计展开最多 10 MB。主 XML 最多 3 MB，样式和编号 XML 各 1 MB，类型和根关系 XML 各 256 KB。每个解析的 XML 最多 140,000 个左尖括号 |
| 正文 | 最多 30 万字符、5,000 个段落或表格块、24,000 个格式片段，块内换行和制表符合计最多 24,000 个 |
| 表格 | 单表最多 500 行、32 列，每份文档合计最多 4,096 个单元格 |
| 单份 PDF | 正文最多 6 万字符，排版后最多 48 页，文件最多 16 MB。表格纵向最多 13 列，A4 横向最多 19 列，Letter 横向最多 18 列。跨页表头须能与至少一行正文同时放入单页 |
| 其他单份输出 | 最多 4 MB，其中 DOCX 最多 3 MB。输出转为下次输入时仍须满足输入限额 |

按文件顺序处理。校验压缩包、阶段切换、分段生成 Word、PDF 排版和逐页编码时检查取消信号。同步解析单个受限片段期间，取消会在下一检查点生效。限额分别检查，密集排版的文档可能先达到体积上限。超过上限将提示拆分，任何一份失败或取消均不返回未完成批次。工具不会直接写入设备存储。

## 实现与来源

`mobile/plugins/document.ts` 复用文件模块的批量校验、文件名去重和进度封装。`mobile/plugins/office/` 中各适配器只交换文字与受限段落结构。2026-12-27 复核 GitHub 和已锁定 npm 发行物，星数为调研时近似值。

| 项目 | 版本与许可证 | 选用情况 |
| --- | --- | --- |
| [Marked](https://github.com/markedjs/marked) · 37.4k | 18.4.4 · MIT | 复用应用已有的 GFM 解析器。输出先经过网页清理 |
| [DOMPurify](https://github.com/cure53/DOMPurify) · 17.6k | 3.5.2 · MPL-2.0 或 Apache-2.0 | 复用已有依赖。只允许正文标签，禁用全部源属性 |
| [Turndown](https://github.com/mixmark-io/turndown) · 11.6k | 7.2.5 · MIT | 按需载入原生浏览器入口，从重新生成的正文导出 Markdown，补充简单表格与代码围栏 |
| [fflate](https://github.com/101arrowz/fflate) · 3.2k | 0.8.4 · MIT | 复用 ZIP 校验、CRC-32 及 DOCX 打包，无需安装 Office |
| [pdf-lib](https://github.com/Hopding/pdf-lib) · 8.7k | 1.17.1 · MIT | 复用移动 PDF 工具使用的浏览器 UMD 文件，525,099 字节。仅负责嵌入页图和生成 PDF |
| [PDF.js](https://github.com/mozilla/pdf.js) | 6.5.438 · Apache-2.0 | 在 Node 测试中独立解码 PDF 并检查每一页，不参与文档导出 |
| [docx](https://github.com/dolanmiu/docx) · 6k | 9.21.0 · MIT | 仅在 Node 测试中独立生成 Word 样本。浏览器 UMD 单文件约 1,151 KB，gzip 约 255 KB |
| [Mammoth](https://github.com/mwilliamson/mammoth.js) · 6.4k | 1.13.1 · BSD-2-Clause | 仅在 Node 测试中独立回读。浏览器单文件约 405 KB，gzip 约 101 KB。其网页输出仍需额外清理 |
| [htmlparser2](https://github.com/fb55/htmlparser2) · 4.8k | 12.0.0 · MIT | 独立打包 Parser 约 52 KB，gzip 约 22 KB。当前方案沿用浏览器原生模板及现有清理依赖 |

运行时直接引用已有开源包，分发时保留实际入包组件的版权与许可文本。Turndown 浏览器入口独立压缩约 10,946 字节，gzip 约 4,132 字节。未复制第三方项目代码，未新增第三方依赖。

读取网页时，先放进未连接页面的 [HTML 模板](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/template)，在惰性内容树内移除资源和属性，再交给 DOMPurify。原始输入不进入活动页面。导出的 HTML 只使用程序内定义的标签、静态 CSS 和转义文字，并设置内容安全策略禁止外部资源。

Word 文档使用浏览器原始 Deflate 解压及 XML 解析。参考 Microsoft 的 [WordprocessingML 文档结构](https://learn.microsoft.com/en-us/office/open-xml/word/structure-of-a-wordprocessingml-document)、[段落](https://learn.microsoft.com/en-us/office/open-xml/word/working-with-paragraphs)和[表格](https://learn.microsoft.com/en-us/office/open-xml/word/working-with-tables)。校验 ZIP 目录、路径、头部、实际长度与每项 CRC，只解析固定位置的 UTF-8 XML。拒绝加密、宏、活动对象、外部正文、DTD、实体声明和额外处理指令。不会访问文档关系中的地址。缺少原始 Deflate 支持的老旧 WebView 可能无法打开压缩 DOCX。

PDF 方案对比了 [jsPDF](https://github.com/parallax/jsPDF#use-of-unicode-characters--utf-8)、[PDFKit](https://github.com/foliojs/pdfkit)、[pdfmake](https://github.com/bpampuch/pdfmake) 和 [React PDF](https://github.com/diegomura/react-pdf)。文字型中文 PDF 需要包含相应字形的字体及嵌入流程。[html2pdf.js](https://github.com/eKoopmans/html2pdf.js#known-issues) 依赖 [html2canvas](https://github.com/niklasvh/html2canvas) 并记录了超长画布的限制。当前实现复用原有解析器，直接使用受限的段落、样式和单元格，不把源网页送入活动页面。

[分页器](../mobile/plugins/office/pdf-layout.ts) 使用 [Intl.Segmenter](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter) 和 [Canvas 测量接口](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/measureText) 按设备字体测量并先完成整份排版。[PDF 写入器](../mobile/plugins/office/write-pdf.ts) 使用一张约 144 dpi 的画布逐页绘制，A4 单页为 1,191 × 1,684 像素，原始像素约 7.65 MiB。使用 [pdf-lib 的 JPEG 嵌入接口](https://pdf-lib.js.org/docs/api/classes/pdfdocument#embedjpg) 保存页图，序列化前释放画布。缺少文字分段功能时提示更新 Android System WebView。

## 验证

在项目根目录运行 `node --test tests/mobile-documents.test.mjs`。可通过 `SUPER_SLIME_TEST_EDGE` 指定 Edge 可执行文件。

2026-12-27 在 Windows 的 Edge 159.0.4402.78、390 × 844 移动触摸视口离线执行，22 组通过。覆盖四种格式的 16 种互转、4 种 PDF 导出、真实 Word 读写、中文及空格、同名批量、六种文本编码选项、异常文件、压缩包与正文上限、取消和取消后重试。逐次核对原件内容未变。测试页面未设置资源拦截 CSP，通过路由观察到外部资源请求、自动下载和源文档脚本执行均为零。独立严格 TypeScript 检查通过。

PDF 测试记录实际绘制的文字，再用 Node 中的 PDF.js 独立逐页渲染，核对页面尺寸、留白、有效像素、无文字层和无活动链接。检查跨页表格、超高单行、超宽表格、温度单位、中文标点、组合音标、长英文单词、表情、显式分页和多余空行。还验证了取消、编码失败、体积超限、缺少文字分段支持及画布释放。采用应用同款 UMD 接口时，四类旧目标与提取工具均未调用 PDF 组件，PDF 导出执行后只加载一次。48 页边界样本为 788,928 字节，逐页回读正常。第 49 页在排版阶段即被拒绝。

额外在离线 Edge 检查了两轮中文混排页面，调整标点换行和表格列宽。单页 JPEG 首次按 0.90 质量编码，超过剩余每页预算时再以 0.82、0.76 或 0.72 中的一档重试一次，选用体积较小的结果，纸面分辨率不变。额外压力样本中，6 万字符中文长文输出 30 页、16,532,687 字节，6 万字符连续英文输出 20 页、14,821,495 字节，实际绘制文字与样本逐字一致。结果受具体文字及系统字体影响。

使用 esbuild 的 Chrome 120 目标、压缩 ESM 和按需分块，单独入口首轮加载 9,864 字节，含测试中按需引入的 pdf-lib 共 14 个脚本，合计 600,208 字节，逐块 gzip 共 246,281 字节。以应用同款方式复用外部 UMD 组件时，独立文档入口 IIFE 为 170,926 字节，gzip 为 65,443 字节。两项均包含与其他工具共享的代码，实际整包增量取决于公共分块。未将 docx、Mammoth、ExcelJS 或 JSZip 引入浏览器文档入口。此轮未在 Android 真机或桌面 Microsoft Word 中人工比对排版。
