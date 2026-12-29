# 手机文件夹空间分析与目录树

| 工具 | 用法 | 导出 |
| --- | --- | --- |
| `file.space` 文件夹空间分析 | 将各层文件计入所属一级目录，根层文件单列。按已知字节数从大到小排序。 | 表格，可复制，可保存为含 BOM 的 UTF-8 CSV |
| `file.tree` 目录树生成 | 文件夹优先、按中文和数字自然排序。可只显示文件夹，也可在文件名后附大小。 | 文字树，可复制，可保存为 UTF-8 TXT |

## 选择来源

- **本机目录**　在「工具 → 文件」中打开相应工具，点「选择本机目录」，在系统选择器选一个子目录。系统返回后才开始查询。根节点显示为「所选目录」，文件名与目录名按相对层次展示。每次分析都须重新选择。
- **ZIP 文件**　点「改用 ZIP 文件」，选一份压缩包，再点「分析 ZIP」。在工作流中使用这两项工具时，输入需为 ZIP。
- 不向其他服务发送目录或文件信息。结果可能包含私人文件名，复制或保存前请检查。

## 大小和范围

- 统计文件逻辑大小，含各子目录下的文件。文件系统区块、空闲空间和 ZIP 压缩后占用不计入。表格单列未知大小的文件数，已知文件按字节精确相加。某组文件大小全部未知时显示「未知」，不把缺失值算作零字节。占比以全部已知字节为分母，分母为 0 时显示「—」。
- 默认从所选位置的第一层开始，最多 4 层、1,000 项。可设置 1–8 层、1–1,000 项。Android 采用广度优先遍历，最多发起 128 次目录查询，包含根层。重复标识、无效记录也占条目预算。目录到达深度界限后不再查询其内容，即使它实际为空也会提示可能不完整。仅筛选显示的目录树与空间表使用同一预算。
- Android 扫描在独立线程上进行。选好目录并回到前台后计时，12 秒后终止等待。取消、离开前台、页面替换或 Activity 销毁时结束扫描，丢弃迟到结果。打开系统选择器本身引起的暂停不会丢失操作。原生端使用 [CancellationSignal](https://developer.android.com/reference/android/os/CancellationSignal) 和线程中断。若提供器没有立即返回，原生端在旧查询真正退出前不会启动第二个查询线程。
- 超过条目、层级、查询次数或长度预算，遇到同一文档标识、子目录无法读取、提供器尚未加载完等情形，会标明「部分结果」和原因。此时各组统计仅含已读记录。需要更完整的结果时，请选择更小的子目录。原生条目 JSON 约限 90,000 个 UTF-16 代码单元，目录树正文最多 126,000 个。根层读取失败、整体超时或用户取消时不导出不完整报告。
- ZIP 最多 32 MiB，中央目录最多 512 KiB、128 条记录、64 个文件，路径最多 12 层。仅支持单卷、未加密的 Stored 或 Deflate ZIP。自动尝试 UTF-8，未标记 UTF-8 的旧文件名无法解码时尝试 GB18030。复用 `mobile/plugins/files/index-zip.ts` 检查中央目录、文件头、路径冲突和长度。按路径补出隐含目录并计入显示预算。文件体不解压，大小采用 ZIP 标称值，不能据此判断正文 CRC 或压缩内容完好。

## 原生访问与依据

使用 [Android 存储访问框架](https://developer.android.com/training/data-storage/shared/documents-files) 的 `ACTION_OPEN_DOCUMENT_TREE`，按 `EXTRA_LOCAL_ONLY` 请求本机内容，只接受系统外部存储提供器 `com.android.externalstorage.documents` 的子目录。拒绝整卷、其他提供器、云盘和无法验证的选择。Android 11 起系统还限制部分根目录、下载目录和 Android/data 等位置。部分厂商若替换存储提供器，建议改选 ZIP。

应用只设置读取标记。[系统选择器](https://android.googlesource.com/platform/packages/apps/DocumentsUI/+/refs/heads/main/src/com/android/documentsui/picker/ActionHandler.java) 可能同时返回可写或可持续的授权标记。应用没有申请全盘存储权限，不调用持久化授权接口，不保存 URI，也不写入所选目录。系统临时授权的存续由 Android 管理。原生端只用 [子目录 URI](https://developer.android.com/reference/android/provider/DocumentsContract#buildChildDocumentsUriUsingTree(android.net.Uri,%20java.lang.String)) 查询文档 ID、名称、类型与[可为空的大小](https://developer.android.com/reference/android/provider/DocumentsContract.Document#COLUMN_SIZE)。网页只收到父项序号、相对名称、目录标识、字节数或空值及提示代码。序号只能指向先前的目录，避免环路。

调研了 [AndroidX TreeDocumentFile](https://github.com/androidx/androidx/blob/androidx-main/documentfile/documentfile/src/main/java/androidx/documentfile/provider/TreeDocumentFile.java)、[SimpleStorage](https://github.com/anggrayudi/SimpleStorage)、[Material Files](https://github.com/zhanghai/MaterialFiles) 和 [DocumentFileCompat](https://github.com/ItzNotABug/DocumentFileCompat)。选用平台原生接口，一次查询获取每个目录需要的列，避免为每个子项分别查询属性。无新增分发依赖，未复制第三方源码。

## 目录工具早期验证记录

- `node --test tests/mobile-folder.test.mjs` 在断网的 Edge 159 移动视口通过 10 组测试。覆盖原生接口事件和普通 HTML 两种注册、中文空格、空目录、缺失大小、超安全整数总量、1,000 条排序、过期消息、取消重试、异常回调、ZIP 分段读取、路径冲突和限额。测试只造样本，不读取用户文件夹。
- `android/tests/FolderScanTest.java` 用 AOSP 的 Intent、Uri、MatrixCursor 和 CancellationSignal 通过 98 项检查，含权限与来源、坏游标、取消中途关闭、循环、重复、超深、超时、提供器延迟退出、前台转换和旧回调失效。`AndroidBoundaryTest` 通过 76 项检查。当时的两份临时构建均完成 Java 编译和 D8 API 26 校验。
- 另用合成 AOSP 游标实际生成 Java 事件，在离线 Edge 调用两个插件，生成带中文、空格、引号与表情符号的结果。CSV 189 字节和 TXT 105 字节分别经过 JVM 的普通保存和分片保存路径，逐字节回读一致。此项不包含 Android 真机系统选择器或厂商存储提供器。
