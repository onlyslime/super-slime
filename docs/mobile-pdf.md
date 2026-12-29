# super-slime 手机端 PDF 工具

「工具 → PDF 与文档」包含 17 项 PDF 工具。下表列出 11 项编辑和属性工具、5 项阅读工具，另见 [PDF 与图片 OCR](mobile-ocr.md)。选好文件后，应用只获取当前操作缺少的组件，校验并缓存后可断网复用。文件在本机处理，结果需另存，不会上传或改写原件。

## 用法

| 工具与 ID | 操作 |
|---|---|
| PDF 合并 `pdf.merge` | 选择至少两份文档，按输入顺序拼接 |
| PDF 拆分 `pdf.split` | 按固定页数分份或填入 `1-3;4,6;7-末页` 这类自定义分组，每组产生一个文件 |
| PDF 提取与重排 `pdf.extract` | 用 `3,1,2,2` 指定页序和重复页，用 `末页-1` 倒序 |
| PDF 删除页面 `pdf.delete` | 填写不要的页码，至少保留一页 |
| PDF 旋转 `pdf.rotate` | 选部分或全部页面，按当前方向再转 90°、180° 或 270° |
| PDF 转图片 `pdf.toImages` | 可选 PNG、JPEG 或 WebP。默认 120 DPI，支持 36 至 240 DPI。每个选定页面生成一张图片，输出跟随页面方向。JPEG 和 WebP 可调质量 |
| PDF 提取图片 `pdf.images` | 按原像素导出文档中的位图，保存为 PNG。可设置最短边筛选条件。同一页面重复引用的同一图像对象只导出一次 |
| PDF 提取文字 `pdf.text` | 选择页码范围，每个来源生成一份 UTF-8 文本。勾选「保留分页符」会在页面间加入换页符，单份文本不超过 4 万字符时还会显示预览 |
| PDF 文字对比 `pdf.compare` | 依次选原版和新版，查看两份文字层的逐行增删。默认忽略行首和行尾空白。页码规则同时应用于两份文档 |
| PDF 视觉对比 `pdf.visual` | 依次选择原版和新版，按页码从左上角对齐。可导出差异图，或依次并排原版、新版与差异。每个选定页一张 PNG，并显示逐页结果表 |
| 图片转 PDF `pdf.fromImages` | 每张 JPEG、PNG 或 WebP 排成一页。支持横竖自适应的 A4、Letter 或原图比例。可选 1280、1920 或 2560 像素最长边，透明图使用白底 |
| PDF 压缩 `pdf.compress` | 将合适的未过滤流压缩为 Flate，重写对象流。保留可搜索文字，不重采样照片。默认输出较小版本，无法缩小时返回原样副本 |
| PDF 添加页码 `pdf.number` | 从六个位置中选择。`{n}` 按选中顺序递增，`{page}` 代表原页码，`{total}` 代表原总页数 |
| PDF 添加水印 `pdf.watermark` | 输入单行文字，选居中、每页 6 处或 15 处平铺，调节角度、字号、透明度和颜色 |
| PDF 属性查看 `pdf.info` | 在表格中查看多份文档的标题、作者、页数、文件大小、日期及是否含有 XMP |
| PDF 元数据编辑 `pdf.metadata` | 修改标题、作者、主题或关键词。留空保留原值，可选择移除旧 XMP，或清空文档 Info 和 XMP |

页码从 1 起，支持中文或英文逗号、区间、倒序、`奇数页`、`偶数页`、`末页` 与 `last`。可选的页码留空表示全部。重排按输入顺序保留重复页面。旋转、水印及编号对同一页只应用一次。相同文件名会在输出中自动加序号以区分。

## 手机端边界

- 单份 PDF 最多 24 MiB、400 页。每次可选至多 32 份 PDF，总输入最多 40 MiB，合并结果至多 400 页。单件输出最大 32 MiB，每批至多 80 份输出、合计 48 MiB。建议把较大的工作拆成几批。
- PDF 转图片每页最多 800 万像素，单边不超过 8,192 像素。导出失败时可调低 DPI。内嵌的原始单图超过 1,600 万像素时，需改用桌面版。部分 JPEG 2000、JBIG2、特殊颜色配置或依赖外部字库的文件可能无法转换或与桌面显示不同。建议保存前核对关键图文。
- 提取图片处理每批最多 80 页、80 张图，导出总计不超过 2,400 万像素和 32 MiB。单图最多 600 万像素，单边最多 8,192 像素，半透明图片最多 300 万像素，单页解码最多 1,200 万像素。导出的 PNG 保留解码像素，源 JPEG 编码、EXIF、裁切、旋转和其他页面绘制效果不会随之导出。矢量图、独立遮罩、图案填充等可能没有可单独保存的位图。需要看到完整页面时请用「PDF 转图片」。
- 视觉对比每批最多 32 页，两份 PDF 合计不超过 24 MiB，PNG 结果合计不超过 32 MiB。默认 72 DPI，可选 36 至 144 DPI。每对页面对齐后最多 240 万像素，并排模式为 120 万像素，全批合计不超过 3,200 万像素。成图单边最多 8,192 像素。源 PDF 中单一位图最多 1,000 万像素，单页累计解码上限 1,600 万像素。页面尺寸不同或缺页会单独标记，缺少的部分以白色补齐。红色表示原版较深，青色表示新版较深。阈值越低越敏感。两份 PDF 的字体替代、微小坐标变化也可能被标记。可选择页码范围，必要时先将两份文档重排为相同顺序。
- 文字提取和文字对比每批最多 400 个选定页，正文总量不超过 2 MiB、200 万个 UTF-16 代码单元或 25 万个文字片段。对比每份上限 40 万个 UTF-16 代码单元，差异过多时需要分段执行。多栏、表格和复杂排版的读取顺序取决于 PDF 内部文字顺序。扫描件没有文字层时可用[手机端 OCR](mobile-ocr.md)，单份最多 12 MiB，每批识别最多 8 页。图形或排版变化可使用手机端视觉对比。
- 单张图片最大 12 MiB、2,400 万像素，单边上限 16,384 像素。每次至多 24 张。原图不放大，导出时统一重新编码 JPEG，最长边默认 1920 像素。需要保留透明背景或多帧文件时请在桌面处理。
- 仅接受可正常打开的未加密文档。另存可能使数字签名失效，页面复制可能丢失书签、表单、附件或交互信息。移除文档属性不能清除正文、批注和图片中的个人信息。水印不提供防复制功能。
- 纯 ASCII 页码和水印使用标准 PDF 字体。中文等文字由设备字体绘成透明位图，只覆盖新增的文字部分。原文档文字层保留，新增的图片字不能作为文本检索。字体覆盖取决于设备，请核对罕见字和特殊符号。
- 五个阅读工具建议使用较新的 Chromium 或 Android System WebView 125 及以上版本。浏览器缺少所需 Worker 或模块能力时会提示升级。阅读组件不可用时仍可单独运行编辑工具。
- 进度可按文件和页面更新。逐项操作之间及保存前后检查取消状态。浏览器自身的解码和 PDF 序列化需要完成当前调用才能停止，取消后不返回部分结果。

## 实现与开源调研

入口为 [mobile/plugins/pdf.ts](../mobile/plugins/pdf.ts)。[任务调度](../mobile/plugins/pdf/actions.ts)调用[公共校验与输出](../mobile/plugins/pdf/common.ts)、[图册](../mobile/plugins/pdf/images.ts)和[页码与水印](../mobile/plugins/pdf/marks.ts)。[文字提取、对比和渲染](../mobile/plugins/pdf/reader.ts)共用[阅读引擎](../mobile/plugins/pdf/engine.ts)，与编辑工具共享[输入限制和页码规则](../mobile/plugins/pdf/shared.ts)。沿用桌面 ID 和字段定义。移动实现不依赖 Node 文件系统或本机字体文件。

- [Hopding/pdf-lib 1.17.1](https://github.com/Hopding/pdf-lib) 采用 MIT 许可。复用[文档 API](https://pdf-lib.js.org/docs/api/classes/pdfdocument)和[页面 API](https://pdf-lib.js.org/docs/api/classes/pdfpage)进行合并、编排、结构压缩、元数据和图文叠加。库在浏览器首次执行时按需载入。编辑工具和阅读工具按需加载不同的组件。
- [Mozilla PDF.js 6.5.438](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) 采用 [Apache-2.0](https://github.com/mozilla/pdf.js/blob/v6.5.438/LICENSE)。阅读工具使用 [legacy 构建](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)的两个原版 ESM 文件。对应 `pdfjs-dist/legacy/build/pdf.min.mjs` 为 537,769 字节，`pdf.worker.min.mjs` 为 1,327,591 字节，分别 gzip 合计约 552 KB。参考[官方构建配置](https://github.com/mozilla/pdf.js/blob/v6.5.438/gulpfile.mjs)和[显示 API](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js)选择兼容构建。
- [jsdiff 10.0.1](https://github.com/kpdecker/jsdiff) 采用 BSD-3-Clause 许可，复用 `diffLines` 完成文字对比。限定总差异行数与计算时间。图像导出使用浏览器画布编码。
- [视觉对比](../mobile/plugins/pdf/visual.ts)使用 [Mapbox pixelmatch 8.0.0](https://github.com/mapbox/pixelmatch)，采用 ISC 许可。逐页共用画布，逐像素计算变化位置和颜色。对照调研了 [diff-pdf](https://github.com/vslavik/diff-pdf)，它需要外部原生工具。浏览器内可直接复用现有 PDF.js 与 pixelmatch。
- [内嵌图片](../mobile/plugins/pdf/embedded.ts)通过 [PDF.js 的操作列表](https://github.com/mozilla/pdf.js/issues/7043)和[延迟完成的对象](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/pdf_objects.js)读取 XObject、内联图片及内联图组。关闭自动位图缩放以保留原像素。透明通道通过 [@pdf-lib/upng 1.0.1](https://github.com/Hopding/upng)（MIT）导出，避免移动画布在透明度换算中改变半透明像素颜色。无须新增下载组件。
- [jsPDF](https://github.com/parallax/jsPDF) 主要用于生成新文档，[Stirling-PDF](https://github.com/Stirling-Tools/Stirling-PDF) 提供较完整的服务端工具。现有两套纯浏览器引擎可覆盖主要离线场景，无需随应用分发服务端或 fontkit。
- 调研了 [JavaScript Load Image](https://github.com/blueimp/JavaScript-Load-Image)、[browser-image-compression](https://github.com/Donaldcwl/browser-image-compression) 及 [image-size](https://github.com/image-size/image-size)。当前只需三类常见图片，解码和方向处理走 [createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap)，编码走 [OffscreenCanvas](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/convertToBlob) 或 [HTML Canvas](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob)。按 [PNG](https://www.w3.org/TR/2025/REC-png-3-20250624/) 和 [WebP](https://developers.google.com/speed/webp/docs/riff_container) 等格式的尺寸字段检查原图像素，避免加载超大位图。含超长元数据且在前 512 KiB 找不到尺寸信息的 JPEG 会提示重新选择。
- 许可及版本核对见[第三方组件清单](../THIRD_PARTY_LICENSES.md)，选型记录见[开源调研](../OPEN_SOURCE_RESEARCH.md)。

## 阅读引擎接入

[组件管理器](../mobile/cache.ts)实现 `globalThis.__slimePdfJs()`，返回含 `main` 和 `worker` 两个已校验 Blob 的 Promise。五个阅读工具与 PDF 文字识别共用这个接口。页面通过 Blob URL 导入主库，专用 Worker 在自己的上下文中为接收的 Blob 生成 URL 再导入。该方式兼容本地文件页的独立来源限制。每个任务创建一个 Worker，批量任务依次读取各文档，视觉对比仅同时打开两份文档。逐页释放画布和大图资源，在任务结束时终止线程并释放 URL。

浏览器策略仅需允许本地 Blob 脚本与 Blob Worker，无需 `unsafe-eval`。解析只传入所选文件的字节，关闭 WebAssembly、独立渲染 Worker、XFA、范围读取和外部资源请求。字体使用文档内嵌或设备已安装字体。不下载外部字符映射表、字形或解码器。所选页需要外部字符映射表时会建议改用桌面版。为防止输出缺图，遇到未成功解码的图片对象和渲染指令流错误时会停止导出。升级 PDF.js 时应复测这些与版本相关的行为。

## 离线浏览器验收

在项目目录运行 `node --test --test-concurrency=1 tests/mobile-pdf*.test.mjs`，可用环境变量 `SUPER_SLIME_TEST_EDGE` 指定 Edge 路径。测试生成临时本地页面和内存中的 PDF 样本，不依赖外部服务。

本机 Windows x64 的 Edge 使用 Playwright 模拟 390 × 844 移动视口，启用触摸和离线网络。25 项测试全部通过，覆盖 16 个工具，未发生外部 HTTP 请求。

- [编辑工具 11 项测试](../tests/mobile-pdf.test.mjs)覆盖缺失阅读组件时继续编辑、中文与空格文件名、同名结果、批处理、无效 PDF、空文件、超限、取消、循环使用、JPEG EXIF 方向、PNG 透明白底、两类 WebP、属性回读、压缩后文字和图形流、HTML Canvas 回退。另用 Poppler 独立渲染 0°、90°、180°、270° 的非零裁切框，核对中文页码位置及平铺区域的文字像素。
- [阅读工具 14 项测试](../tests/mobile-pdf-reader.test.mjs)在真实 `file://` 页面及模拟 Android 本地应用来源上启用严格 CSP，覆盖中英文文字层、换页符、指定页对比、重复页、扫描件、无效组件、超过 400 页、长文本阈值、损坏或过大的内嵌图片、缺失字符映射表、渲染中途取消和重试。用 sharp 独立解码 PNG、JPEG、WebP，核对尺寸、旋转和像素。额外验证图像重复引用、1 位灰度行尾填充、内联图片、半透明 RGBA、跨页大图释放、超限后再次运行，以及扫描件视觉对比的 2,400 个变化像素、缺页、尺寸变化和并排布局。52 个 Worker 全部退出，55 个页面 Blob URL 全部释放，没有 CSP 违规。中文字体样本仅在本机有允许嵌入的等线字体时即时生成，不随测试或产品分发字体。
- 本次单独对移动 PDF 模块做 esbuild ESM 拆分，含编辑库和阅读适配代码合计 503,064 字节，gzip 合计 212,141 字节。上文列出的两个 PDF.js ESM 文件另计。此数字仅衡量该模块。

这轮测试验证浏览器实现，尚未在实际手机上核对设备字体、系统文件选择器、原生下载目录或低内存设备的极限表现。
