# 手机端视频合并与提取字幕

两项工具都在「工具 → 音视频」，与[短视频编辑](mobile-film.md)共用 Mediabunny。选好文件后自动获取并校验，缓存后可断网使用。下载失败时可点「从文件导入」。

## 合并字幕

打开「视频合并字幕」，一次选一份 WebM 和一份 UTF-8 WebVTT 或 SRT 字幕，两份文件顺序不限。选择字幕语言，得到一份 `_带字幕.webm`。采用可开关的 WebVTT 字幕轨道，文字不会烧录进画面。播放器需支持 WebM 内封 WebVTT。部分系统相册或浏览器只能播放音视频。

- 视频支持 VP8 或 VP9，可无声或带一条 Opus 单声道、双声道音轨。其他视频可先用「视频格式转换」转成 WebM。最多 60 秒、24 MiB、2400 帧，长边不超过 1920 像素，短边不超过 1080 像素。
- 字幕文件最多 128 KiB、300 条。仅接受按时间先后排列、互不重叠的纯文本。允许多行字幕、UTF-8 BOM 和 Windows 换行。样式、标签、特效、位置设置、非 UTF-8 文本和超出视频长度的字幕会提示修改后重试。
- 保留原视频、音频编码数据和新字幕。原有内封字幕、章节、封面与描述标签不随副本保留。文件留在设备，原件不变。

## WebVTT 示例

```text
WEBVTT

00:00:00.100 --> 00:00:01.000
中文 Test 123
第二行

00:00:01.200 --> 00:00:02.500
下一条字幕
```

## 兼容性与处理过程

工具 ID 为 `video.subtitle-add`。WebVTT 必须有 `WEBVTT` 文件头及空行，支持 `分:秒.毫秒` 和 `时:分:秒.毫秒`。SRT 使用 `时:分:秒,毫秒`。时间码各段用两位数字，毫秒用三位。字幕块间留空行，可带单独一行的数字序号。每条正文限 1,024 个 UTF-16 码元。为减少误读，仅支持无标签纯文本，尖括号、控制字符和带位置选项的时间行会被拒绝。文件内容作为文字处理，不插入网页。

插件复用[短视频工具组件](mobile-film.md)的格式检查、本地输入读取和分块写出，使用已固定的 [Mediabunny 1.66.8](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) 及其 [MPL-2.0 许可](https://www.mozilla.org/MPL/2.0/)。无需新增引擎。[TextSubtitleSource](https://mediabunny.dev/api/TextSubtitleSource) 按 WebVTT 封装，音视频轨道按原包写入，保留相对时间。只处理普通方向、方形像素、无透明通道的标准动态范围 WebM。导出结果最多 24 MiB。合并超时上限 60 秒，取消时放弃未完成的输出。

该版本的[轨道读取接口](https://mediabunny.dev/guide/reading-media-files)仅可读取音视频。运行时按 256 KiB 分块核对 WebM 字幕标记与按序出现的 UTF-8 正文，另行解码画面和音频、核对轨道参数及包数。完整字幕时间轴由开发测试中的 FFprobe、FFmpeg 独立验证。要单独保存已有文字轨道，请使用下文的「视频提取字幕」。

2026-12-27 还在内存中试验了 MP4 和 MKV。相同的两段 WebVTT 字幕写入 MP4 后，当前 FFprobe 将 `wvtt` 识别为数据轨。写入 MKV 后，可识别字幕轨但无法解码。WebM 结果可准确读回中英正文、语言标记和起止时间，因此当前提供 WebM 输出。

## 回归验证

需要本机 Edge、FFmpeg 和 FFprobe。可通过 `SUPER_SLIME_TEST_EDGE`、`SUPER_SLIME_TEST_FFMPEG`、`SUPER_SLIME_TEST_FFPROBE` 指定路径。开发机命令为

```powershell
node --test tests/mobile-subtitles.test.mjs
$env:SUPER_SLIME_TEST_FILM_ESM = '1'
node --test tests/mobile-subtitles.test.mjs
```

Windows Edge 159.0.4402.78、390 × 844 离线触摸视口下，单文件 IIFE 和分块 ESM 各 7 组通过。输入为本机生成的几何图案、纯色片段、440 Hz 正弦测试信号与手写文本。测试覆盖 VP8 和 VP9、Opus 双声道、无声片段、先选字幕、中文及空格文件名、SRT 转换、覆盖旧字幕轨、300 条字幕、毫秒时间码、表情符号、无效时间与编码、样式和标签拦截、超限、超时与取消。按轨道逐包比较 SHA-256，另行提取每条字幕起点、时长与正文。原文件保持不变，测试期间未发出外部请求。Android 播放器的内封字幕支持仍需在目标设备确认。

## 提取已有字幕

「视频提取字幕」对应 `video.subtitle-extract`。选入 1 至 3 份本地视频，默认按轨道导出 UTF-8 的 SRT，也可以选 WebVTT。选「按序号选择一轨」时，从 1 开始统计文件中的字幕轨，图片轨也占一个序号。不同文件语言顺序可能不同，第一次建议先提取全部。结果表显示原文件、轨道序号、语言代码、编码、条数和输出文件名或跳过原因。语言标记缺失时写 `und`。

| 输入 | 可直接导出的文字 |
| --- | --- |
| WebM | 内封 WebVTT 的 SUBTITLES 或 CAPTIONS 轨。支持本工具合并的字幕往返 |
| MKV | UTF-8 文字、WebVTT、简单的 ASS 或 SSA 对白 |
| MP4、M4V、MOV | 常见 `tx3g`（FFmpeg `mov_text`）和非重叠 `wvtt`，含带明确起点和数据偏移的独立 MP4 分片文件 |

- 导出正文、换行和毫秒时间码。忽略颜色、定位、字体、样式、元数据及字幕标识。尖括号转义为文本。WebVTT 中的 & 符号也会转义。仅一份结果且不超过 4 万字符时还可直接复制内容。
- 不进行语音识别、OCR 或视频解码。画面上烧录的硬字幕、图片字幕、加密和压缩字幕、ASS 绘图、重叠的 MP4 WebVTT、复杂剪辑、缺少明确时长或偏移的数据均不处理。可识别但不支持的编码在结果表中说明。文件损坏、选定轨不存在或任一文件没有可读文字时，本批停止，避免交付不完整的结果。
- 单份最多 32 MiB，每批合计不超过 64 MiB，每份读取限时 30 秒。每份允许 12 条字幕轨，每轨最多 5,000 条，合计最多 10,000 条，时间码不超过 12 小时。每块文字数据最多 16 KiB，每条正文最多 8,192 个 UTF-16 码元。每份最多读取 30,000 个选中样本、合计 2 MiB。整批输出不超过 4 MiB。
- 先读本地文件字节，再由同一 Mediabunny 组件识别容器。取消会中止文件读取并放弃整批输出。原片和字幕都不会上传，也不会沿视频内的链接访问外部文件。文件名中的特殊字符会净化，同名输出自动加序号。

### 实现与取舍

调研了 [MP4Box.js](https://github.com/gpac/mp4box.js/)、[matroska-subtitles](https://github.com/mathiasvr/matroska-subtitles) 和 [Shaka Player](https://github.com/shaka-project/shaka-player)。前两项分别针对 MP4 和 Matroska，后者包含完整的流媒体播放框架。现有 [Mediabunny 轨道接口](https://mediabunny.dev/guide/reading-media-files)尚不读取字幕，故保留它做容器识别，针对上表所列形式读取附带的文字与时间，不新增运行时依赖。

MP4 按 [GPAC 的字幕编码说明](https://github.com/gpac/gpac/wiki/Subtitling-with-GPAC)、[样本表说明](https://developer.apple.com/documentation/quicktime-file-format/sample_table_atom)及 [ISO BMFF 分片说明](https://www.w3.org/TR/mse-byte-stream-format-isobmff/)校验父子块范围、样本计数、偏移、时间基准和本地媒体区间。WebM 和 MKV 按 [WebM 规范](https://www.webmproject.org/docs/container/)、[Matroska 字幕映射](https://www.matroska.org/technical/subtitles.html)与 [RFC 9559](https://www.rfc-editor.org/rfc/rfc9559.html)处理可变长整数、轨号、分段时间和显示时长。只使用已读文件的受限视图，不根据容器内的长度字段分配相应大小的数组。

### 提取回归验证

在已有合并测试的开发环境运行

```powershell
node --test tests/mobile-subtitle-extract.test.mjs
$env:SUPER_SLIME_TEST_FILM_ESM = '1'
node --test tests/mobile-subtitle-extract.test.mjs
```

Windows Edge 159.0.4402.78 离线移动视口的 IIFE、分块 ESM 各 15 组通过。使用 FFmpeg 构造双轨及无字幕片段，FFprobe 独立核对时间码与时长。常规与分片 MP4、WebM、MKV 双语文字与 FFmpeg 的逐轨结果一致。分片复用容器中实际存储的时间，封装时若调整了首条字幕时长，导出也会保留这一调整。另验证了 FFmpeg 写入的 MOV [文字样本](https://developer.apple.com/documentation/quicktime-file-format/text_sample_data)中带字体表的 `text` 变体、Mediabunny 写入的 MKV 与 MP4 WebVTT、合并后提取并再次合并的完整流程。

测试还包括中英文和带空格文件名、换行、表情符号、UTF-16 大小端、重名输入、取消、超时、损坏文件、超出父块的子块、异常计数、超大偏移、外部引用、无效编码及不支持的字幕轨。测试确认原件摘要不变、提取未调用音视频编解码器、无网页外部请求、无自动下载。真实 Android 设备的文件选择与保存需在目标系统再确认。
