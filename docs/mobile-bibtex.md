# 手机端 BibTeX 文献整理

在「工具 → 数据与计算」中选择「BibTeX 文献整理」或「合并文献库」。这两项工具都可离线使用。文献中的 DOI 和网址只作为字段读取，不会访问链接或上传内容。

如需查找文献，打开 [DOI 文献工具](mobile-science.md)。检查编号在本机完成。点「查询文献」并在系统对话框确认后，才会向 Crossref 发送该 DOI。每次查询都需确认。

| 工具 | 输入 | 保存结果 |
|---|---|---|
| BibTeX 文献整理 `science.bibtex` | 粘贴条目，或先点「示例」 | 可复制整理后的文本，也可点下方带扩展名的结果文件另存 |
| 合并文献库 `science.bibliography` | 选择 1 至 24 个 UTF-8 编码的 `.bib` 或 `.bibtex` 文件 | 按选择顺序合并，点「整理后的文献」保存副本。原文件保持不变 |

## 使用方法

1. 先选择文献。筛选关键词会匹配标题、作者或编者、年份、引用键及 DOI。留空时保留全部。
2. 根据需要启用去重。按引用键区分大小写。按 DOI 去重会忽略大小写和常见的 DOI 网址前缀，缺少 DOI 时再比较引用键。先筛选、后去重，同组保留输入中的第一条。
3. 选择输入顺序、年份降序、标题顺序或引用键顺序。排序在去重后进行。出现「重复引用键待核对」时，请检查不同文献是否使用了相同引用键。
4. 将结果另存为 BibTeX、CSL JSON 或每行一个引用键的纯文本。保留自定义字段时请选择 BibTeX。CSL JSON 面向其他引文工具，某些自定义字段没有对应的 CSL 属性。

示例中按 DOI 去重将保留第一条。以下 DOI 和文献仅用于演示。

```bibtex
@article{lin2025, title={温度观测 {A} 组}, author={林, 青}, year=2025, doi={10.1000/Example}}
@article{copy, title={观测记录副本}, year=2025, doi={https://doi.org/10.1000/example}}
```

## 输入和导出的边界

- 每批最多 1,000 条记录，输入合计不超过 2 MiB。文本输入框另有 200 万字符上限。整理结果正文最多 8 MiB，另存文件末尾增加一个换行。预览最多 200 行，每个单元格最多显示 2,048 个字符，完整导出不受预览行数限制。
- 关键词最多 256 个字符，引用键最多 200 个字符，每条最多 128 个字段，嵌套大括号深度最多 48。建议使用常规 BibTeX 条目，把文字字段放在大括号或引号中。
- 先展开 `@string` 和 `@preamble`。导出时会统一排版，注释、宏、原始引号和部分 BibLaTeX 专属语义无法保留。本工具不生成期刊排版引文，也不在线补全文献。
- 文件读取、解析或整理失败时不会输出部分结果。长任务可在读取前、文件之间、筛选和导出阶段取消。单份文献库的 Citation.js 解析为同步调用，取消将在下一次检查时生效。

## 实现与开源选型

[移动适配器](../mobile/plugins/bibtex.ts) 只处理文件选择后的数据、参数校验、进度、取消和 Blob 导出。[桌面适配器](../src/plugins/science/bibliography.ts) 继续使用受控的本地路径和独立输出目录。两端共用 [解析、校验、筛选和序列化代码](../src/shared/bibliography.ts)。

- 采用 [Citation.js 0.9.0](https://github.com/citation-js/citation-js/tree/v0.9.0) 的核心和 [BibTeX 插件](https://github.com/citation-js/citation-js/blob/v0.9.0/packages/plugin-bibtex/src/input/index.js)。[同步输入接口](https://github.com/citation-js/citation-js/blob/v0.9.0/packages/core/src/plugins/input/data.js) 显式指定 `@bibtex/text` 与 `@bibtex/entries+list`。通用输入检测和在线标识符解析未启用。
- 相关运行依赖为 [@citation-js/core 0.9.0](https://registry.npmjs.org/@citation-js%2fcore/0.9.0)、[plugin-bibtex 0.9.0](https://registry.npmjs.org/@citation-js%2fplugin-bibtex/0.9.0)、[date 0.5.1](https://registry.npmjs.org/@citation-js%2fdate/0.5.1)、[name 0.4.2](https://registry.npmjs.org/@citation-js%2fname/0.4.2)、[sync-fetch-undici 0.7.1](https://registry.npmjs.org/sync-fetch-undici/0.7.1) 和 [moo 0.5.3](https://registry.npmjs.org/moo/0.5.3)。前五项为 MIT，moo 为 BSD-3-Clause。date 和 name 的 npm 作者字段与通用 MIT 条款由 [清单脚本](../scripts/licenses.mjs) 保留。浏览器依赖中存在网络接口的兼容代码，两个工具都只调用指定的本地解析器。
- 对照 [citation-js 0.9.0 完整浏览器发行物](https://registry.npmjs.org/citation-js/-/citation-js-0.9.0.tgz)，其中 `build/citation.min.js` 为 2,911,286 字节，gzip 后 604,683 字节，还包含额外插件。也评估了 [Better BibTeX 解析器](https://github.com/retorquere/bibtex-parser)。当前方案复用已锁定的桌面依赖和 CSL 转换，未引入新包。两项工具独立打包后的实测为 132,922 字节，gzip 级别 9 后为 44,743 字节。此值包含移动适配器和共享逻辑，整包增量会受模块复用影响。

## 2026-12-27 本地文献整理回归

在项目根目录运行以下命令。浏览器测试默认寻找 Windows 上的 Edge，也可在测试进程中指定 `SUPER_SLIME_TEST_EDGE`。

```powershell
node --test tests/mobile-bibtex.test.mjs
node --import tsx --test tests/science-references.test.ts tests/science-worker.test.ts
npm.cmd run typecheck:mobile
npm.cmd run typecheck
```

[移动专项](../tests/mobile-bibtex.test.mjs) 使用 Edge 159.0.4402.78、390 × 844 触屏上下文、内存页面、严格 CSP 和离线模式。7 组通过，核对了两端三种格式的输出、中文空格文件名、UTF-8 BOM、回读、过滤去重、异常输入、24 个文件、1,000 条记录、取消后重试及零网络调用。另用 [桌面引用测试](../tests/science-references.test.ts) 和 [打包进程测试](../tests/science-worker.test.ts) 验证桌面同步解析和分块加载。真实 Crossref 查询保持禁用。此次浏览器测试未操作 Android 真机。
