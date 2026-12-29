# 手机端 PDF 与图片 OCR

打开「工具 → PDF 与文档 → PDF 与图片 OCR」，选择照片、扫描 PDF 或混合批次，再选择简体中文、英语或双语。清晰、正向、印刷体的页面效果较好。默认按单个文本块识别，多栏材料可尝试「自动分析版面」，标签或票据可尝试「单行文字」或「稀疏文字」。中文默认去掉相邻汉字之间的半角空格，需要保留原始空格时可关掉该选项。手写文字、倾斜照片、竖排和复杂表格需特别核对。

- 支持 JPG、JPEG、JFIF、PNG、WebP 和未加密 PDF。图片只取首帧，透明区域按白色处理。
- PDF 页码留空代表全部页面，输入 `2,1,末页` 可按指定顺序识别。默认 150 DPI，可在 96 至 220 DPI 之间调整。大纸张超出画面限制时请调低 DPI。
- 每份有文字的原件生成一份 UTF-8 `_识别.txt` 副本，重名自动编号。多页结果标记原页码。保留原件，输出仅含纯文本，无法还原排版或生成可搜索 PDF。原 PDF 已含文字层时可优先用「PDF 提取文字」。
- 表格逐页显示实际尺寸、非空白字符数和平均置信度。置信度是模型估计值，关键数据请比对原稿。空白页标为「未识别」，全空文件跳过，整批全空会提示调整设置。总预览超过 4 万个 UTF-16 码元时请直接打开结果文件。

## 组件与缓存

选好文件后才获取并校验识别引擎和所选语言包。只有输入包含 PDF 时才需额外准备 PDF.js。切换语言时共用引擎，缓存后可断网识别。文件和文字留在本机。

下载失败时，在「所需组件」中复制缺少文件的地址，取得原件后点「从文件导入」。语言包保留 `.gz` 格式。下表列出 OCR 引擎及语言包，PDF 阅读组件见 [PDF 工具说明](mobile-pdf.md)。

| 组件 | 固定包与发行文件 | 文件字节 |
| --- | --- | ---: |
| `ocr-core` | `tesseract.js-core@7.0.0` [tesseract-core-simd-lstm.js](https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.js) | 89,271 |
| `ocr-wasm` | `tesseract.js-core@7.0.0` [tesseract-core-simd-lstm.wasm](https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm) | 2,857,601 |
| `ocr-chi` | `@tesseract.js-data/chi_sim@1.0.0` [4.0.0_best_int/chi_sim.traineddata.gz](https://cdn.jsdelivr.net/npm/@tesseract.js-data/chi_sim@1.0.0/4.0.0_best_int/chi_sim.traineddata.gz) | 1,718,768 |
| `ocr-eng` | `@tesseract.js-data/eng@1.0.0` [4.0.0_best_int/eng.traineddata.gz](https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz) | 2,952,873 |

不含 PDF 阅读组件时，简中约 4.45 MiB，英语约 5.63 MiB，双语约 7.27 MiB。两种语言共用一个核心。设备需要支持 Blob Worker、WebAssembly SIMD、Web Crypto 和 gzip DecompressionStream。识别线程只需 CSP 允许 `worker-src blob:` 与 `script-src` 中的 `'wasm-unsafe-eval'`，保留页面原有脚本哈希，不需要 `'unsafe-eval'`。PDF 另受本机 PDF.js 兼容性和页面资源限制影响。

## 范围与保护

| 范围 | 限制与处理 |
| --- | --- |
| 文件 | 每批 1 至 6 份，单份 12 MiB，合计 32 MiB。PDF 原件最多 400 页，每批实际识别最多 8 页，一张图片计一页。 |
| 图像 | 原图最多 2,400 万像素，单边 8,192 像素。等比缩小到每页 400 万像素且单边不超过 3,200 像素，不放大小图。PDF 按所选 DPI 渲染，超限需调整 DPI。全批最多识别 1,800 万像素。 |
| PDF 内嵌图 | 沿用阅读组件的视觉模式，单图 1,000 万像素，单页合计 1,600 万像素。 |
| 文字 | 单页原始文本最多 10 万个 UTF-16 码元，整批最多 24 万个非空白字符。 |
| 时间 | 检查本地组件 30 秒、初始化 45 秒、识别每页 60 秒。取消、超时或异常后终止工作线程，释放临时地址，整批不返回半成品。 |

## 实现和维护

工具 ID 为 `pdf.ocr`。`mobile/plugins/ocr/run.ts` 按页顺序处理，复用现有 Canvas、图像头检查和 PDF.js 渲染。`client.ts` 通过 `globalThis.__slimeOcrAssets()` 读取本地 Blob，执行前逐项重新核对文件大小和 SHA-256。只有通过校验的核心脚本与固定引导代码进入 Worker，用户数据通过结构化克隆传递。WASM 直接传给 `TesseractCore`，模型流式解压至内存文件系统，强制检查解压后的长度。每批只启动一个 OCR 线程，逐页清除输入并释放画面，结束时销毁引擎。升级时需同步核验 `scripts/vendor-mobile.mjs`、`client.ts` 的版本和摘要，以及 `worker.ts` 的模型解压长度和接口。

选型调研覆盖 [Tesseract](https://github.com/tesseract-ocr/tesseract)、[Tesseract.js](https://github.com/naptha/tesseract.js) 与其 [WebAssembly 核心](https://github.com/naptha/tesseract.js-core/tree/acffef2b66eb44a31df297e11d905f4b39001068)。直接调用核心的 LSTM 接口可以复用宿主的缓存和校验，并省去 SDK 主脚本、默认 Worker 和重复下载逻辑。核心标注 Apache-2.0。若另行分发其二进制，应复核[上游构建脚本](https://github.com/naptha/tesseract.js-core/blob/acffef2b66eb44a31df297e11d905f4b39001068/build.sh)所链接图像库的许可及声明。语言包 npm 元数据标注 MIT，语言包内未见独立 LICENSE。模型本身按 [naptha/tessdata 的说明](https://github.com/naptha/tessdata/blob/gh-pages/README.md)来自 [tessdata_best](https://github.com/tesseract-ocr/tessdata_best) 的整数化版本，保留上游 Apache-2.0 许可信息。

## 回归验证

[组件缓存专项](../tests/mobile-cache-recovery.test.mjs)另行验证了切换识别语言、暂停后继续、校验失败重试、离页释放和重启后断网复用。

在项目根目录执行 `node --test tests/mobile-ocr.test.mjs`。本轮 Windows Edge 159 移动视口 390 × 844 共 11 项通过。以本地路由模拟 Android 宿主页，同时实测 `file://` 页面，在禁用网络连接的 CSP 下使用真实核心与语言包。覆盖中英文、四种版面、透明图、同名文件、页码重排、无文字层扫描 PDF、混合批次、缺失及篡改组件、禁用 WASM、取消与超时、超限、原件不变和资源释放。2,400 × 3,200 自制图卡缩小后能识别五行印刷体，嵌入纯扫描 PDF 也能读回。结果只反映这组自制样本与浏览器环境，Android 真机的内存峰值和低端设备耗时仍需单独验证。
