# super-slime 手机端音视频

打开「工具 → 音视频」。下表 8 项工具使用系统解码器，无需联网、麦克风或摄像头。导出时生成副本，同名文件自动编号。

其他音视频功能分别见[短视频编辑](mobile-film.md)、[视频转 GIF](mobile-animations.md)、[字幕封装与提取](mobile-subtitles.md)、[人声降噪](mobile-denoise.md)和[语音转写](mobile-speech.md)。输入上限和所需组件以各工具说明为准。

## 常用操作

| 工具 | 说明 |
| --- | --- |
| 音频转 WAV `audio.convert` | 可批量调整采样率，选择保持原声道或混合为单声道。输出 16 位 PCM WAV。 |
| 音频裁剪 `audio.trim` | 指定开始时间和截取时长，单位是秒。时长为 0 时截取至音轨结尾。 |
| 音频合并 `audio.merge` | 按列表顺序拼接 2 至 6 段音频，按所选采样率统一转换。默认输出双声道，单声道素材分别写入左右两侧。 |
| 音量调整 `audio.volume` | 支持 −60 至 +24 dB 增益。启用峰值保护时，若最高幅度超过 98%，会等比降低这一段的增益。关闭保护时越界样本会削波，结果摘要会提示。 |
| 音频信息 `audio.info` | 显示时长、字节数、扩展名和估算总码率。WAV 文件头可识别时还会显示采样率、位深和声道数。 |
| 视频提取音频 `video.audio` | 可提取完整短视频音轨或指定片段。浏览器必须能从该容器解出音频。 |
| 视频抽帧 `video.frame` | 选择一个时刻或按固定间隔抽取图片。导出 JPEG、PNG，首张附带缩略预览。按时间定位，可能得到相邻帧。文件名后缀记录请求的毫秒数。 |
| 视频参数分析 `video.info` | 显示视频时长、画面宽高、估算总码率、扩展名和字节数。精确编码参数、帧率与完整轨道清单可使用桌面版。 |

## 兼容性和资源限制

- 音频可选 MP3、WAV、M4A、AAC、Ogg、Opus、FLAC、WebA，视频可选 MP4、M4V、WebM、MOV、OGV。扩展名只用于筛选。能否解码取决于浏览器和设备，有的浏览器可以播放视频却无法单独解码其音轨。时长未知的直播片段、流式文件、损坏或无音轨的文件可能无法处理。
- 每批最多 6 个文件，输出总计最多 32 MB。生成 WAV 时每份最多 16 MB 和 90 秒，合计最多 32 MB 和 180 秒，仅接收单声道和双声道。采样率可选 16、24、44.1 和 48 kHz。即使只截取几秒，浏览器也需要解码完整音轨。
- 查看参数或视频抽帧时，每份最多 96 MB，合计最多 160 MB。查看信息最多 1 小时，抽帧最多 15 分钟。视频输入单边最多 4096 像素，画面最多 900 万像素。每个视频最多抽取 12 张图，每批最多 24 张。图片最长边可选 64 至 2048 像素，小画面保持原尺寸。
- 按文件顺序读取元数据、解码和输出。编码以 131072 个采样帧为一块，阶段之间检查取消。加载、定位、读取和图片编码各有 12 秒上限，音频解码上限 20 秒。取消和超时会中止后续处理，浏览器已开始的原生解码可能在后台完成。成功、失败及中途取消均移除媒体源、撤销对象 URL 并释放画布。
- 宿主需允许 `media-src blob: data:`，缩略图需允许 `img-src data:`。使用 `OfflineAudioContext` 无需播放输入音频或打开声音设备。原生解码器的实际峰值内存由浏览器管理，低内存设备可能在达到上述限制前拒绝任务。

## 开源调研与集成选择

| 候选或标准 | 评估 |
| --- | --- |
| [wavesurfer.js](https://github.com/katspaugh/wavesurfer.js)，约 1.05 万星，BSD-3-Clause | 提供波形界面和区域选择。项目 FAQ 也指出 Web Audio 整段解码的内存压力。本版复用宿主参数表单，严格限制处理时长。 |
| [Mediabunny](https://github.com/Vanilagy/mediabunny)，约 7700 星，MPL-2.0 | 已用于短视频编辑与字幕工具。上表 8 项直接使用系统解码器，无需该组件。 |
| [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm)，约 1.81 万星 | JavaScript 封装 MIT，核心构建和编解码器需另核许可。浏览器运行时与内存成本较高，留给桌面原生引擎承担复杂转码。 |
| [audiobuffer-to-wav](https://github.com/Experience-Monks/audiobuffer-to-wav)，MIT | 一次性输出完整 WAV，不便控制分块、取消和合并时的中间内存。按 [Microsoft RIFF 规范](https://learn.microsoft.com/en-us/windows/win32/xaudio2/resource-interchange-file-format--riff-) 写入 PCM 数据块。 |
| 浏览器原生实现 | 使用 [decodeAudioData](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData) 解码和重采样，通过 [seeked](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/seeked_event) 定位，再由 [drawImage](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/drawImage) 绘制画面。没有引入新的 npm 或 WASM 依赖。 |

## 验证记录

2026-12-27 在 Windows 的 Edge 159.0.4402.78 运行 `node --test tests/mobile-av*.mjs`，可用 `SUPER_SLIME_TEST_EDGE` 指定本机浏览器。Playwright 使用 390 × 844 触摸视口、离线模式、受限 CSP 和无权限上下文。测试输入由脚本生成，包含单声道及双声道 PCM、两段红蓝纯色视频、静音 Opus 和无音轨 VP8，不依赖外部素材。

9 组全部通过，覆盖 8 个工具。WAV 副本由浏览器再次解码，同时独立检查 RIFF 长度、采样率、声道、采样点数、片段位置和增益。抽帧结果用浏览器重新读取并比对红蓝像素。另覆盖同名文件、中文空格名称、超限、损坏文件、超时、取消、画布编码失败、连续多次处理、原件完整性与资源回收。没有额外网络请求。TypeScript 严格检查通过。

独立 esbuild ESM 目标 chrome120 生成 1 个压缩分块，14493 字节，gzip 后 6950 字节。该数据不包含宿主界面。尚未在 Android 或 iOS 真机验证本模块。
