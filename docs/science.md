# super-slime 科研与数据工具

科研分类提供 12 个工具。文件处理、数学计算、预览和文献整理都在本机完成。DOI 查询的默认动作是检查编号格式，只有本次勾选同意联网时才向 Crossref 发送一个 DOI。没有收费接口或本地数据库账户要求。

## 计算与绘图

| 工具 | 使用方法 | 限制 |
| --- | --- | --- |
| 科学计算器 `science.calculator` | 每行写一个算式，按顺序返回数值。可在三角函数中切换角度制与弧度制。 | 每次 64 行，每行 320 个字符。双精度实数，显示 1 到 15 位有效数字。 |
| 单位换算 `science.unit` | 先选物理量，再选原单位和目标单位。以空格、换行或逗号分隔数值，支持科学计数法。 | 每批 1000 个数。逗号按分隔符处理，输入请去掉千位分隔符。 |
| 函数绘图 `science.plot` | 每行输入一条关于 `x` 的函数，如 `sin(x)`、`f(x) = x^2`。指定横轴区间和采样点数。 | 最多 4 条曲线，每条 2 到 1001 点。区间为闭区间，端点绝对值不超过 10¹²。 |
| LaTeX 公式预览 `science.latex` | 输入单个数学公式，可直接粘贴 `$$...$$`、`$...$`、`\[...\]` 或 `\(...\)`。 | 最多 4096 个字符。使用本地 KaTeX，限制宏展开和尺寸，禁用外部链接、图片与 HTML 命令。 |

**计算示例**

```text
sqrt(3^2+4^2)
sin(pi/6)
log(1024,2)
5!
```

在默认弧度制下依次返回 5、0.5、10、120。常量支持 `pi`、`π`、`e` 和 `tau`。常用函数有 `abs`、`sqrt`、`cbrt`、`pow`、`exp`、`ln`、`log`、`log2`、`log10`、`min`、`max`、`hypot`、`sin`、`cos`、`tan` 和反三角函数。阶乘限定在 0 至 170 的整数。计算使用浮点数，不能保证小数运算绝对精确。

函数绘图按等距样本连线，遇到无穷大或非实数的采样点会提示所在位置。跨过间断点的连线可能造成错误观感。例如绘制 `1/x` 时可以分两次分别选取区间 `[-5,-0.1]` 与 `[0.1,5]`。

单位支持长度、质量、时间、面积、体积、速度、温度、角度、能量、功率、压强和数据量。温度按温标读数换算。数据量区分十进制和二进制前缀，1 GiB 等于 1024 MiB。

## 用表格完成一次分析

1. 用 **数据表预览** 选择文件，核对表头、工作表和分隔符。没有表头时关闭“首行作为列名”。旧版中文 CSV 若显示乱码，试选 GB18030 / GBK。
2. 用 **数据清洗** 生成副本。默认依次去除文本首尾空格、移除空行、按整行去重。可填写唯一编号列作为去重依据，并指定空值填充值。去重保留同组的第一条记录，每个文件独立处理。
3. 用 **描述性统计** 输入指定列名或列号。缺失值与非数字单独计数，统计量仅使用有效数字。样本标准差使用 n − 1，总体标准差使用 n。单一样本不显示样本标准差。
4. 用 **表格生成图表** 指定横轴和数值列。选取连续的一段数据行，可使用柱状图、折线图和散点图。缺失值可以跳过整行或在首个问题行停止。
5. 用 **数据格式转换** 批量导出为 XLSX、UTF-8 CSV、TSV 或 JSON 对象数组。转换和清洗产生的新文件均可作为工作流下一步输入。

| 工具标识 | 输入 | 输出 |
| --- | --- | --- |
| `science.preview` | 单个 CSV、TSV、JSON 或 XLSX | 每次预览 1 至 300 行，起始位置从第一条数据行计数 |
| `science.clean` | 最多 12 个表格文件 | 每个输入一份清洗副本，汇总移除和填空的数量 |
| `science.convert` | 最多 12 个表格文件，可混合格式 | 每个输入一份数据副本 |
| `science.stats` | 最多 12 个表格文件 | 有效数、缺失、非数值、均值、中位数、标准差、极值、四分位数与合计 |
| `science.chart` | 单个表格文件 | 最多 1000 行、4 个数值系列和一列标签，按原始行序等距显示横轴 |

推荐工作流为 **数据清洗 → 描述性统计**，中间格式可选 XLSX。对缺失实验值请保留空白。将缺失值补为零会改变均值、标准差等统计结果。

### 格式与边界

- 每个文件最多 8 MB。每张表最多 2 万条数据行、256 列、20 万个单元格，单元格文本最多 32767 个字符。XLSX 额外检查整个工作簿的单元格数、ZIP 条目数、解压后体积和 CRC。工作簿解压后上限为 32 MB。
- Excel 仅支持 XLSX。默认选择第一张可见工作表，也可输入准确的工作表名称。读取数据时保留公式缓存值，缺少缓存时尽量保留公式文字。缓存可能过期。程序不执行公式、宏或外部链接。日期统一为 ISO 形式。导出新建工作簿，只写入列名和数据，不复制源样式、图像、批注、宏或其他工作表。
- CSV 默认逗号分隔，TSV 默认制表符分隔。支持分号与竖线。默认识别 UTF-8、UTF-16 LE 和 UTF-16 BE 的 BOM。CSV 与 TSV 导出时为疑似公式的文本加前导单引号，保留普通负数。Excel 会自动判断 CSV 中的数字和日期类型。保留前导零的编号宜选择 XLSX 或 JSON 并保持数字推断关闭。
- JSON 支持无嵌套的对象数组及二维数组。对象数组按键名合并列，缺失字段补空。超过 JavaScript 安全整数范围的整型编号保留源文字。重复表头会添加数字后缀，空列名会生成“列1”等名称。
- 列选择器接受列名或以 1 开始的列号，多列用中英文逗号分隔。名称全为数字或包含逗号时用列号。绘图横轴填 0 可使用源数据行号。当前图表的散点按类别定位，连续不等距的数值横轴请先处理间距。

## 文献

**BibTeX 文献整理** `science.bibtex` 接受粘贴内容。**合并文献库** `science.bibliography` 合并最多 24 个 UTF-8 编码的 .bib 或 .bibtex 文件。可按题名、作者、年份、引用键及 DOI 筛选，按年份、标题和引用键排序。去重规则可选引用键或 DOI。按 DOI 去重时忽略大小写及常见 DOI 网址前缀，缺失 DOI 时回退到引用键。

两项文献工具合计输入上限均为 2 MB 和 1000 条记录，表格最多预览 200 条。BibTeX 导出保留解析到的中文与自定义字段，会重排空白和字段格式。注释不保留，`@string` 和 `@preamble` 需先手动展开。CSL JSON 仅包含可以映射到 CSL 的字段。工具只调用两个具名的同步 BibTeX 解析器，文献中的 URL、DOI 不会触发网络请求。

**DOI 文献查询** `science.doi` 接受单个纯 DOI，例如 `10.1038/nphys1170`。不填写 `https://doi.org/`、`doi:` 或其他文字。默认只做本地格式检查，不能确认文献是否存在。勾选当次确认后，工具访问 [Crossref 官方 HTTPS 接口](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)，按返回的字段展示题名、作者、刊名、日期与出版机构。只发送该编号及普通 HTTP 请求头。拒绝重定向，超时 15 秒，响应上限 2 MB，不自动重试。未在 Crossref 注册的记录可能查不到。旧式 DOI 中部分特殊字符不在支持范围内。

## 开源组件选型

星数和维护信息取自本次 [GitHub 调研记录](../OPEN_SOURCE_RESEARCH.md)，采集日为 2026-12-27。打包许可证和完整版权声明见 [第三方清单](../THIRD_PARTY_LICENSES.md)。

| 来源 | 版本和许可证 | 选择依据 |
| --- | --- | --- |
| [math.js](https://github.com/josdejong/mathjs)，约 1.51 万星 | 15.3.0，Apache-2.0 | 复用 [表达式解析器](https://mathjs.org/docs/expressions/security.html)、[单位库](https://mathjs.org/docs/datatypes/units.html) 和统计函数。仅求值允许的实数节点，限制节点数和深度，不开放编程语法。 |
| [KaTeX](https://github.com/KaTeX/KaTeX)，约 2.06 万星 | 0.19.3，MIT，字体许可单列 | 本机排版，按 [渲染选项](https://katex.org/docs/options.html) 限制扩展。仅覆盖 KaTeX 语法。 |
| [Apache ECharts](https://github.com/apache/echarts)，约 6.81 万星 | 6.1.0，Apache-2.0 | 插件传递有限的图表数据，由主界面按需加载绘图组件。 |
| [Node CSV](https://github.com/adaltas/node-csv)，约 4292 星 | csv-parse 7.0.3、csv-stringify 6.9.0，MIT | 处理引号、换行和多种分隔符，复用 [公式防护](https://csv.js.org/stringify/options/escape_formulas/) 并保护前置空格。 |
| [ExcelJS](https://github.com/exceljs/exceljs)，约 1.55 万星 | 4.4.0，MIT | 支持工作簿读写。选用 [文档模块入口](https://github.com/exceljs/exceljs/blob/master/lib/doc/workbook.js)，避开未使用的流式依赖。维护节奏较慢，工作簿读取需限量。 |
| [yauzl](https://github.com/thejoshwolfe/yauzl)，约 836 星 | 3.4.0，MIT | 用 ZIP 目录与逐条读取预检 XLSX，原始文件无需解压至磁盘。 |
| [Citation.js](https://github.com/citation-js/citation-js)，约 218 星 | core 和 plugin-bibtex 0.9.0，MIT | [具名 BibTeX 解析器](https://github.com/citation-js/citation-js/blob/main/packages/plugin-bibtex/src/input/index.js) 支持本地转换。默认格式器对 Unicode 和自定义字段保留不完整，BibTeX 输出据原始解析字段构造。 |

## 复测

```powershell
node --import tsx --test --test-concurrency=1 tests/science*.test.ts
```

只有显式设置 `$env:SUPER_SLIME_TEST_CROSSREF='1'` 才运行真实网络测试，查询固定公开示例 `10.1038/nphys1170`。常规离线测试可验证未同意不发请求、非法输入被拒绝、重定向策略、错误状态、内容限额及 DOI 匹配。

打包测试默认在独立临时目录创建压缩分块的 worker 和插件。可设置 `SUPER_SLIME_TEST_WORKER` 和 `SUPER_SLIME_TEST_NODE` 指向已构建的 worker.mjs 和 node.exe，直接验证现有发行文件。

2026-12-27 在 Windows 11 x64 上完成 18 组功能测试和 4 组隔离进程测试。通过 Node.js 24.24.0 验证压缩分块产物、12 项工具、中文空格路径、同名文件保护、批处理、工作流、取消、原始数据未变及进程退出。首次对压缩产物测试发现 Citation.js 仅暴露默认导出，修复导入后，功能和进程用例全部通过。真实 Crossref 用例取得所选 DOI 的正确题名、年份和记录编号。图表数据与公式排版已验证，界面显示效果由整体验收记录。
