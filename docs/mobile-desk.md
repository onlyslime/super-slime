# super-slime 手机端文本与开发

「工具 → 文本与开发」中的 18 个工具都在本机处理数据。首次打开「SQL 格式化」时自动获取并校验程序库，缓存后可断网使用。格式化不会连接数据库或执行 SQL。

## 常用操作

| 工具与 ID | 用法和结果 |
|---|---|
| JSON 格式化 `dev.json` | 校验、压缩或按 2 个空格、4 个空格、制表符缩进，可递归排序键名。保留长编号、高精度小数和指数数字原文 |
| 数据格式转换 `dev.convert` | 在 JSON、YAML、XML、CSV、JSON Lines 间转换。CSV 可选逗号、制表符、分号和竖线。遇到可能损失精度的数字时建议加引号 |
| 正则表达式测试 `dev.regex` | 输入 `SB-(\d+)` 和修饰符 `gi`。表格显示匹配、捕获组和从 0 开始的 UTF-16 位置。取消 `g` 只查找首项 |
| 时间戳转换 `dev.timestamp` | 支持 Unix 秒、毫秒和 ISO 日期。自动按 12 位及以上整数识别毫秒。未指定时区时按本地时间计算 |
| Base64 编解码 `dev.base64` | 输入 UTF-8 文本或 Base64 内容，可切换 URL 安全字母表。解码会检查尾部填充和 UTF-8 有效性 |
| URL 编解码 `dev.url` | 默认处理单个网址参数。完整网址可勾选保留结构符号。空格编码为 `%20` |
| Unicode 转换 `dev.unicode` | 在原文、UTF-16 转义 `\u4e2d` 和码点转义 `\u{1f331}` 间转换，检查代理对完整性 |
| 颜色转换 `dev.color` | 支持 HEX、RGB、HSL、HWB、OKLCH、透明度和 CSS 颜色名称 |
| SQL 格式化 `dev.sql` | 十种方言，含标准 SQL、MySQL、PostgreSQL、SQLite、SQL Server、Oracle PL/SQL、MariaDB、DuckDB、BigQuery、ClickHouse |
| UUID 生成 `dev.uuid` | 一次生成 1 至 5,000 个 UUID v4，可选大写或省略连字符 |
| 进制转换 `dev.radix` | 支持有符号大整数和 2 至 36 进制。输入 `-0xFF`，从 16 进制转至 10 进制得到 `-255` |
| Markdown 表格 `dev.table` | 粘贴 CSV 或表格软件复制的制表符文本。首行作为列名，转义竖线、常用标记和 HTML |
| 文本行整理 `dev.lines` | 去首尾空白、删除空行、去重、自然排序、统一换行。自然升序会把第 2 项排在第 10 项前面 |
| Markdown 编辑器 `document.markdown` | 提供用于预览的 Markdown 和完整源码。手机界面在内容超过 10 万字符时暂停预览 |
| 文本差异比较 `document.diff` | 逐行或逐字标出增加和删除的内容。可统一换行符，或在逐行比较时忽略首尾空格 |
| 文本编码转换 `document.encoding` | 选择一个或多个 TXT、CSV、Markdown、字幕、日志等文件，生成指定编码的副本 |
| 批量查找替换 `document.replace` | 字面匹配，可忽略大小写。保留 `$1`、`$&` 等替换文本中的符号。留空可删除匹配内容 |
| 字数统计 `document.count` | 分别统计汉字、拉丁单词、Unicode 码点、行数和 UTF-8 字节数。行末的换行符另计一行 |

CSV 列名需非空且互不重复，所有单元格按字符串读入，导出时为公式样式的字符串加单引号。XML 只接收单根数据，属性以 `@_` 开头，正文使用 `#text`。拒绝外部实体和文档类型声明。YAML 只接收单份文档，拒绝重复键和循环别名。JSON Lines 每个非空行是一条独立记录。更详细的结构映射和格式限制见[桌面文本与开发工具说明](desk.md)。

## 文件和资源限制

- 文本输入、文本结果各限 2 MB，即 2,000,000 个 UTF-8 字节。差异比较的两段原文共用输入额度。单次批量最多 50 份文本文件，所有输入和所有输出各限 2 MB。结果使用新文件名，同名时加序号。导出前可以先检查内容。
- 支持读取 UTF-8、带 BOM 的 UTF-8、UTF-16 LE、UTF-16 BE、GB18030 / GBK、Big5、Shift JIS、Windows-1252。自动识别依次检查 BOM、严格 UTF-8、GB18030。无 BOM 的 UTF-16、繁体、日文、西欧旧档请手选编码。短文本可能被多种编码正确解析，请抽查转换结果。
- 写入支持 UTF-8、带 BOM 的 UTF-8、带 BOM 的 UTF-16 LE 和 BE。替换操作默认保留 UTF 原编码和有无 BOM。传统编码文件有匹配项时请选定一种 UTF 输出格式。保留原编码且没有匹配项时，输出逐字节相同的副本。需要写回 GBK 等传统编码时可使用桌面版。
- 正则表达式长度上限为 8,192 个 UTF-16 单元，最多显示 2,000 项。表达式通过消息发送到独立 Web Worker，限时 2 秒，可随时取消。无法启动独立线程时会停用该工具。若宿主使用内容安全策略，应允许 `worker-src 'self' blob:`。
- 结构化数据最多 96 层，展开后最多 25 万项。表格限制 1,000 列、10 万行、25 万个单元格。行整理最多 20 万行，SQL 最多 20 万字符，进制转换最多 4,096 位。其余工具在调用前后或文件间检查取消，单次同步解析、排序或比较需要等当前调用返回。

## 技术选择与开源来源

[手机入口](../mobile/plugins/desk.ts)与[桌面入口](../src/plugins/desk/index.ts)复用[工具注册与计算](../src/plugins/desk/portable.ts)、[结构化格式](../src/plugins/desk/formats.ts)、[文本处理](../src/plugins/desk/text-core.ts)、[文档处理](../src/plugins/desk/text-documents.ts)及[字面替换](../src/plugins/desk/replace.ts)。Node 的文件、Buffer 和 UUID 接口通过平台适配层隔离。手机侧使用[原生编码和 UUID](../mobile/plugins/text/native.ts)、[独立正则线程](../mobile/plugins/text/regex.ts)及[浏览器文件适配](../mobile/plugins/text/files.ts)。没有引入新的 npm 依赖。

| 组件与版本 | 许可证 | 选用依据 |
|---|---|---|
| [node-csv](https://github.com/adaltas/node-csv) 的 csv-parse 7.0.3、csv-stringify 6.9.0 | MIT 及附带声明 | 手机使用官方 [CSV 解析](https://csv.js.org/parse/distributions/browser_esm/)和[写入](https://csv.js.org/stringify/distributions/browser_esm/)的浏览器 ESM 入口，保留桌面端的引号、多行和公式处理 |
| [eemeli/yaml 2.9.1](https://github.com/eemeli/yaml) | ISC | 复用 Core 模式、整数和引用限制 |
| [fast-xml-parser 5.12.2](https://github.com/NaturalIntelligence/fast-xml-parser) | MIT | 数据结构解析、校验和序列化 |
| [colord 2.14.1](https://github.com/omgovich/colord) | MIT | 按需引入颜色、HWB、OKLCH 与名称插件 |
| [sql-formatter 15.10.1](https://github.com/sql-formatter-org/sql-formatter) | MIT | 按需使用浏览器版 SQL 格式化器 |
| [jsdiff 10.0.1](https://github.com/kpdecker/jsdiff) | BSD-3-Clause | 复用逐行和逐字比较，限制耗时和编辑长度 |

CSV 官方浏览器文件内含 Buffer 等兼容实现。附带的 MIT 和 BSD-3-Clause 许可全文见 [NOTICE.txt](../mobile/plugins/text/NOTICE.txt)。更完整的项目来源与选型见[开源调研](../OPEN_SOURCE_RESEARCH.md)和[第三方组件清单](../THIRD_PARTY_LICENSES.md)。

[Comlink](https://github.com/GoogleChromeLabs/comlink) 和 [threads.js](https://github.com/andywer/threads.js) 适合多方法通信和线程管理。这里正则每次只需要收发一条消息，用 [Worker](https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker) 及 [terminate](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate) 实现独立运行和取消，结束时释放 Blob URL。Base64 直接用 [btoa](https://developer.mozilla.org/en-US/docs/Web/API/Window/btoa)、[atob](https://developer.mozilla.org/en-US/docs/Web/API/Window/atob) 和 [TextDecoder](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder/encoding)。JSON 保留数值原文依赖浏览器实现的 [JSON.parse 源上下文](https://github.com/tc39/proposal-json-parse-with-source)及 [JSON.rawJSON](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/JSON/rawJSON)。

## 验收

在根目录运行 `node --test tests/mobile-desk.test.mjs`。可通过 `SUPER_SLIME_TEST_EDGE` 指定本机 Edge 路径。[测试源码](../tests/mobile-desk.test.mjs)在内存中构建分块 ESM 和输入文件，使用 390 × 844 触摸视口、离线模式与限制脚本来源的 CSP。以 chrome120 为构建目标，独立入口约 36 KB，含所有按需模块的完整体积约 640 KB，分块 gzip 合计约 191 KB。该体积只衡量此模块的独立构建。

2026-12-27 使用 Windows x64、Node 24.24.0 与 Edge 159.0.4402.78 实测。20 项浏览器测试覆盖全部 18 个工具，失败和跳过均为 0，外部 HTTP 请求和残留 Web Worker 均为 0。包括 25 种格式组合、长编号和数值精度、十种 SQL 方言及官方 UMD 构建、正则取消和超时、35 种进制、5,000 个 UUID、八种原编码与四种目标编码逐字节核对、50 份同名文件、中文和空格文件名、异常输入及超限拒绝。共享代码调整后，桌面端的 32 项回归及两端严格类型检查也已通过。

浏览器测试使用本地安装的官方依赖。尚未在实体 Android 设备上验证组件冷启动下载与缓存、系统文件选择和保存、系统剪贴板限制及低内存表现。

## 长文预览

较长纯文本采用分页预览。前后箭头或下拉页码均可切换。处理和保存均使用完整文本，当前页只影响显示。点击「编辑全文」可以修改全部输入。很长的结果超过系统剪贴板上限时请使用「保存文本」。
