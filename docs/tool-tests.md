# 逐工具测试索引

按工具 ID 合并两个平台的代表用例。点击文件名查看实际断言。[测试名称原表](tool-tests.json)保存完整标题。多个工具可以共用一组测试。同一项测试也可能覆盖多条路径。

安卓条目以移动视口 Edge、浏览器接口或原生桥模拟为主，未包含真机安装。窗口操作只针对专用测试窗口。请参阅[功能限制](coverage.md)、[真实运行记录](../TEST_REPORT.md)和[真机清单](android-checklist.md)。

维护时，两端构建后用 `node scripts/test-evidence.mjs` 核对标题和工具 ID。将两端完整 Node spec 日志依次传给 `node scripts/test-evidence.mjs --logs <Windows 日志> <Android 日志>` 可校验本轮是否全部通过。新工具请在原表登记测试，再用 `--write` 更新本页。

## PDF

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| PDF 与图片 OCR · `pdf.ocr` | [pdf-documents.test.ts](../tests/pdf-documents.test.ts)　用 Tesseract 批量识别 PDF 和图片，核对英文结果、可检索 PDF 回读、简体中文模型及缺失语言包反馈。 | [mobile-ocr.test.mjs](../tests/mobile-ocr.test.mjs)　离线 Edge 使用真实中英文识别组件，核对照片批量文本和扫描 PDF 指定页序及空页标记。 |
| PDF 合并 · `pdf.merge` | [pdf.test.ts](../tests/pdf.test.ts)　按各页独特宽度核对合并后的页面顺序，拒绝单文件和无效 PDF。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 合并与拆分实际 PDF，回读页序、批次、自定义分组和重名副本。 |
| PDF 拆分 · `pdf.split` | [pdf.test.ts](../tests/pdf.test.ts)　回读批量固定页数拆分及自定义页组，按页宽核对顺序和数量。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 合并与拆分实际 PDF，回读页序、批次、自定义分组和重名副本。 |
| PDF 提取与重排 · `pdf.extract` | [pdf.test.ts](../tests/pdf.test.ts)　验证重排和重复提取、删除后的保留页、中文页码表达式及禁止全部删除。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 回读提取重排、删除和旋转后的页面，核对逆序、重复页、奇偶页和裁切框。 |
| PDF 删除页面 · `pdf.delete` | [pdf.test.ts](../tests/pdf.test.ts)　验证重排和重复提取、删除后的保留页、中文页码表达式及禁止全部删除。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 回读提取重排、删除和旋转后的页面，核对逆序、重复页、奇偶页和裁切框。 |
| PDF 旋转 · `pdf.rotate` | [pdf.test.ts](../tests/pdf.test.ts)　回读多份输出中每页的相对旋转角度，确认重复选页只旋转一次且保留裁切框。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 回读提取重排、删除和旋转后的页面，核对逆序、重复页、奇偶页和裁切框。 |
| PDF 转图片 · `pdf.toImages` | [pdf.test.ts](../tests/pdf.test.ts)　回读多格式图片的裁切尺寸和旋转结果，检查连续渲染时没有前页残留。 | [mobile-pdf-reader.test.mjs](../tests/mobile-pdf-reader.test.mjs)　离线 Edge 将 PDF 渲染为 PNG、JPEG、WebP，核对旋转、分辨率、内嵌图像、图形和文字。 |
| PDF 提取图片 · `pdf.images` | [pdf.test.ts](../tests/pdf.test.ts)　按顺序将多图嵌入 PDF，提取后逐像素比较透明图并核对 JPEG 宽度，拒绝无位图页面。 | [mobile-pdf-reader.test.mjs](../tests/mobile-pdf-reader.test.mjs)　离线 Edge 从 PDF 提取 RGB、透明、JPEG、单色和内联图，核对像素及重复引用。 |
| PDF 提取文字 · `pdf.text` | [pdf.test.ts](../tests/pdf.test.ts)　给旋转和裁切页加中文水印与页码，按指定顺序提取正文核对内容，并检查平铺水印的像素范围。 | [mobile-pdf-reader.test.mjs](../tests/mobile-pdf-reader.test.mjs)　离线 Edge 按指定页序批量导出 UTF-8 文本，核对重复页、分页符和无文字层提示。 |
| PDF 文字对比 · `pdf.compare` | [pdf.test.ts](../tests/pdf.test.ts)　比较相同及不同 PDF 的文本增删，拒绝文件数量错误。 | [mobile-pdf-reader.test.mjs](../tests/mobile-pdf-reader.test.mjs)　离线 Edge 对比选定 PDF 页的文字，核对新增、删除行和原始页码。 |
| PDF 视觉对比 · `pdf.visual` | [pdf.test.ts](../tests/pdf.test.ts)　比较渲染像素，回读报告页数、输出宽度、页面尺寸变化和缺页记录。 | [mobile-pdf-reader.test.mjs](../tests/mobile-pdf-reader.test.mjs)　离线 Edge 对比扫描页，核对图像变化、同页、缺页及尺寸不同的 PNG 报告。 |
| 图片转 PDF · `pdf.fromImages` | [pdf.test.ts](../tests/pdf.test.ts)　按顺序将多图嵌入 PDF，提取后逐像素比较透明图并核对 JPEG 宽度，拒绝无位图页面。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 将 PNG、含 EXIF 旋转标记的 JPEG 和两种 WebP 转为 PDF，核对尺寸和透明区域处理。 |
| PDF 压缩 · `pdf.compress` | [pdf.test.ts](../tests/pdf.test.ts)　分别验证结构优化、扫描件栅格化和嵌入照片压缩，检查体积、文字可检索性及图片尺寸。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 验证 PDF 数据流压缩及文字保留，确认变大时可使用与原件逐字节相同的副本。 |
| PDF 添加页码 · `pdf.number` | [pdf.test.ts](../tests/pdf.test.ts)　给旋转和裁切页加中文水印与页码，按指定顺序提取正文核对内容，并检查平铺水印的像素范围。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 在有旋转及裁切框的 PDF 添加页码，核对可搜索的 ASCII 编号和透明中文标签。 |
| PDF 添加水印 · `pdf.watermark` | [pdf.test.ts](../tests/pdf.test.ts)　给旋转和裁切页加中文水印与页码，按指定顺序提取正文核对内容，并检查平铺水印的像素范围。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 核对各旋转方向下六种中文水印位置，另测 Canvas 回退和 ASCII 水印。 |
| PDF 属性查看 · `pdf.info` | [pdf.test.ts](../tests/pdf.test.ts)　批量读取作者，回读修改后的标题与关键词，并检查清空属性及 XMP 后的副本。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 读取、编辑和移除文档级 Info、XMP，核对中文属性及原件未变。 |
| PDF 元数据编辑 · `pdf.metadata` | [pdf.test.ts](../tests/pdf.test.ts)　批量读取作者，回读修改后的标题与关键词，并检查清空属性及 XMP 后的副本。 | [mobile-pdf.test.mjs](../tests/mobile-pdf.test.mjs)　离线 Edge 读取、编辑和移除文档级 Info、XMP，核对中文属性及原件未变。 |

## 图片

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| SVG 转图片 · `image.svg` | [media-image.test.ts](../tests/media-image.test.ts)　核对 SVG 渲染尺寸、纯色与内部渐变像素，拒绝外部引用。 | [mobile-animated.test.mjs](../tests/mobile-animated.test.mjs)　离线 Edge 回读批量 PNG、WebP 的尺寸、透明度及样式，确认不执行脚本或加载外部资源。 |
| 图片制作 GIF · `image.gif` | [media-image.test.ts](../tests/media-image.test.ts)　按像素核对拼接顺序和留白，回读 GIF 帧数、帧高、延迟和末帧颜色。 | [mobile-animated.test.mjs](../tests/mobile-animated.test.mjs)　离线 Edge 编码多帧图片，解包检查顺序、留白、帧延时和循环次数。 |
| 智能抠图 · `image.cutout` | [matte.test.ts](../tests/matte.test.ts)　在满足条件的 Windows 环境中用本机模型批量处理合成圆形，核对透明度、指定底色与进程退出，检查缺失及损坏模型。 | [mobile-cutout.test.mjs](../tests/mobile-cutout.test.mjs)　离线 Edge 运行真实 U²-NetP 推理，核对透明区域、批内复用及取消后释放资源。 |
| 图片格式转换 · `image.convert` | [media-image.test.ts](../tests/media-image.test.ts)　批量转换后重新解码，核对目标格式、尺寸、像素颜色及同名保护。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 回读多种图像格式，核对透明度、动画首帧及同名副本。 |
| 图片压缩 · `image.compress` | [media-image.test.ts](../tests/media-image.test.ts)　验证最长边限制和小图不放大，顺序执行缩放、转换、压缩与水印并核对实际像素。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对压缩后的尺寸、体积提示、缩放留白和裁剪区域，并用像素检查旋转与镜像。 |
| 图片缩放 · `image.resize` | [media-image.test.ts](../tests/media-image.test.ts)　验证等比缩放与补边、偏移裁切、方向纠正及旋转尺寸，检查越界和取消。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对压缩后的尺寸、体积提示、缩放留白和裁剪区域，并用像素检查旋转与镜像。 |
| 图片裁剪 · `image.crop` | [media-image.test.ts](../tests/media-image.test.ts)　验证等比缩放与补边、偏移裁切、方向纠正及旋转尺寸，检查越界和取消。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对压缩后的尺寸、体积提示、缩放留白和裁剪区域，并用像素检查旋转与镜像。 |
| 图片旋转与翻转 · `image.rotate` | [media-image.test.ts](../tests/media-image.test.ts)　验证等比缩放与补边、偏移裁切、方向纠正及旋转尺寸，检查越界和取消。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对压缩后的尺寸、体积提示、缩放留白和裁剪区域，并用像素检查旋转与镜像。 |
| 图片拼接 · `image.join` | [media-image.test.ts](../tests/media-image.test.ts)　按像素核对拼接顺序和留白，回读 GIF 帧数、帧高、延迟和末帧颜色。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对拼接方向与间距、中文水印像素及纯色抠除后的透明区域。 |
| 图片水印 · `image.watermark` | [media-image.test.ts](../tests/media-image.test.ts)　验证最长边限制和小图不放大，顺序执行缩放、转换、压缩与水印并核对实际像素。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对拼接方向与间距、中文水印像素及纯色抠除后的透明区域。 |
| 纯色背景移除 · `image.remove-bg` | [media-image.test.ts](../tests/media-image.test.ts)　抽查目标色、非目标色和半透明像素在抠除背景后的透明度。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对拼接方向与间距、中文水印像素及纯色抠除后的透明区域。 |
| 清除图片元数据 · `image.clean` | [media-image.test.ts](../tests/media-image.test.ts)　读取 EXIF 作者，清除后核对 EXIF、XMP 和方向字段及实际尺寸。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对 EXIF 方向、默认隐藏和显式查看 GPS，回读清除元数据的副本。 |
| 图片信息与 EXIF · `image.exif` | [media-image.test.ts](../tests/media-image.test.ts)　读取 EXIF 作者，清除后核对 EXIF、XMP 和方向字段及实际尺寸。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对 EXIF 方向、默认隐藏和显式查看 GPS，回读清除元数据的副本。 |
| 图片取色 · `image.palette` | [media-image.test.ts](../tests/media-image.test.ts)　检查红蓝色值、相同像素匹配率、差异预览和元数据不同的重复图片分组。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对主色、指定像素及透明度，对照同图和异图的相似度与重复分组。 |
| 图片相似度对比 · `image.compare` | [media-image.test.ts](../tests/media-image.test.ts)　检查红蓝色值、相同像素匹配率、差异预览和元数据不同的重复图片分组。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对主色、指定像素及透明度，对照同图和异图的相似度与重复分组。 |
| 重复图片查找 · `image.duplicates` | [media-image.test.ts](../tests/media-image.test.ts)　检查红蓝色值、相同像素匹配率、差异预览和元数据不同的重复图片分组。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 核对主色、指定像素及透明度，对照同图和异图的相似度与重复分组。 |
| 二维码生成 · `image.qrcode` | [media-image.test.ts](../tests/media-image.test.ts)　生成并回读中文和表情二维码，验证 SVG 经栅格化后识别、逐行批量和未识别提示。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 批量生成二维码，识别 PNG 中的中文和表情，另核对 SVG 输出与识别失败。 |
| 二维码识别 · `image.scan` | [media-image.test.ts](../tests/media-image.test.ts)　生成并回读中文和表情二维码，验证 SVG 经栅格化后识别、逐行批量和未识别提示。 | [mobile-media.test.mjs](../tests/mobile-media.test.mjs)　离线 Edge 批量生成二维码，识别 PNG 中的中文和表情，另核对 SVG 输出与识别失败。 |

## 视频

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| 视频转 GIF · `video.gif` | [media-av.test.ts](../tests/media-av.test.ts)　核对单帧颜色、按间隔提取的 JPEG 数量及 GIF 宽度、帧数和总时长。 | [mobile-animated.test.mjs](../tests/mobile-animated.test.mjs)　离线 Edge 用本地短片生成 GIF，回读时长、截取范围、帧数和首尾颜色。 |
| 视频提取音频 · `video.audio` | [media-av.test.ts](../tests/media-av.test.ts)　核对提取的单声道 WAV 与六种音频格式的解码、时长和音量，拒绝无音轨视频。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 从视频提取静音 Opus 音轨，核对片段并验证无音轨时的提示。 |
| 视频抽帧 · `video.frame` | [media-av.test.ts](../tests/media-av.test.ts)　核对单帧颜色、按间隔提取的 JPEG 数量及 GIF 宽度、帧数和总时长。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 按时间点及间隔抽取视频帧，回读 PNG 像素和时间命名。 |
| 视频参数分析 · `video.info` | [media-av.test.ts](../tests/media-av.test.ts)　实际读取音视频样本，核对轨道数、编码、分辨率、帧率、时长、采样率和声道。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 读取本地音视频文件，核对文件名、时长、WAV 参数和画面分辨率。 |
| 视频格式转换 · `video.convert` | [media-av.test.ts](../tests/media-av.test.ts)　回读四种视频容器的编解码信息、时长和画面颜色，检查批量压缩与无音轨保留。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 互转 H.264/AAC 与 VP9/Opus，回读画面和音轨，另测 MOV 和 MKV 输入。 |
| 视频合并 · `video.merge` | [media-av.test.ts](../tests/media-av.test.ts)　合并不同分辨率的视频并检查时长、画面顺序、缺音轨片段补静音和主动静音。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 拼接编码兼容的 MP4 或 WebM，回读顺序、接缝和音轨并拒绝不兼容组合。 |
| 视频压缩 · `video.compress` | [media-av.test.ts](../tests/media-av.test.ts)　回读四种视频容器的编解码信息、时长和画面颜色，检查批量压缩与无音轨保留。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 处理高码率样本，确认体积缩小、最长边符合限制并保留声音。 |
| 视频裁剪片段 · `video.trim` | [media-av.test.ts](../tests/media-av.test.ts)　验证截取时长、画面裁切和缩放尺寸，拒绝越界参数并核对缩放任务取消时 FFmpeg 退出。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 从非关键帧处裁剪并测试片尾截断，回读时长和中心色块。 |
| 视频倍速 · `video.speed` | [media-av.test.ts](../tests/media-av.test.ts)　回读两倍速视频的音量和时长，以及无音轨视频半速处理后的时长。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 核对五档速度的画面、时长、声道及随速度变化的音调，检查慢放连续性。 |
| 视频分辨率调整 · `video.resize` | [media-av.test.ts](../tests/media-av.test.ts)　验证截取时长、画面裁切和缩放尺寸，拒绝越界参数并核对缩放任务取消时 FFmpeg 退出。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 回读等比缩放、留边、铺满和拉伸的尺寸及画面，并核对无声输入。 |
| 视频画面裁切 · `video.crop` | [media-av.test.ts](../tests/media-av.test.ts)　验证截取时长、画面裁切和缩放尺寸，拒绝越界参数并核对缩放任务取消时 FFmpeg 退出。 | [mobile-film.test.mjs](../tests/mobile-film.test.mjs)　离线 Edge 检查居中、自选坐标及竖拍画面裁切后的尺寸与像素颜色。 |
| 视频语音转字幕 · `video.transcribe` | [media-av.test.ts](../tests/media-av.test.ts)　用本机合成语音与真实模型核对英文音频文本、视频 SRT 和中文音频 WebVTT 及时间轴。 | [mobile-speech.test.mjs](../tests/mobile-speech.test.mjs)　离线 Edge 转写自制 MP4 和 WebM 短片，核对中英文关键词并回读 SRT 与 VTT 时间轴。 |
| 视频提取字幕 · `video.subtitle-extract` | [media-av.test.ts](../tests/media-av.test.ts)　检查软字幕封装后的编码，回读 SRT、VTT、ASS 的字幕文字并核对 SRT 时间轴和 VTT 文件头。 | [mobile-subtitle-extract.test.mjs](../tests/mobile-subtitle-extract.test.mjs)　离线 Edge 从 WebM、双轨 MP4 及 MKV 提取文字字幕，对照 FFmpeg 检查选轨、换行与时间码。 |
| 视频合并字幕 · `video.subtitle-add` | [media-av.test.ts](../tests/media-av.test.ts)　检查软字幕封装后的编码，回读 SRT、VTT、ASS 的字幕文字并核对 SRT 时间轴和 VTT 文件头。 | [mobile-subtitles.test.mjs](../tests/mobile-subtitles.test.mjs)　离线 Edge 将 VTT 或 SRT 封入 WebM，核对软字幕内容、毫秒时间码和原音视频编码。 |

## 音频

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| 音频格式转换 · `audio.convert` | [media-av.test.ts](../tests/media-av.test.ts)　核对提取的单声道 WAV 与六种音频格式的解码、时长和音量，拒绝无音轨视频。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 回读批量 WAV 副本的采样率和声道，核实重名处理。 |
| 音频裁剪 · `audio.trim` | [media-av.test.ts](../tests/media-av.test.ts)　核对音频截取及拼接时长、采样率和声道，用两段音量差确认顺序。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 校验裁剪后的 WAV 采样位置、持续时间和截到片尾的结果。 |
| 音频合并 · `audio.merge` | [media-av.test.ts](../tests/media-av.test.ts)　核对音频截取及拼接时长、采样率和声道，用两段音量差确认顺序。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 合并采样率和声道不同的录音，检查拼接顺序和持续时间。 |
| 音量调整 · `audio.volume` | [media-av.test.ts](../tests/media-av.test.ts)　批量降低音量并对照预期振幅比，实测白噪声处理后的衰减与时长。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 核对增益后的采样幅值、峰值限制和削波提示。 |
| 音频信息 · `audio.info` | [media-av.test.ts](../tests/media-av.test.ts)　实际读取音视频样本，核对轨道数、编码、分辨率、帧率、时长、采样率和声道。 | [mobile-av.test.mjs](../tests/mobile-av.test.mjs)　离线 Edge 读取本地音视频文件，核对文件名、时长、WAV 参数和画面分辨率。 |
| 音频降噪 · `audio.denoise` | [media-av.test.ts](../tests/media-av.test.ts)　批量降低音量并对照预期振幅比，实测白噪声处理后的衰减与时长。 | [mobile-denoise.test.mjs](../tests/mobile-denoise.test.mjs)　离线 Edge 对语音加噪后验证底噪衰减、语音相关性及 48 kHz 单声道 WAV 采样长度。 |
| 音频转文字 · `audio.transcribe` | [media-av.test.ts](../tests/media-av.test.ts)　用本机合成语音与真实模型核对英文音频文本、视频 SRT 和中文音频 WebVTT 及时间轴。 | [mobile-speech.test.mjs](../tests/mobile-speech.test.mjs)　离线 Edge 用合成中英文语音运行本地模型，核对 TXT 关键词及 WebVTT 时间轴。 |

## 文档

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| Markdown 编辑器 · `document.markdown` | [desk-documents.test.ts](../tests/desk-documents.test.ts)　核对源文本原样返回，并用 Markdown 解析器检查表格和粗体输出。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 返回 Markdown 后用 marked 核对表格和粗体，并检查中文、表情及换行的差异和统计。 |
| 文本差异比较 · `document.diff` | [desk-documents.test.ts](../tests/desk-documents.test.ts)　核对行级和字符级增删、表情完整性及换行和空白归一化。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 返回 Markdown 后用 marked 核对表格和粗体，并检查中文、表情及换行的差异和统计。 |
| 文本编码转换 · `document.encoding` | [desk-documents.test.ts](../tests/desk-documents.test.ts)　批量读取混合编码并校验原件，逐字节检查八种目标编码及回读，拒绝编码冲突和超限文件。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 对八种输入编码、四种 Unicode 输出和混合批次逐字节核对 BOM 与内容。 |
| 批量查找替换 · `document.replace` | [desk-documents.test.ts](../tests/desk-documents.test.ts)　验证按字面量批量替换与删除、BOM 和换行保留、同名副本隔离及输出膨胀限制。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 核对批量字面替换、删除、大小写处理、换行和同名副本。 |
| 字数统计 · `document.count` | [desk-documents.test.ts](../tests/desk-documents.test.ts)　对照原文检查汉字、拉丁词、Unicode 码点、行数与 UTF-8 字节数。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 返回 Markdown 后用 marked 核对表格和粗体，并检查中文、表情及换行的差异和统计。 |
| 文档格式转换 · `document.convert` | [pdf-documents.test.ts](../tests/pdf-documents.test.ts)　验证 Markdown 与 HTML 转 Word、网页及 PDF 时的标题、表格、插图保留、远程内容过滤和长文分页。 | [mobile-documents.test.mjs](../tests/mobile-documents.test.mjs)　离线 Edge 回读 Markdown、HTML、TXT、DOCX 间 16 种组合，另独立渲染四种输入生成的无文字层 PDF。 |
| 文档提取正文 · `document.extract` | [pdf-documents.test.ts](../tests/pdf-documents.test.ts)　批量提取 GB18030、UTF-16、Markdown 与网页文本，检查中文内容、脚本过滤和无效 DOCX 拒绝。 | [mobile-documents.test.mjs](../tests/mobile-documents.test.mjs)　离线 Edge 读取 Node 生成的 DOCX，核对标题、列表、表格、链接文字和修订正文的取舍。 |
| Pandoc 文档转换 · `document.pandoc` | [pdf-documents.test.ts](../tests/pdf-documents.test.ts)　调用本机 Pandoc 导出八种格式并转回文本检查中英文内容，缺少组件时验证错误提示。 | — |

## 文件

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| 文件完整性校验 · `file.hash` | [files.test.ts](../tests/files.test.ts)　核对重复组与多算法摘要，对照预期摘要的一致和不一致结果，并检查取消与缺失文件。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 对照 SHA-256，核对空文件、不同内容及内容相同的异名文件分组。 |
| 重复文件查找 · `file.duplicates` | [files.test.ts](../tests/files.test.ts)　核对重复组与多算法摘要，对照预期摘要的一致和不一致结果，并检查取消与缺失文件。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 对照 SHA-256，核对空文件、不同内容及内容相同的异名文件分组。 |
| ZIP 压缩 · `file.zip` | [files.test.ts](../tests/files.test.ts)　核对目录、二进制和空文件往返，验证批量解压、体积限制以及损坏归档拒绝。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 以三种模式压缩，独立解包核对中文、空格、重名及空文件。 |
| ZIP 解压 · `file.unzip` | [files.test.ts](../tests/files.test.ts)　核对目录、二进制和空文件往返，验证批量解压、体积限制以及损坏归档拒绝。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 回读存储及 Deflate 压缩包，验证中文文件名、路径限制、展开上限和 CRC。 |
| 文件分割 · `file.split` | [files.test.ts](../tests/files.test.ts)　逐字节验证乱序分片还原与原始拼接，检查缺片、重复、异常大小和中途取消清理。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 分片后按逆序输入再合并，逐字节核对还原结果并验证缺片提示。 |
| 文件合并 · `file.merge` | [files.test.ts](../tests/files.test.ts)　逐字节验证乱序分片还原与原始拼接，检查缺片、重复、异常大小和中途取消清理。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 分片后按逆序输入再合并，逐字节核对还原结果并验证缺片提示。 |
| 批量重命名 · `file.rename` | [files.test.ts](../tests/files.test.ts)　验证编号模板预览、同名副本自动避让、原件保留和非法名称拒绝。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 核对重命名序号、扩展名、同名保护，并比较副本与原文件哈希。 |
| 全文搜索 · `file.grep` | [files.test.ts](../tests/files.test.ts)　在中文目录验证内置文件名和全文搜索、无引擎处理，并实际调用 fd 与 ripgrep 核对命中和数量限制。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 对不同编码和混合换行文件核对字面搜索、大小写、摘要及结果上限。 |
| 大文件分析 · `file.large` | [files.test.ts](../tests/files.test.ts)　核对名称与短文本相似度排名、目录树层级与链接跳过、大文件筛选和目录字节汇总。 | [mobile-folder.test.mjs](../tests/mobile-folder.test.mjs)　离线 Edge 核对手选文件与模拟 Android 目录的大文件分组、大小占比、排序和取消重试。 |
| 文件夹空间分析 · `file.space` | [files.test.ts](../tests/files.test.ts)　核对名称与短文本相似度排名、目录树层级与链接跳过、大文件筛选和目录字节汇总。 | [mobile-folder.test.mjs](../tests/mobile-folder.test.mjs)　离线 Edge 模拟 Android 目录授权回调，核对根目录和子目录空间统计，另按 ZIP 标称大小汇总。 |
| 目录树生成 · `file.tree` | [files.test.ts](../tests/files.test.ts)　核对名称与短文本相似度排名、目录树层级与链接跳过、大文件筛选和目录字节汇总。 | [mobile-folder.test.mjs](../tests/mobile-folder.test.mjs)　离线 Edge 模拟 Android 目录结果，核对中文层级、零字节与未知大小、仅目录选项及截断提示。 |
| 快速文件搜索 · `file.search` | [files.test.ts](../tests/files.test.ts)　在中文目录验证内置文件名和全文搜索、无引擎处理，并实际调用 fd 与 ripgrep 核对命中和数量限制。 | [mobile-folder.test.mjs](../tests/mobile-folder.test.mjs)　离线 Edge 模拟 Android 目录搜索，核对同名路径、大小筛选、窄屏 CSV 回读及切换到手选文件。 |
| 相似文件查找 · `file.similar` | [files.test.ts](../tests/files.test.ts)　核对名称与短文本相似度排名、目录树层级与链接跳过、大文件筛选和目录字节汇总。 | [mobile-organize.test.mjs](../tests/mobile-organize.test.mjs)　离线 Edge 以主文件名和短文本核对相似度阈值、参考文件及中文多编码比较。 |
| 文件分类整理 · `file.classify` | [files.test.ts](../tests/files.test.ts)　回读同名分类副本，核对扩展名及月份分类预览。 | [mobile-organize.test.mjs](../tests/mobile-organize.test.mjs)　离线 Edge 按类型、扩展名或月份分类，使用 yauzl 和应用自身解包核实文件及名称。 |

## 开发者

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| JSON 格式化 · `dev.json` | [desk-formats.test.ts](../tests/desk-formats.test.ts)　递归排序并保留大整数、指数及负零的原始写法，核对缩进和错误行号。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 验证 JSON 数字原文、递归键排序和无效输入提示。 |
| 数据格式转换 · `dev.convert` | [desk-formats.test.ts](../tests/desk-formats.test.ts)　逐一回读 JSON、JSON Lines、YAML、XML 和 CSV 的 25 种转换，核对精度限制及 CSV 公式文本处理。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 执行 JSON、YAML、XML、CSV 和 JSON Lines 共 25 种组合，回读中文及前导零。 |
| 正则表达式测试 · `dev.regex` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　核对匹配标志、捕获组、UTF-16 位置、空匹配和 2000 项展示上限。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 独立线程核对捕获组、UTF-16 位置、结果上限、取消和超时。 |
| 时间戳转换 · `dev.timestamp` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　核对时区偏移、Unix 秒和毫秒、负时间戳及非法日期。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 核对秒、毫秒、时区偏移、负时间戳及闰日异常。 |
| Base64 编解码 · `dev.base64` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　往返验证带 BOM 的中文、空白与 URL 安全编码，拒绝畸形编码及无效 UTF-8。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 将标准及 URL 安全 Base64 与 Node 编码对照，回读 Unicode 和 BOM。 |
| URL 编解码 · `dev.url` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　核对完整网址和参数两种模式的保留字符以及错误转义。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 验证完整网址和部分网址的编码差异，以及 Unicode 码元和码点往返。 |
| Unicode 转换 · `dev.unicode` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　验证中文和表情的码点及代理对转义，拒绝不完整代理对与超界码点。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 验证完整网址和部分网址的编码差异，以及 Unicode 码元和码点往返。 |
| 颜色转换 · `dev.color` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　核对 HEX、RGB、HSL 和透明度转换，并回读命名色的 HWB 和 OKLCH 表示。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 校验命名颜色、HWB、OKLCH、透明度与输入错误。 |
| SQL 格式化 · `dev.sql` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　验证十种 SQL 方言的关键字大小写和字符串保留，拒绝超长和错误语句。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 验证十种 SQL 方言、字符串保留和可缓存浏览器版本的格式化结果。 |
| UUID 生成 · `dev.uuid` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　核对 5000 个 UUID 的格式、版本和样本唯一性，检查大写紧凑格式与数量限制。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 检查 5000 个 UUID v4 的格式和唯一性，逐一验证 2 至 36 进制的有符号大整数转换。 |
| 进制转换 · `dev.radix` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　将有符号大整数在 2 至 36 进制间转换，校验前缀与非法数位。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 检查 5000 个 UUID v4 的格式和唯一性，逐一验证 2 至 36 进制的有符号大整数转换。 |
| Markdown 表格 · `dev.table` | [desk-formats.test.ts](../tests/desk-formats.test.ts)　把含竖线、换行与 HTML 的表格转为 Markdown，再渲染并核对单元格转义。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 生成 Markdown 表格并独立解析，确认竖线、多行单元格及 HTML 转义。 |
| 文本行整理 · `dev.lines` | [desk-tools.test.ts](../tests/desk-tools.test.ts)　验证去空白、稳定去重、自然排序和换行转换，拒绝超过 20 万行的输入。 | [mobile-desk.test.mjs](../tests/mobile-desk.test.mjs)　离线 Edge 核对自然排序、去重、空白和换行处理，验证大文本取消后可重试。 |

## 系统

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| 剪贴板工具 · `system.clipboard` | [extras.test.ts](../tests/extras.test.ts)　只验证传入文本的清理、引用、合并与大小写转换，未读写系统剪贴板。 | [mobile-files.test.mjs](../tests/mobile-files.test.mjs)　离线 Edge 验证用户输入文本的断行、空白、大小写和引用整理，不涉及系统剪贴板读写。 |
| 硬件与系统信息 · `system.info` | [files-system.test.ts](../tests/files-system.test.ts)　在 Windows 查询处理器、显卡、可用内存和磁盘，核对盘符及使用率格式。 | [mobile-device.test.mjs](../tests/mobile-device.test.mjs)　离线 Edge 模拟 Android 系统与存储快照，检查异常字段和导出 JSON 范围，并回读浏览器公开数据。 |
| 磁盘空间 · `system.disks` | [files-system.test.ts](../tests/files-system.test.ts)　在 Windows 查询处理器、显卡、可用内存和磁盘，核对盘符及使用率格式。 | [mobile-device.test.mjs](../tests/mobile-device.test.mjs)　离线 Edge 模拟 Android 系统与存储快照，检查异常字段和导出 JSON 范围，并回读浏览器公开数据。 |
| 导出系统配置 · `system.export` | [files-system.test.ts](../tests/files-system.test.ts)　回读系统报告，核对系统版本、处理器、内存和卷信息，排查指定身份字段。 | [mobile-device.test.mjs](../tests/mobile-device.test.mjs)　离线 Edge 模拟 Android 系统与存储快照，检查异常字段和导出 JSON 范围，并回读浏览器公开数据。 |
| 系统资源监控 · `system.monitor` | [extras.test.ts](../tests/extras.test.ts)　检查实际内存和处理器采样值及百分比范围，未覆盖界面连续刷新。 | [mobile-monitor.test.mjs](../tests/mobile-monitor.test.mjs)　离线 Edge 模拟 Android 前台采样，核对内存、可用空间、宿主进程 CPU 和 CSV，验证失焦及离页停采。 |
| 已安装软件清单 · `system.software` | [files-system.test.ts](../tests/files-system.test.ts)　核对 Windows 软件登记范围及启动项来源，检查输出列不含命令行。 | — |
| 自启动项目 · `system.startup` | [files-system.test.ts](../tests/files-system.test.ts)　核对 Windows 软件登记范围及启动项来源，检查输出列不含命令行。 | — |
| 环境变量查看 · `system.env` | [files-system.test.ts](../tests/files-system.test.ts)　用构造数据检查敏感值隐藏规则，再核对实际环境中名称含 path 的值均被隐藏。 | — |
| 窗口管理 · `system.windows` | [files-system.test.ts](../tests/files-system.test.ts)　检查目标和确认条件，只对测试创建的窗口验证贴靠、居中、最大化、还原和最小化。 | — |

## 科研与数据

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| BibTeX 文献整理 · `science.bibtex` | [science-references.test.ts](../tests/science-references.test.ts)　核对 BibTeX 中文字段、排序、筛选、按 DOI 去重及 JSON 回读，确认解析期间没有请求。 | [mobile-bibtex.test.mjs](../tests/mobile-bibtex.test.mjs)　离线 Edge 核对 BibTeX 嵌套字段、关键词、引用键去重与排序。 |
| 合并文献库 · `science.bibliography` | [science-references.test.ts](../tests/science-references.test.ts)　从含中文和空格的路径合并多个文献库，核对重复引用键、筛选、内容回读与原件保留。 | [mobile-bibtex.test.mjs](../tests/mobile-bibtex.test.mjs)　离线 Edge 合并带中文文件名的文献库，回读 CSL JSON 并验证合并数量上限。 |
| DOI 文献查询 · `science.doi` | [science-references.test.ts](../tests/science-references.test.ts)　拦截请求检查确认条件、单个 DOI、限流与错误处理，另用主动启用的联网用例核对 Crossref 公开样本。 | [mobile-doi.test.mjs](../tests/mobile-doi.test.mjs)　Node 直接执行手机 TypeScript 插件，模拟 Android 查询回调，核对本地校验、文献字段和取消，不访问在线服务。 |
| 科学计算器 · `science.calculator` | [science-calculation.test.ts](../tests/science-calculation.test.ts)　逐项核对算术、阶乘、对数和角度制结果，检查定义域和计算量限制。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 核对逐行计算、实数范围、角度模式和表达式长度限制。 |
| 单位换算 · `science.unit` | [science-calculation.test.ts](../tests/science-calculation.test.ts)　遍历 12 类单位的目标预设并检查有限结果，对照温度、速度和二进制存储换算值。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 核对温度、存储和速度单位转换，覆盖批量输入和隐藏选项。 |
| 函数绘图 · `science.plot` | [science-calculation.test.ts](../tests/science-calculation.test.ts)　验证多条曲线的采样坐标、角度、端点和无效函数处理，未验证屏幕渲染。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 检查函数采样后的曲线坐标、端点及未定义值处理。 |
| LaTeX 公式预览 · `science.latex` | [science-calculation.test.ts](../tests/science-calculation.test.ts)　检查离线公式的分隔符处理和 KaTeX、MathML、SVG 标记，拒绝无效语法与外部引用。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 加载本地 KaTeX，核对公式和文本结果，并拒绝语法错误、链接及自定义宏。 |
| 数据表预览 · `science.preview` | [science-data.test.ts](../tests/science-data.test.ts)　预览 CSV、TSV、XLSX 和 JSON，核对分页、中文编码、日期、公式缓存与大整数，拒绝损坏或超限表格。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 核对多编码 CSV 分页与多工作表 XLSX 的日期、缓存公式及富文本。 |
| 数据清洗 · `science.clean` | [science-data.test.ts](../tests/science-data.test.ts)　回读清洗后的 JSON 和 CSV，核对去空、按列去重、缺值填充、数字推断和顺序。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 核对 CSV 和 XLSX 清洗后的空行、去重、补空及含前导零的编号。 |
| 表格格式转换 · `science.convert` | [science-data.test.ts](../tests/science-data.test.ts)　批量转换并回读 CSV、TSV、JSON 及 XLSX，检查编号、同名副本及公式文本处理。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 回读批量 JSON 与 CSV、TSV 的公式防护，用 ExcelJS 独立读取生成的 XLSX。 |
| 描述性统计 · `science.stats` | [science-data.test.ts](../tests/science-data.test.ts)　对照样本与总体标准差、分位数和缺失值计数，核对跨文件批量统计。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 核对跨文件样本与总体统计，检查有效数量、缺失值和非数字处理。 |
| 表格生成图表 · `science.chart` | [science-data.test.ts](../tests/science-data.test.ts)　检查柱状、折线和散点图的数据序列、行范围与缺值处理，未验证屏幕渲染。 | [mobile-science.test.mjs](../tests/mobile-science.test.mjs)　离线 Edge 核对柱状图、折线图和散点图的数据系列、横轴及缺失值处理，含指定 XLSX 工作表。 |

## 其他

| 名称与 ID | Windows | Android |
| --- | --- | --- |
| 随机抽取与分组 · `other.draw` | [extras.test.ts](../tests/extras.test.ts)　核对抽签去重、打乱前后人数、分组人数和越界拒绝。 | [mobile-extras.test.mjs](../tests/mobile-extras.test.mjs)　离线 Edge 检查抽取十万行名单、唯一成员、均衡分组，以及打乱时保留重复项。 |
| 日期计算 · `other.dates` | [extras.test.ts](../tests/extras.test.ts)　核对跨闰日与周末的日期差、正负天数偏移和非法日期。 | [mobile-extras.test.mjs](../tests/mobile-extras.test.mjs)　离线 Edge 以纽约时区核对闰日、夏令时前后正逆日期差、工作日数和日期越界处理。 |
