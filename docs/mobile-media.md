# super-slime 手机端图片与二维码

下表列出「工具 → 图片」中的 15 项工具。另见[智能抠图](mobile-cutout.md)、[SVG 转图片和图片制作 GIF](mobile-animations.md)。图片在本机处理，无需相机或扫描相册。导出生成副本，选择保存位置后才写入，原件保留。

首次选图后，「图片信息与 EXIF」会自动获取 exifr，「二维码识别」会自动获取 jsQR。组件通过校验后可断网复用。生成二维码无需联网。

## 常用操作

| 目标 | 选择的工具 | 使用要点 |
| --- | --- | --- |
| 缩小照片 | 图片压缩 `image.compress` | 默认最长边 1920 像素，质量 80。原件已高度压缩时副本可能更大，可查看输出体积。 |
| 更改文件格式 | 图片格式转换 `image.convert` | 支持导出 JPEG、PNG、WebP。透明处转 JPEG 会补白。如浏览器不支持 WebP 编码，会提示改用 PNG 或 JPEG。 |
| 改尺寸与方向 | 图片缩放 `image.resize`、图片裁剪 `image.crop`、图片旋转与翻转 `image.rotate` | 宽或高填 0 可等比缩放。裁剪宽高都填 0 会截取最大方图。可设置左右镜像、上下翻转或 90° 步进旋转。 |
| 合成长图 | 图片拼接 `image.join` | 选 2 到 8 张图片。可以从上往下或从左往右拼接。统一尺寸填 0 时自动缩至可用范围。 |
| 添加署名 | 图片水印 `image.watermark` | 选择文字、位置、字号、颜色和不透明度。使用本机字体，最多 128 个 UTF-16 代码单元。 |
| 纯色抠图 | 纯色背景移除 `image.remove-bg` | 选择白底或绿幕等背景颜色，按需降低容差或柔化边缘。主体中相近的颜色也会透明，可改用「智能抠图」。 |
| 分享前检查隐私 | 图片信息与 EXIF `image.exif`、清除图片元数据 `image.clean` | GPS 默认隐藏，主动勾选才显示。清理会按显示方向重新编码，副本不复制原始 EXIF，无法去掉画面中直接可见的信息。 |
| 查看颜色 | 图片取色 `image.palette` | 主色板按缩略图中的 RGB 颜色分组估算，以白色合成透明处。按坐标取色从左上角 (0, 0) 开始，保留不透明度。 |
| 比较图片 | 图片相似度对比 `image.compare`、重复图片查找 `image.duplicates` | 相似度比较缩略图，红色表示差异像素。查重按文件字节逐段比对，元数据不同的图片视为不同文件。只显示结果，不删除原件。 |
| 二维码 | 二维码生成 `image.qrcode`、二维码识别 `image.scan` | 支持中文、表情与多行文字。可每行生成一张 PNG 或 SVG，每批最多 32 张。识别仅处理位图，每张读取一个码，不会自动访问其中的链接。 |

## 设备与内存

- 输入支持 JPEG（含 JPG、JFIF）、PNG、WebP、GIF。动图仅处理首帧。单图最多 20 MB、2400 万像素，单边不超过 8192 像素。常规批量最多 12 张，共 64 MB。拼接最多 8 张，相似度对比需 2 张。
- 输出画布最多 1280 万像素，单边不超过 8192 像素。每批导出总大小最多 32 MB。大照片可先用压缩或缩放工具调整最长边，再进行编辑。设备可用内存较低时浏览器可能更早拒绝分配画布。
- 解码前检查图像头部和尺寸。多图逐个处理，拼接先读尺寸、再逐张绘制。像素抠图按约 26 万像素分块，期间检查取消信号。成功、失败和取消时均关闭 ImageBitmap、释放临时画布、撤销备用解码路径的对象 URL。浏览器正在执行的原生解码或编码需等待其返回。
- 预览显示第一份结果的缩略图。颜色管理、编码质量、字体和系统文件保存行为随浏览器及操作系统而异。

## 开源选型

| 来源 | 集成方式与取舍 |
| --- | --- |
| [浏览器原生解码](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap)、[Canvas 编码](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob) | 比较了 [pica](https://github.com/nodeca/pica) 与 [browser-image-compression](https://github.com/Donaldcwl/browser-image-compression)。本版使用系统内置实现，减少下载体积。解码结果使用 [ImageBitmap.close](https://developer.mozilla.org/en-US/docs/Web/API/ImageBitmap/close) 释放。 |
| [exifr](https://github.com/MikeKovarik/exifr) 7.1.3，MIT | 按需读取照片拍摄参数，定位字段单独控制。 |
| [pixelmatch](https://github.com/mapbox/pixelmatch) 8.0.0，ISC | 对经过等比缩放和留白的 RGBA 数据比较像素差异，不做图像内容或人脸识别。 |
| [node-qrcode](https://github.com/soldair/node-qrcode) 1.5.4，MIT 和 [jsQR](https://github.com/cozmo/jsQR) 1.4.0，Apache-2.0 | 使用浏览器入口生成与识别二维码，无须原生扫码组件。 |
| [node-vibrant](https://github.com/Vibrant-Colors/node-vibrant) 和 [UPNG](https://github.com/photopea/UPNG.js) | 评估了颜色量化与已有组件的输出。采用小尺寸缩略图的 RGB 分组统计，保留每组平均颜色和实际像素占比，避免再引入颜色处理依赖。 |

## 验证记录

在 Windows 11 x64 上运行 `node --test tests/mobile-media*.mjs`。测试需要本机 Edge，可用 `SUPER_SLIME_TEST_EDGE` 指定程序路径。Playwright 在无外网、390 × 844 触摸视口运行打包后的插件，所有素材和分块均在内存中构造，不启动外部服务。

2026-12-27 验证了 15 个工具。7 组用例全部通过，涵盖中文和带空格名称、重名保护、EXIF 显示方向、GPS 默认隐藏、半透明像素、QR 中文与表情往返、格式错误、画布限额、备用解码和中途取消。结束时逐字节比对测试原件，活动 Bitmap 与对象 URL 均为零，没有额外网络请求。TypeScript 严格检查通过。

以 esbuild 的 chrome120 目标、ESM 分块和压缩配置独立测得 6 个分块共 261615 字节，分别 gzip 后总计 97926 字节。整机包会共享依赖，大小以实际构建为准。以上来自真实桌面浏览器的移动视口测试，尚无 Android 或 iOS 真机记录。
