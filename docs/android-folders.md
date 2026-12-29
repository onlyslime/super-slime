# Android 目录搜索与大文件分析

## 如何选择范围

在「快速文件搜索」或「大文件分析」中设置条件，然后使用下列入口。

- **选择本机目录**。未添加文件时，点击底部按钮，在 Android 系统选择器中授权一个本机存储子目录。每次重新运行都要重新选择。取消选择或取消任务后可重试。
- **选择文件**。系统选择器每次最多选 64 份，可分次添加到 256 份。点「开始处理」只分析这些文件，ZIP 也作为单份文件。点「清空」后可恢复本机目录入口。
- **浏览器和工作流**。独立网页缺少原生桥时只支持手选文件。工作流接收前一步的文件，不会自动打开目录选择器。要查看 ZIP 内部结构，可用[目录树和空间分析](mobile-folder.md)。

## 如何理解结果

| 工具 | 统计范围 | 返回上限 |
| --- | --- | --- |
| 快速文件搜索 `file.search` | 根据文件名、末段扩展名和大小筛选，保留原始序号，目录名不参与匹配 | 排序后最多 256 行 |
| 大文件分析 `file.large` | 先按单个文件大小过滤，再逐个排序或按扩展名汇总 | 默认 100 行，可设置 1 到 256 行 |

目录模式只包含普通文件。表格显示相对路径，可区分不同子目录中的同名文件。手选模式显示文件名，搜索结果还会显示设备提供的修改月份。目录模式不向系统索取修改时间。

搜索按字面匹配，支持全半角归一化和大小写选项。扩展名可用逗号或空格分隔，`.env` 归入「无扩展名」。1 KB 为 1,024 字节，1 MB 为 1,048,576 字节，上下限都包含边界。体积填 0 表示不作该项限制。

系统可能未提供大小。搜索在未设置体积条件时保留这些文件，字节列留空，按大小降序时排在零字节文件之后。启用体积条件后会提示跳过数量。大文件分析总是单独报告大小未知的文件，占比以筛选前所有已知字节数之和为分母，分母为零时显示「—」。分组用整数精确求和，超过 JavaScript 安全整数范围时用十进制字符串展示。统计的是文件逻辑大小。

## 目录边界与隐私

- 扫描仅在用户点击并完成系统授权后进行。复用现有 `ACTION_OPEN_DOCUMENT_TREE` 和 `FolderScan`，限制在本机系统存储提供器的子目录。只查询文档标识、名称、类型与大小。页面收到相对名称和层级，原生标识、URI 和根目录名称留在系统及原生端。
- 按层检查，最多 8 层、1,000 个条目、128 次目录查询、约 90,000 个 UTF-16 代码单元的原生记录。扫描限时 12 秒，从选定目录回到应用后开始。超时或取消会停止任务并丢弃迟到结果。
- 达到范围上限、条目读取失败、提供器仍在加载或出现重复标识时，会标明「部分结果」及原因。排序覆盖本次读到的全部候选文件，最终显示上限独立计算。可再选更小的子目录缩小范围。
- 工具不读文件正文、不联网、不申请全盘权限，也不保存长期目录授权。文件名和结果只在本次应用会话保留。点击复制或另存 CSV 才导出，导出前请检查相对路径中是否含私人信息。

## 调研与实现

核对了 [AndroidX TreeDocumentFile](https://github.com/androidx/androidx/blob/androidx-main/documentfile/documentfile/src/main/java/androidx/documentfile/provider/TreeDocumentFile.java)、[Material Files](https://github.com/zhanghai/MaterialFiles) 和 [Amaze](https://github.com/TeamAmaze/AmazeFileManager) 对目录和文件列表的处理方式。沿用项目已有的批量元数据查询和取消机制，避免额外引入文件管理器或索引服务。目录授权和未知大小依据 [Android 的文档选择说明](https://developer.android.com/training/data-storage/shared/documents-files) 与 [COLUMN_SIZE](https://developer.android.com/reference/android/provider/DocumentsContract.Document#COLUMN_SIZE) 定义处理。评估了 [Fuse.js](https://github.com/krisk/Fuse) 的模糊匹配，本工具沿用按字面筛选，用户输入的符号按原样处理。没有新增依赖或复制外部代码。

## 验证

```powershell
node node_modules/typescript/bin/tsc --noEmit -p mobile/tsconfig.json --pretty false
node --test tests/mobile-folder.test.mjs tests/mobile-organize.test.mjs tests/mobile-files.test.mjs
```

0.12 专项测试通过 40 个用例，其中目录相关 17 个。覆盖同名中文路径、空格、零字节、大小未知、全部未知、超安全整数合计、空目录、1,000 条排序、超限拒绝、异常返回、未授权、取消与重试。手选样本禁止读取正文和父目录。触屏测试在离线 Edge 159 中从源码加载 React 工作区，使用受控的 Android 桥事件，检查 320×640 和 360×740 界面、CSV 回读、清空切换与网页降级。该测试未使用 Android 真机。测试时将环境变量 `SUPER_SLIME_FOLDER_CAPTURES` 设为 `1` 可在 `.cache/mobile-folder-ui/` 保存四张截图。
