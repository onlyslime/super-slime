# Android 本地抠图和语音转写评估

2026-12-27 · super-slime 选型与独立验证

## 结论

super-slime 复用 Android 的系统 WebView、独立 Worker 和 IndexedDB。APK 内含适配逻辑、固定来源和许可说明。首次选好文件后，应用才获取对应引擎和模型，校验后缓存在本机。若下载失败，可点「从文件导入」选择下表中的原件。处理过程不上传图像、视频、声音或文字。

| 用途 | 第一次所需文件 | 合计字节 | 本轮观察到的 WASM 线性内存 |
|---|---|---:|---:|
| 智能抠图 | ONNX Runtime Web 的 JS 和 WASM，U²-NetP | 19,500,737，约 18.60 MiB | 推理时 217.5 MiB |
| 音频或视频语音转写 | whisper.cpp 单线程绑定、WASM、tiny 多语言 Q5_1 模型 | 37,014,550，约 35.30 MiB | 载入后 614.44 MiB |

表内下载量按原件字节相加，不含 HTTP 压缩、重试和缓存开销。内存是实验中观察到的 WebAssembly.Memory 缓冲区容量，实际驻留内存受浏览器分配、文件解码、图像尺寸和音频长度影响。**语音转写的主要限制是内存。** 低内存设备可能由系统终止渲染进程。建议按任务串行执行、限制音频时长和像素数，结束或取消时释放 Worker。不要为了兼容旧设备开启通用脚本求值、任意文件读取或跨域请求。

## 原件清单

| 组件与公开原件 | 字节 | SHA-256 |
|---|---:|---|
| [ort-js](https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs) | 77,024 | `51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd` |
| [ort-wasm](https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm) | 14,848,852 | `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` |
| [u2netp](https://cdn.jsdelivr.net/npm/@rmbg/model-u2netp@0.0.1/u2netp.onnx) | 4,574,861 | `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8` |
| [whisper-js](https://cdn.jsdelivr.net/npm/@fugood/node-whisper-wasm@1.2.0-rc.3/wasm/whisper-node.js) | 128,967 | `6c8c1b9ac89e65e6da97016672d74808c42b5592d5e67b922dd4460c20ecf349` |
| [whisper-wasm](https://cdn.jsdelivr.net/npm/@fugood/node-whisper-wasm@1.2.0-rc.3/wasm/whisper-node.wasm) | 4,732,910 | `b59f45402049480b1ecc697cacb1ea1cdbe47022e0db74d5bdcd0b194e27ab72` |
| [whisper-model](https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin) | 32,152,673 | `818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7` |

前五项均通过 npm 官方压缩包 SHA-512、归档内文件和 jsDelivr 直接响应逐字节核对。U²-NetP 是第三方数据镜像，另同 [rembg 发行物](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) 的 Windows 受信摘要核对，本次实测与现有文件逐字节相同。镜像的 JS 入口不加载。Whisper 权重核对固定提交的 [LFS 记录](https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1) 和下载内容的 SHA-256。

## 可重复实验

本轮使用 Windows x64、Chrome 159.0.8154.113 和 Playwright 的触屏仿真，独立临时配置文件。页面地址采用本地模拟的 `https://appassets.androidplatform.net/`。主脚本指定摘要，脚本仅额外允许 Blob 和 WASM 编译。设置 `connect-src 'none'`、`worker-src blob:`。没有跨源隔离或 SharedArrayBuffer，未启用 GPU 推理。页面首次读取测试文件并核对摘要，写入本地 IndexedDB。刷新后不再传入文件，读取缓存、复核并创建新的 Worker。两次运行均未出现额外网络请求。**未在 Android 实机上测量兼容性、速度或温升。**

### 抠图

1. 通过 Blob URL 导入 [onnxruntime-web 1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1)。使用纯 WASM 的 bundle 和 [wasmBinary](https://onnxruntime.ai/docs/api/js/interfaces/Env.WebAssemblyFlags.html) 传入原件。设 `numThreads=1` 和 `proxy=false`，执行提供程序为 `wasm`。文件名虽含 threaded，实测在没有共享内存的页面可运行。另测了不含加载器的两份独立 JS 版本，二者均通过，选择请求次数更少的 bundle。
2. 构造 320×320 的白底红球，半径为 99 像素。按 RGB 各通道标准化后，输入 `float32[1,3,320,320]`，读取第一个输出。在本版本中输入名为 `input.1`，首个输出名为 `1959`。正式逻辑应从会话中读取名称。蒙版须在有限范围内归一化，和已有透明度相乘。另一次将中心像素原始透明度设为 127。
3. 用浏览器编码 PNG 并重新解码。按 alpha 大于 127 与已知圆形比较，交并比约 0.9983。两张图中心读回 255 和 127，角落均为 0。两次会话初始化 241 和 208 毫秒，四次推理连同图片读写约 1.02–1.10 秒。此合成用例验证输入、蒙版和透明度，不说明发丝、复杂场景和透明物体的分割质量。
4. 单独比较关闭内存池及内存规划的配置，观察到的线性容量没有下降。关闭图优化后容量约降至 210.4 MiB，推理也更慢，建议保留默认优化。每次任务结束应释放张量、会话和 Blob URL。

### 转写

1. 使用 [whisper.node 的浏览器单线程绑定](https://github.com/mybigday/whisper.node/tree/b474a15d218825d2e8d5acecf5140680db760cab)。最新稳定版 1.1.3 的 JS 绑定在初始化时尝试动态构造函数，受当前 CSP 拒绝。1.2.0-rc.3 的两份发行文件在不放宽 CSP 的前提下通过测试。这是预发布版本和低层接口，应固定摘要并在升级时复测。
2. 先在 Worker 编译经核验的 WASM，通过上游 `instantiateWasm` 接口提供实例。直接采用 `wasmBinary` 初始化时，旧加载器尝试基于 Blob URL 解析相对路径而报错。按固定虚拟路径写入模型，初始化 CPU 单线程上下文后删除内存文件。传入 16 kHz 单声道 Float32 音频，关闭翻译。本绑定返回的分段时间戳单位为毫秒。及时释放上下文并终止 Worker。
3. 使用本机 System.Speech 对自编短句离线合成英文和普通话语音。英文约 7.58 秒，首次和缓存重载均正确识别整句，返回一段 0–7,360 毫秒的字幕，两轮总耗时约 5.90 和 5.63 秒。普通话约 8.67 秒，返回 0–3,200 和 3,200–8,400 毫秒两段，两轮耗时约 5.63 和 6.04 秒。首段“大家好，今天是星期一”正确，第二段把“语音识别”写作“语因时别”。字幕应允许校对，不能将个别样本当作准确率。
4. 原 Windows 多语言 tiny 模型为 77,691,713 字节，超过 Android 现有 64 MiB 单次响应上限。Q5_1 多语言版本可在现有上限内导入。未查到逐字节匹配的单文件 npm 镜像。首跳固定到表中的公开 URL。本次两轮 HEAD 与 GET 的重定向均只有一次 302，终点为 `us.aws.cdn.hf.co`，路径见[来源记录](../research/mobile-ml.json)。不存储临时签名参数。应精确检查 HTTPS、来源、路径、跳数和响应大小。若上游切换 CDN，可退回本地导入。其他站点继续拒绝重定向。[Hugging Face 的网络说明](https://huggingface.co/docs/hub/main/models-downloading) 列出了不同地域的主机。

### 备选路线

- [官方 whisper.cpp 的 Web 示例](https://github.com/ggml-org/whisper.cpp/blob/master/examples/whisper.wasm/CMakeLists.txt) 启用 pthread。Android 当前本地页面不依赖跨源隔离，优先单线程版本。另检查过公开的多线程发行物，未将它们计入已通过的方案。
- [Transformers.js](https://github.com/huggingface/transformers.js) 和 [Sherpa-ONNX](https://github.com/k2-fsa/sherpa-onnx) 便于扩展模型，但要核验新的权重分片、分词器、适配器和分发方式。此轮未做端侧推理比较。
- [原生 whisper.cpp 示例](https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.android) 可选 CPU 指令和线程策略，需要维护 ABI 和 JNI。当前应用要求引擎不随包分发，暂不采用运行时下载原生动态库的做法。参阅 [Android 关于动态代码加载的建议](https://developer.android.com/privacy-and-security/risks/dynamic-code-loading)。
- WebGPU 仍需检查具体手机的 WebView、驱动和适配器。桌面 Chromium 的 API 可见性不能代表移动端加速能力，未将 WebGPU 计入已验证功能。

## 核验与更新

常规构建依赖 [固定文件表](../scripts/mobile-assets.json)、[调研快照](../research/mobile-ml.json) 和[许可原文](licenses/SOURCES.json)。验证脚本不要求把外部引擎和权重加入运行依赖。复核授权范围见[发行条件说明](license-review.md)。

```powershell
py -3.9 -B research/verify.py
node scripts/licenses.mjs --mobile --check
```

需要联网重新核对上游时，执行 `py -3.9 -B research/mobile_ml.py`。此命令仅下载公开原件到内存，核对 npm 归档、JS 来源映射、CDN、权重及固定版本。升级后应先核对许可与应用行为，再以 `--record` 更新调研快照并同步更新构建校验摘要。
