# 手机智能抠图

`image.cutout` 在本机处理 JPEG（含 JPG、JFIF）、PNG、WebP 或 GIF，生成独立的 PNG 副本。动态图片只取首帧。照片按解码器识别的方向输出，不保留 EXIF。适合轮廓清楚、与背景有明显区别的主体。多主体、发丝、玻璃、烟雾等复杂边界可能丢失细节。

1. 打开「工具 → 图片 → 智能抠图」，添加 1 至 3 张照片。首次选图后自动下载并校验引擎和模型，约 18.60 MiB。下载失败可点「从文件导入」，选择下表中的三个原件。缓存后可断网使用。
2. 背景可选透明、白色或指定颜色。选择透明时，原本透明的像素不会恢复为不透明。选择纯色背景会把保留的主体按其透明度混合到底色上。
3. 「柔和过渡」保留更多半透明边缘。「干净利落」收紧过渡范围，更适合清晰商品轮廓。生成后可预览首张，逐份另存。重名会追加编号，原图保持不变。

## 限额与兼容性

- 每张最多 20 MiB、1,280 万像素，单边不超过 8,192 像素。每批最多 3 张，合计不超过 2,400 万像素。PNG 输出合计不超过 32 MiB。超过像素或输出上限时可先缩放或分批处理，不会自动降低输出分辨率。
- 需要能运行模块 Worker、WebAssembly SIMD、Web Crypto 和 Canvas 的新版 WebView。使用单线程 CPU 推理，不需要 GPU、跨源隔离或网络推理服务。用户图片、模型输入与输出仅在本机处理。
- 引擎启动限时 45 秒，每张推理限时 90 秒。取消会终止独立的 Worker 并回收两个本地脚本地址。组件损坏、浏览器限制、推理不可用、内存不足或超时时，停止当前批次并提示原因。没有远程替代服务，也不会把未处理的原图冒充抠图结果。
- 低内存设备可以先关闭其他应用。若推理仍无法启动，可改用桌面版。缩小图片能减轻解码、合成与输出阶段的压力，模型本身的固定推理开销仍存在。系统因内存紧张直接终止 WebView 时，网页无法保证显示错误或保留未保存结果。

## 来源和处理方法

调研 [U²-Net](https://github.com/xuebinqin/U-2-Net)、[rembg 的轻量推理适配器](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py) 及 [ONNX Runtime](https://github.com/microsoft/onnxruntime)。选用与 Windows 版同一份 U²-NetP 权重，小于原版 U²-Net。使用官方 ONNX Runtime Web 的 [WASM 配置](https://onnxruntime.ai/docs/api/js/interfaces/Env.WebAssemblyFlags.html)和[会话选项](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.SessionOptions.html)运行，无需在手机安装 Python 或原生推理服务。

| 组件 | 版本、文件 | 字节 | 许可和取用方式 |
| --- | --- | ---: | --- |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) | 1.31.1 · `ort.wasm.bundle.min.mjs` | 77,024 | MIT，官方 npm 预编译接口 |
| [ONNX Runtime Web](https://www.npmjs.com/package/onnxruntime-web/v/1.31.1) | 1.31.1 · `ort-wasm-simd-threaded.wasm` | 14,848,852 | MIT，配套的 WebAssembly 引擎 |
| [U²-NetP](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) | rembg v0.0.0 资产 85857953 · `u2netp.onnx` | 4,574,861 | 原项目 Apache-2.0。转换权重与训练数据分发条件需另核，按需获取或用户本地导入，不随应用分发 |

移动端下载镜像为 [@rmbg/model-u2netp 0.0.1](https://www.npmjs.com/package/@rmbg/model-u2netp/v/0.0.1)，只接受与桌面版 `src/shared/subject-model.json` 完全相同的权重 SHA-256。该镜像的包元数据未声明许可证。`scripts/mobile-assets.json` 记录三份文件的版本、大小与 SHA-256。插件在使用前重新核对文件大小和摘要。JS 接口与 WASM 版本必须匹配。

处理分三个阶段，避免同时保留整批原图和模型工作内存。

1. 依次解码原图，按正确方向在白底绘制 320 × 320 缩略图。白底只用于模型输入。检查尺寸、合计像素和基本图像对比度，释放原始位图。
2. 把缩略图数据移交独立 Worker，按 RGB 顺序逐通道标准化，复用一个推理会话逐张生成主体蒙版。仅请求第一个输出。每张释放张量，整批完成后释放推理会话并结束线程。
3. 逐张重新解码同一份输入，放大对应蒙版，利用 Canvas `destination-in` 将蒙版乘入已有透明度。白色或指定底色用 `destination-over` 合成。相同像素尺寸导出 PNG。

## 验证

`node --test tests/mobile-cutout.test.mjs` 在断网的 Edge 159 移动视口通过 11 组测试。测试读取 `.cache/mobile-assets`，可用 `SUPER_SLIME_MOBILE_ASSETS` 指定本地目录。可选的 `node scripts/mobile-assets.mjs --prepare` 会联网准备项目中所有锁定的外部测试组件。缺少上述任一原件时，测试脚本将明确跳过依赖真实组件的用例，不自行下载。

- 真实模型批量处理三张程序生成的圆形主体。按透明度大于 127 划分前景，水平、垂直和正方形样本的交并比分别约 0.9984、0.9982、0.9990。半透明测试像素与透明孔洞回读为 127 和 0。此数据仅检验合成样本路径，不代表自然照片精度。
- 另测双帧 GIF 的首帧、WebP、EXIF 旋转、白底、指定颜色、中文空格与重名避让、真实大图、无效输入、相同大小的损坏组件、拒绝 Worker、模拟内存故障和超时、实际推理中取消、禁止执行 WASM。监测网络请求、残留 Worker 和 Blob 地址，均为零。
- 通过实际组件管理代码检查空输入不触发准备、选择图片后匹配三项依赖、导入后持久化至 IndexedDB、重载页面不重新选取组件即能离线推理，以及移除后正确提示。
- 测试专用探针记录到 WASM 线性内存在初始化后为 23.125 MiB，三次推理后均为 210.375 MiB。该版本运行时声明最大 65,536 页，理论寻址上限 [4 GiB](https://onnxruntime.ai/docs/tutorials/web/large-models.html)。这些数值不包含浏览器、JavaScript、图片解码和画布开销，也不保证某台手机能分配对应内存。
- 另用 2,048 × 1,536 的合成 JPEG 产生 1,081,567 字节 PNG，经 AOSP Intent 与 JVM 测试输出流分别验证普通和分片保存，回读逐字节一致。用 Sharp 独立解码确认尺寸、四通道、无 EXIF、中心透明度 255、角落 0。该测试没有连接实体手机。
