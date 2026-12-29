# 手机端人声降噪

打开「工具 → 音视频 → 人声降噪」，添加访谈、课堂或会议录音。默认选择均衡档，弱声或尾音受损时可改用轻度。强力档完全采用降噪输出，适合希望尽量削弱稳定底噪的场景。降噪可能影响语气、轻声和环境细节，也无法保证分离多人谈话。音乐、现场演出和需要保留空间感的立体声素材建议保留原音。

首次选好录音后自动获取并校验 RNNoise，缓存后可断网使用。下载失败可点「从文件导入」，选择下文的 `rnnoise-sync.js`。每份录音生成一份 `_人声降噪.wav` 副本，重名自动编号。处理在本机完成，无需麦克风、摄像头或外部音频服务。

- 支持 MP3、WAV、M4A、AAC、OGG、Opus、FLAC、WebA 等本机可解码的录音。格式支持以设备为准。输入为单声道或双声道，双声道会平均混合为单声道。
- 每批最多 3 份，单份 16 MiB、60 秒，合计 32 MiB、120 秒。输出固定为 48 kHz、16 位 PCM、单声道 WAV，每分钟约 5.49 MiB。
- 轻度、均衡、强力三档分别混入 50%、80%、100% 的处理后信号。音量和实际底噪降幅由素材决定。
- 需要新版 WebView、Web Audio、Blob 模块 Worker 和 WebAssembly。沿用 OCR 的 WASM 内容安全策略，无需启用通用脚本求值。

## 组件与许可

2026-12-27 调研 [Xiph RNNoise](https://github.com/xiph/rnnoise) 约 6,021 星，BSD-3-Clause。采用 [Jitsi 的 WebAssembly 绑定](https://github.com/jitsi/rnnoise-wasm) 约 196 星，固定 `@jitsi/rnnoise-wasm@0.2.1`。其[构建说明](https://github.com/jitsi/rnnoise-wasm/blob/cb529a59a8478fe604e57986fc96afdaecfa6fb7/README.md)区分了较早的异步版本和内置 RNNoise 0.2 的同步版本。本工具只用[同步 ESM 发行文件](https://cdn.jsdelivr.net/npm/@jitsi/rnnoise-wasm@0.2.1/dist/rnnoise-sync.js)，不加载其他脚本或模型。

| 名称 | 记录 |
| --- | --- |
| 组件 ID | `rnnoise` |
| 原始文件 | `dist/rnnoise-sync.js` |
| 大小 | 1,933,102 字节，gzip 约 1,329,098 字节 |
| SHA-256 | `05a553f523d59502d133a6d05dbf1878137c9e7bcff06edf5561f7001b62f95f` |
| 许可 | Jitsi 包含[Apache-2.0 许可及历史 MIT 声明](https://github.com/jitsi/rnnoise-wasm/blob/cb529a59a8478fe604e57986fc96afdaecfa6fb7/LICENSE)，同时保留 [RNNoise 0.2 的 BSD-3-Clause 许可](https://github.com/xiph/rnnoise/blob/v0.2/COPYING) |

已对比 npm 包及 jsDelivr 同版本发行资产。备选 [Shiguredo](https://github.com/shiguredo/rnnoise-wasm) 的 `2025.1.5` 包提供易用的 TypeScript 接口，单文件 4,827,304 字节。[web-noise-suppressor](https://github.com/sapphi-red/web-noise-suppressor) 提供更小的音频工作线程及多种算法。本次选择与 Jitsi Meet 共用的同步发布文件，便于单文件校验、离线缓存和逐帧处理已有录音。

## 处理过程

`audio.denoise` 先在浏览器读取各文件的时长，无法确定录音长度时会停止。未封尾的流式录音可先用能正确识别该录音的播放器或桌面工具另存。读取本地资产时，`globalThis.__slimeNoiseAsset()` 提供 Blob，插件重复核对长度和 SHA-256 后才创建模块 Worker。每批一个工作线程，每份录音单独创建和释放 RNNoise 状态。模型初始 WebAssembly 内存实测为 16 MiB，另需解码音频与输出缓冲区。

现有 Web Audio 解码器统一到 48 kHz。工作线程每次处理 480 个采样点，使用 16 位 PCM 对应的数值范围。用清晰语音与处理后波形对齐，测得该模型延迟为 960 个采样点。导出前补齐尾帧并扣除这 20 毫秒的延迟，再与原声混合，保持解码后的总采样数。超出范围的峰值会限幅，结果表会标注。校验及初始化各最多 30 秒，单份模型处理最多 60 秒。取消、错误和超时会关闭 Worker 并释放 Blob 地址，不提供半成品。

## 回归验证

执行 `node --test tests/mobile-denoise.test.mjs`。测试环境需本地 Windows 桌面语音、FFmpeg 和支持 WebAssembly 的 Edge，均为开发机测试工具。2026-12-27 在 Windows Edge 159.0.4402.78 的 390 × 844 触摸视口模拟 Android 宿主，离线模式下加载真实 WASM，10 组通过。

使用 Windows 本地普通话语音合成朗读一条原创通知，在其前后插入静音，并叠加固定种子的白噪声。测试先将结果写成 WAV，再由浏览器独立解码。强力档的单个样本测量如下。

| 指标 | 混入噪声后 | 降噪后 |
| --- | ---: | ---: |
| 语音区段相对干净信号的信噪比 | 10.79 dB | 16.71 dB |
| 原始语音与波形的归一化相关系数 | 0.961 | 0.989 |
| 语音区段 RMS 与干净信号 RMS 的比值 | 1.041 | 0.978 |
| 说话前纯噪声窗口的 RMS | −31.75 dBFS | −88.73 dBFS |

这些数值只反映该合成语音与白噪声组合，不能推断各种人声的实际降噪幅度。已实测 8 种输入扩展名、三个强度、单声道和双声道、同名批次、静音、60 秒的 2,880,000 个采样点、超限与异常文件、组件缺失和篡改、禁用 WASM、取消以及超时。核对原件摘要、WAV 头部和采样值、工作线程及 Blob 地址释放。未发出外部请求，Android 真机内存占用和不同录音环境的听感仍需另行检验。
