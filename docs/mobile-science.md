# super-slime 手机端数据与计算

「工具 → 数据与计算」包含 14 项工具，支持计算、表格、图表和[文献整理](mobile-bibtex.md)。所需组件在使用时准备。计算和文件处理在本机完成，导出时生成副本。

## DOI 文献工具 `science.doi`

输入一条 DOI，点「检查编号」即可在本机检查格式并生成文献链接。格式正确不能证明论文已被收录。点「查询文献」后，每次都会显示将发给 [Crossref](https://github.com/CrossRef/rest-api-doc) 的 DOI。确认后只检索这一条文献，显示标题、作者、出版信息和链接。

在线请求限制为 15 秒、最多 2 MiB。作者很多时仅显示前 40 位。跨设备传输的工作流不包含这项操作。

## 日常计算

- **随机抽取与分组** `other.draw`　每行输入一个选项，可抽取、平均分组或打乱顺序。默认忽略重复行。
- **日期计算** `other.dates`　按 `YYYY-MM-DD` 输入日期，可加减天数或计算两个日期的间隔。周一至周五的天数不考虑节假日与调休。

## 计算、单位和公式

| 工具 | 用法 | 限制 |
| --- | --- | --- |
| 科学计算器 `science.calculator` | 每行一式，如 `sqrt(3^2+4^2)`、`sin(π/6)`、`log(1024,2)`、`5!`。默认弧度。 | 双精度实数。每批 64 式，每式 320 个字符。阶乘参数为 0 至 170 的整数。 |
| 单位换算 `science.unit` | 先选物理量，再选原单位和目标单位。支持温度、压强、存储等 12 类。 | 一次 1000 个数，支持空白或逗号分隔。千位分隔符需去掉。 |
| 函数绘图 `science.plot` | 输入 `sin(x)` 或 `y = x^2`，每行一条曲线。可调整端点、采样点和角度制。 | 1 至 4 条曲线，各 2 至 1001 点。采样间按直线连接，定义域不连续时请分区间绘图。 |
| LaTeX 公式预览 `science.latex` | 直接输入数学表达式，支持 `$$...$$` 和 `\[...\]` 等分隔符。 | 单个公式最多 4096 个字符。限制宏展开和尺寸，禁用外部图片、链接和 HTML 命令。 |

计算器仅接受指定的实数、变量、常量和数学函数。解析树最多 128 个节点、深度最多 24 层。表达式不作为 JavaScript 执行。跨端共用的函数清单见[桌面计算工具说明](science.md)。

## CSV、TSV、JSON 和 XLSX

| 工具 | 操作 |
| --- | --- |
| 数据表预览 `science.preview` | 选择一个文件，可指定起始行和显示行数，每次最多显示 120 行。CSV 文件内带换行的引号字段按单个单元格读取。 |
| 数据清洗 `science.clean` | 依次清理首尾空格、移除空行、按指定列或整行去重、填补空白。去重保留首条记录，原始顺序不变。 |
| 表格格式转换 `science.convert` | 导出 CSV、TSV、JSON 对象数组或 XLSX 工作簿。默认保留文本，可按需将普通数字文本转为数值。前导零编号和超过 15 位的数字字符串保持原样。 |
| 描述性统计 `science.stats` | 按列计算有效数、缺失、非数值、均值、中位数、标准差、四分位数、极值和合计。可切换总体和样本标准差，只有一项时样本标准差留空。 |
| 表格生成图表 `science.chart` | 支持柱状、折线、散点。选择一个文件、最多 500 行和 4 个数值列，横轴按行序等距显示。横轴填 0 时使用行号。 |

列名或列号均可，从 1 开始，多列用逗号分隔。起始数据行不计表头。CSV 和 TSV 默认按 BOM 判断 UTF-8、UTF-16 LE 或 BE，无 BOM 时默认 UTF-8，旧式中文表格可手动选 GB18030。分隔符可选逗号、制表符、分号或竖线。导出的 CSV 和 TSV 使用 UTF-8 BOM，疑似电子表格公式加单引号。

JSON 使用 UTF-8，仅接受扁平对象数组或二维数组。缺失字段补空，空列名或重名列会自动区分。超过安全整数范围的编号按字符串保留，旧浏览器无法精确保留时会提示先把编号改为字符串。用于统计或绘图的数值仍受双精度浮点数限制。

每个输入文件最多 2 MB、5000 行和 80 列。CSV、TSV、JSON 最多 8 万个单元格，XLSX 最多 2.4 万个单元格，单元格限制计入表头。批量任务每次最多 6 份文件，输入合计最多 8 MB，导出合计最多 12 MB。按文件顺序解码和处理。正在运行的同步解析可在阶段间取消。遇到超限或错误会提示文件名和原因。

## Excel 数据工作簿

打开 XLSX 时，工作表名称留空会选首张可见工作表。先用数据表预览查看工作表名称，再在其他工具中填入完整表名。隐藏表需显式指定名称。如果数据第一行不是表头，可以取消首行作为列名，工具会生成编号列名。

- 仅处理普通 XLSX 中选定的一张数据工作表，支持共享字符串、内联文本、数字、布尔、错误值、空格和稀疏单元格。富文本合并为纯文本，超链接只读取显示值，不访问目标。公式仅读取文件中的缓存值，未缓存时保留能取到的公式文本。缺少缓存且没有可读文本的共享公式会提示重新计算并保存。
- 数字使用底层数值，百分比 `50%` 通常会读成 `0.5`。日期支持 [Excel 的 1900 和 1904 日期系统](https://support.microsoft.com/en-us/excel/date-systems-in-excel)。常用日期、时刻和日期时间格式转为不带时区的 ISO 文本。为对齐历史 Excel 显示，1900 系统中的序号 60 保留为 `1900-02-29`，这是 [Excel 的历史兼容行为](https://learn.microsoft.com/en-us/office/troubleshoot/excel/wrongly-assumes-1900-is-leap-year)。自定义格式仅识别常见日期与时刻标记，复杂格式和累计时长可能保留为数值。
- 导出新工作簿仅含一张名为“数据”的表，首行着色并冻结，有数据时添加筛选。字符串以文字写入，来自公式的文本不会被激活。16 位以上的整数标识按文本保留。原表公式、合并、原样式、图片、图表、批注及其他工作表不会写入副本。
- 每份 XLSX 输入和输出最多 2 MB。文件内部最多 16 张工作表、128 个 ZIP 条目、合计展开 8 MB。选中表按包含表头和稀疏位置的矩形范围计算，最多 24000 个单元格、80 列和 5000 行数据。工作表和共享文本各限 4 MB XML，工作簿索引、样式等元数据单份限 512 KB。共享文本最多 24000 项，展开后单表文字总量限制为 2097152 个 UTF-16 代码单元，单个单元格最多 32767 个。
- 仅接受兼容普通 Office Open XML 命名空间的 UTF-8 工作簿。旧版 XLS、加密文件、宏、嵌入对象、外部数据连接和不支持的压缩方式会被拒绝。工具按[文件工具的 ZIP 校验规则](mobile-files.md)检查路径、条目、展开量和 CRC。解析所需 XML 前会拒绝自定义实体、文档类型和外部处理指令。工作簿数据不进入网页的 HTML 文档。

### 方案验证

调研了 [ExcelJS](https://github.com/exceljs/exceljs)、[SheetJS](https://github.com/SheetJS/sheetjs)、[read-excel-file](https://github.com/catamphetamine/read-excel-file) 和 [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser)。真实 Edge 离线验证 ExcelJS 4.4.0 的 `exceljs.bare.min.js` 和 `exceljs.min.js` 均可读取和写出带日期与公式缓存的工作簿。对应体积为 862631 和 947702 字节，gzip 后为 237770 和 257676 字节。手机运行包没有引入这两个版本。

当前实现复用 [fflate](https://github.com/101arrowz/fflate) 0.8.4（MIT）、现有 ZIP 校验、浏览器 [DOMParser](https://developer.mozilla.org/en-US/docs/Web/API/DOMParser/parseFromString) 和原始 Deflate 解码。读取和写入分别按需加载。表格子集依据 Microsoft 的[工作簿结构](https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document)、[取值规则](https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/how-to-retrieve-the-values-of-cells-in-a-spreadsheet)及[数字格式说明](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.spreadsheet.numberingformat?view=openxml-3.0.1)实现。

## 早期九项本地工具的独立验证记录

- [math.js](https://github.com/josdejong/mathjs) 15.3.0，Apache-2.0。按 [官方分包建议](https://mathjs.org/docs/custom_bundling.html) 动态载入数值解析、统计和单位模块，浏览器预构建版也验证了相同的具名接口。
- [KaTeX](https://github.com/KaTeX/KaTeX) 0.19.3，MIT。按 [渲染 API](https://katex.org/docs/api.html) 验证公式，界面负责排版和字体。
- [Node CSV](https://github.com/adaltas/node-csv)，MIT。分别按需载入 [csv-parse 7.0.3](https://csv.js.org/parse/distributions/browser_esm/) 和 [csv-stringify 6.9.0](https://csv.js.org/stringify/distributions/browser_esm/) 的浏览器 ESM 入口。
- 2026-12-27 在真实 Edge 159.0.4402.78 的 390 × 844 触摸视口离线执行 `node --test tests/mobile-science*.mjs`，18 组全部通过。再给测试进程指定 `SUPER_SLIME_TEST_SCIENCE_UMD=1`，用本机 npm 中的官方浏览器预构建文件替代数学和公式 ESM，18 组也全部通过。使用内存中的模拟页面和真实浏览器文件 API，未发出外部网络请求。未验证真机或系统下载面板。
- 覆盖 9 个工具的实际结果、导出回读、中文空格名称、UTF-16 和 GB18030、长编号、含前置空白和全角符号的公式、超限、错误输入、批量、取消和源文件完整性。另用独立的 Node 版 ExcelJS 4.4.0 生成并回读工作簿。验证了隐藏表选择、公式缓存、富文本、日期和时间、多表转换、原样文字、长整数、XML 与宏拒绝、实际 24000 个单元格的写出和分页回读。共享 ZIP 代码的 12 组文件测试通过。桌面科研 21 组本地及打包进程测试通过，联网 DOI 例按默认跳过。手机端和桌面端严格类型检查通过。
- 独立 ESM 分块使用 esbuild、chrome120 和压缩配置，入口及初始静态依赖共 25677 字节，全部 14 个分块共 923300 字节，逐块 gzip 后共 284077 字节。不含界面、绘图组件和排版字体。已检查打包依赖图，不引入 ExcelJS、Citation.js 或 DOI 代码。
