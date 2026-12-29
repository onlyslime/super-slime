# 从 Android 分享菜单接收本机文件

## 使用方式

1. 在系统文件管理器或相册里选取一份或多份本机文件，点「分享」，选择 super-slime。
2. 在首页确认数量，点「接收并匹配」。应用核对文件名、类型及大小，列出匹配工具。点右上角的 × 可以忽略，点「手动选择」可改用系统文件选择器。
3. 选好工具再核对参数并执行。接收和匹配只查看文件信息。打开文本编辑类工具时，应用才读取正文并填入输入框。用到缺少的组件时才下载，校验后保留在本机。

例如，把一份 UTF-8 编码的 `.jsonl` 或 `.ndjson` 分享到 super-slime，点「接收并匹配」后打开「数据格式转换」。输入格式会自动选中 JSON Lines，输出格式为 JSON。每行应是一条完整的 JSON 记录。

如果正在编辑文字、参数、工作流或查看另一批文件，应用保留当前页面，提示你返回首页确认。先自行保存需要的内容，再离开编辑页。存在运行中的任务时，接收按钮暂时不可用。未确认的分享在 2 分钟后失效，超时可以重新分享。

## 接收范围

| 条件 | 说明 |
| --- | --- |
| 本机来源 | 仅接受带临时读取授权的 Android MediaStore 本机文件项、系统外部存储文档、本地媒体文档和支持的下载文档 |
| 图片与影音 | 支持常见图片、音视频及 SRT、VTT 字幕文件。可用操作根据文件扩展名和已启用工具匹配 |
| 文档及数据 | 支持 PDF、DOC、DOCX、XLS、XLSX、CSV、TSV、JSON、JSON Lines、XML、YAML、Markdown、HTML、TXT、日志、SQL、TeX、BibTeX 和 ZIP 等。能接收文件不代表所有格式都能预览或转换 |
| 数量与体积 | 每次 1 至 32 份，单份最大 64 MiB，合计最大 128 MiB。系统必须提供文件大小，具体工具还有自己的处理限制 |
| 授权与等待 | 分享待确认时间为 2 分钟。确认后的文件选择回调最多等待 4 秒，原生元数据检查最多 12 秒。过程中可以取消 |
| 混合输入 | 有一项不符合要求会整批拒收。多个来源给出的文件顺序、数量或地址不一致时同样拒收 |

网页链接、文本消息、`file://`、绝对路径、目录、云相册及无法确认本地性的第三方提供器无法直接分享接收。Android 根据发送方声明的 MIME 类型显示入口。JSON Lines 可通过 `application/jsonl`、`application/x-ndjson` 或 `text/plain` 分享，仍须提供带有正确扩展名的本机文件。遇到拒收或找不到入口，可先把文件保存到本机，再点首页的 Logo 手动选择。

## 数据与权限

- 冷启动和运行中收到的新 Intent 均验证动作、类型、临时读取标记、系统实际授权和本机来源。拒绝可持久化、前缀或写入授权，接收文件不需要额外的清单权限。
- 用户确认前不查询提供器的文件信息。页面仅收到本机生成的临时编号和数量。确认时用一次性编号绑定专用 WebView 文件选择回调，普通文件选择器继续走原流程。
- 确认后在工作线程复核授权，查询 MIME 类型、显示名称和逻辑大小。通过系统回调把文件交给 WebView，页面得到标准 `File` 对象。文件正文不经过 JavaScript 桥，原生 URI 不写入偏好、日志或工作流。
- 当前仅保留一批待确认的分享。过期、忽略、检查阶段离开前台或页面销毁时取消等待，迟到的回调无法替换现有输入。用户接受后的文件与手选文件一样只在当前会话使用。应用不申请长期目录或文档授权。Android 系统回收进程后，未保存的草稿和结果仍可能丢失。

## 开源调研与验证

核对了 [LocalSend 的 Android 清单](https://github.com/localsend/localsend/blob/main/app/android/app/src/main/AndroidManifest.xml)、[Material Files 的 Android 清单](https://github.com/zhanghai/MaterialFiles/blob/master/app/src/main/AndroidManifest.xml) 和 [Android 官方的分享接收流程](https://developer.android.com/training/sharing/receive)。应用采用系统 `ACTION_SEND`、`ACTION_SEND_MULTIPLE` 和已有 WebView 通道，参考 [任务返回栈](https://developer.android.com/guide/components/activities/tasks-and-back-stack)、[临时 URI 许可检查](https://developer.android.com/reference/android/content/Context#checkUriPermission(android.net.Uri,%20int,%20int,%20int)) 和 [WebChromeClient 文件选择回调](https://developer.android.com/reference/android/webkit/WebChromeClient.FileChooserParams)。不引用这些项目的源代码，无新增依赖。

```powershell
node node_modules/typescript/bin/tsc --noEmit -p mobile/tsconfig.json --pretty false
node --test tests/mobile-share.test.mjs
```

- `android/tests/ShareIntentTest.java` 使用 AOSP 的 Intent、ClipData、Uri、MatrixCursor 和 CancellationSignal，模拟系统授权结果与提供器。150 项检查通过，覆盖 JSON Lines 的类型和扩展名、混入不支持文件的批次、缺失和撤回授权、冲突列表、非法来源、未知或超限体积、取消、过期与迟到事件。
- 离线 Edge 159 测试通过 8 组。加载真实 React 组件和受控分享桥，在 320×640 浅色与 360×740 深色页面检查确认、忽略、手选、多文件匹配、草稿保持和任务互斥。JSON Lines 文件分享与手选匹配结果一致，匹配阶段未读取正文，打开转换器后正确读取并转换为 JSON。测试全程未请求网络。设置进程环境变量 `SUPER_SLIME_SHARE_CAPTURES=1` 可保留测试截图到 `.cache/share-work/`。
- 未连接 Android 真机或启动模拟器。AOSP JVM 演练了进入系统回调后使用的原生校验逻辑，浏览器演练了真正的 `input[type=file]` 和页面状态。各厂商分享菜单、系统提供器和 WebView 是否保留专用 MIME 标记仍需真机复核。若系统未传递该标记，应用会拒收本次分享，可继续使用手动选择。
