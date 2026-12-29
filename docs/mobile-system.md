# 手机端系统与存储概况

「工具 → 系统」中的四项设备工具只在前台读取信息。前三项每次执行读取一次快照。另见[剪贴板工具](mobile-files.md)。

| 工具 | 可查看或保存的内容 |
| --- | --- |
| 系统与内存概况 `system.info` | Android 版本和 API 级别、可用逻辑处理器数、系统内存及低内存状态 |
| 存储空间 `system.disks` | 应用数据所在卷的总量、空闲、普通应用可用及已用空间 |
| 导出系统概况 `system.export` | 合并两项本机快照，另存为 `系统概况.json` |
| 系统资源监控 `system.monitor` | 每 5 秒记录整机内存、应用所在卷可用空间及宿主进程 CPU，可导出 CSV |

**范围与隐私**　四个工具均不需要新增 Android 权限、外部组件或网络。不会读取设备序列号、Android ID、账号、IP 地址、设备型号、已装软件、后台进程、文件名或剪贴板。仅在用户选择保存时写入文件。分享前请检查系统版本、容量和生成时间等信息。

**前台监控**　保留当前页面最近 120 次读数。切到后台、失去焦点或导出 CSV 会暂停采样，点「继续」后重新计算变化。退出页面将清空记录，请先导出。CPU 按单核计算，多线程时可超过 100%，仅统计宿主进程，不含独立的 WebView 渲染进程。首次和恢复后的首个读数没有可比较的前值。

## 如何理解读数

- Android 处理器数量来自 [Runtime.availableProcessors](https://developer.android.com/reference/java/lang/Runtime#availableProcessors())，表示当前 Java 运行环境能使用的逻辑处理器数。此值可能随调度环境变化，不能用于推断物理核心或 CPU 型号。
- 版本来自 [Build.VERSION](https://developer.android.com/reference/android/os/Build.VERSION)。系统内存使用 [ActivityManager.getMemoryInfo](https://developer.android.com/reference/android/app/ActivityManager#getMemoryInfo(android.app.ActivityManager.MemoryInfo))。总量为内核可访问的内存，可能低于设备宣传容量。当前可用量包含可回收部分，内存偏低状态取自 [MemoryInfo](https://developer.android.com/reference/android/app/ActivityManager.MemoryInfo)。
- 存储仅在 [应用私有数据目录](https://developer.android.com/reference/android/content/Context#getDataDir()) 所在文件系统调用一次 [StatFs](https://developer.android.com/reference/android/os/StatFs)。只统计容量，不枚举目录、SD 卡或其他卷。已用量等于总量减去含预留空间的空闲量。普通应用可用空间通常较小。任何单个应用实际可写入的数量仍可能受系统策略限制。

开发时在缺少 Android 原生接口的桌面浏览器中打开前端，读数范围有所不同。

- 测试页面使用 [hardwareConcurrency](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/hardwareConcurrency) 和 [deviceMemory](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/deviceMemory)。浏览器可能限制处理器数，内存估计会经过舍入或限制，无法读取系统实时可用内存。
- [StorageManager.estimate](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/estimate) 提供当前来源的估计用量和配额，可能包含同一来源的其他数据，不能据此推断物理磁盘大小。[persisted](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persisted) 只查询当前保留策略，不申请持久存储。浏览器同时缺少这两个接口时不展示「存储空间」。接口被隐私策略拒绝时，能读取的项目独立保留。

界面容量使用二进制单位。1 GiB 为 1,073,741,824 字节。一次性快照中读取失败的项目显示「无法获取」，已确认的零可用空间显示「0 B」。快照不会自动刷新。

## 结构与边界

[快照工具](../mobile/plugins/system-info.ts)和[监控页](../mobile/monitor.tsx)共用[快照适配器](../mobile/plugins/device/snapshot.ts)。原生宿主通过 [MainActivity 的 Bridge](../android/src/app/superslime/toolbox/MainActivity.java) 暴露同步方法 `systemSnapshot(scope)`，接受 `info`、`disks`、`both`、`monitor` 四个范围。系统信息请求不触及存储，磁盘请求不查询内存或处理器。Android 侧[采集类](../android/src/app/superslime/toolbox/SystemSnapshot.java) 只构造约定字段，目录路径和异常原文不传给页面。

遵循 Android 对 [WebView 原生桥](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges) 和 [JavaScript 接口线程](https://developer.android.com/reference/android/webkit/WebView#addJavascriptInterface(java.lang.Object,%20java.lang.String)) 的说明。原生调用前后均检查应用仍在前台、页面可信且未关闭。桥接拒绝请求或返回无效数据时提示重试，避免把浏览器读数误标为 Android 本机数据。浏览器端只核对能力是否存在，注册阶段不读取机器数据。系统类工具继续排除在工作流之外。

报告为 UTF-8 JSON。`schema` 为 `super-slime/mobile-system/1`，`generatedAt` 为 UTC 时间，`source` 区分 `android` 和 `browser`。未取得的字段记为 `null`。浏览器接收原生 JSON 后只输出明确允许的字段，额外属性与诊断字符串不会随文件导出。

| 来源 | 字段与单位 |
| --- | --- |
| Android `info` | `androidVersion`、`apiLevel`、`logicalProcessors`、`totalMemoryBytes`、`availableMemoryBytes`、`lowMemory` |
| Android `volume` | `totalBytes`、`freeBytes`、`availableBytes`，均为字节 |
| 浏览器 `info` | `logicalProcessors`、`approximateMemoryGiB` |
| 浏览器 `origin` | `quotaBytes`、`usageBytes`、`persistent` |

## 调研与选择

2026-12-27 对照了 [CPU Info](https://github.com/kamgurgul/cpu-info) 的多平台设备展示、[Capacitor Device](https://github.com/ionic-team/capacitor-plugins/blob/main/device/android/src/main/java/com/capacitorjs/plugins/device/Device.java) 的系统版本读取和 [React Native Device Info](https://github.com/react-native-device-info/react-native-device-info/blob/master/android/src/main/java/com/learnium/RNDeviceInfo/RNDeviceModule.java) 的容量查询。[Capacitor 社区存储插件](https://github.com/Capacitor-Community/device) 也区分系统分区和数据分区。当前应用已有受限 WebView 宿主，所需少量数据均有 Android 公开 API。直接调用系统接口，无需引入新的运行时框架或复制第三方代码。

## 验证

前台监控的[专项测试](../tests/mobile-monitor.test.mjs)覆盖暂停、失焦、恢复、导出 CSV、无桥环境、320 像素宽和 120 条记录上限。以下为 2026-12-27 首次交付三项快照工具时的受控测试记录。

- `node --test tests/mobile-device.test.mjs` 在离线 Edge 159.0.4402.78 的移动触摸视口下通过 6 组测试。[浏览器测试](../tests/mobile-device.test.mjs) 覆盖真实 `file:` 和本地 HTTPS 来源、受控 Android 桥、失去前台、无效或超长 JSON、隐私字段过滤、缺少存储 API、磁盘零余量、取消及 JSON 回读。没有外部请求和自动下载。独立严格 TypeScript 检查通过。Chrome 120 目标的独立压缩脚本 7,069 字节，gzip 3,399 字节，不含应用公共界面和 Android 宿主。
- 早期测试使用项目本地 Corretto 21、`android-all.jar` 和 D8 编译 Android 宿主，最低 API 26。两次构建各通过 [AndroidBoundaryTest](../android/tests/AndroidBoundaryTest.java) 67 项、BridgePolicyTest 86 项、StagedSaveTest 116 项。组件下载另通过 PackSourceTest 20 项。检查了当时 8 个桥接方法的白名单及系统 API 调用范围。
- 另做一次 Java 到应用及保存链路的回读。在临时 JVM 测试类中提供受控版本、内存及卷容量，调用正式 `SystemSnapshot`，将字符串交给 Edge 中的 `system.export`。经现有 [PdfBridgeProbe](../android/tests/PdfBridgeProbe.java) 的 AOSP 文档创建 Intent 和输出流写回 422 字节，逐字段及字节一致。

**测试限制**　普通 JVM 不能代替 Android 的 Binder 设备服务、真实分区和系统文件选择器。上述测试中的 Android 服务读数来自受控输入，浏览器接口使用实际 Edge 环境。本轮未在 Android 真机上核对实时数值或保存交互。
