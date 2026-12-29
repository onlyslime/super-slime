# 第三方声明原件与维护

此目录保留已核验的许可、版权说明、必要的发布元数据与来源。部分资料仅用于评估按需安装的组件。用户发行包使用构建期筛选的 `dist/licenses/`，无需携带整个调查档案。具体分发边界见 [Windows 组件许可复核](../license-review.md)。

## 如何复核

从源码根目录执行以下命令。前两条需先按项目说明安装已锁定的 npm 依赖并完成同版本发布构建。

```powershell
node scripts/licenses.mjs
node scripts/licenses.mjs --check
py -B research/verify.py
```

- 前两条根据 `.cache/build-release.json` 的输出贡献、额外复制的字体和 WebView2 SDK 文件生成并检查随包清单。生成器保留 npm 包中的 LICENSE、NOTICE、COPYING、AUTHORS 等文件。原包有多种许可或存在内嵌声明时，脚本还检查特定的声明文件、源码注释和字体元数据。
- 仅有 `.cache/build-dev.json` 时生成的开发清单不覆盖所有服务端依赖。生产归档使用发布构建的结果。
- [原件索引](SOURCES.json) 的各条记录提供来源 URL、文件或成员路径、字节数与 SHA-256。仓库以原始字节保留上游文本，避免换行转换影响摘要。合并归档 `dist/licenses/manifest.json` 中的偏移量按字节计算。
- Node 运行程序由便携版打包步骤单独处理，使用与实际运行程序同一官方归档的完整 LICENSE。此目录下的 Node 24.14.0 文件只用于复核开发环境。

## 预先内联到上游发布物的代码

docx 与 DOMPurify 在发布之前已把其他依赖编入 JS 文件。本地构建的模块输入表无法单独列出这些代码。补充原文保存于 `vendored/`，在索引中通过 `vendorOf` 记录所属发布物。

| 发布物 | 确定来源 | 核对内容 |
|---|---|---|
| [docx 9.21.0](https://registry.npmjs.org/docx/9.21.0) | [上游锁文件](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | `dist/index.mjs` 和 `dist/html.mjs` 注释中的 14 个包路径，区分同名不同版本的 entities。另提取改编自 stream-browserify 的 MIT 许可头 |
| [DOMPurify 3.5.2](https://registry.npmjs.org/dompurify/3.5.2) | [上游锁文件](https://github.com/cure53/DOMPurify/blob/cca1200842c1ceaa4c427ae82a7059f558c60213/package-lock.json) | `dist/purify.es.mjs` 的 regenerator-runtime 注释指向 Babel helpers，保留其 MIT 许可和 Facebook 署名 |

升级时按 npm 版本元数据中的 gitHead 定位上游锁文件。逐个对照 `packageKey`、版本和归档来源。只从官方 npm 注册表取得相应 tarball，先将下载内容的 SHA-512 转为 Base64 并与上游锁文件匹配，再读取许可成员。已收录的 `sourceLock`、`source`、`integrity` 与 `member` 可用于恢复原件。变更前应重新确认包内实际引用的内嵌模块，不能沿用旧版的依赖推断。

## 其他特殊来源

- [Adobe 14 套核心字体度量说明](pdf-standard-fonts/Adobe-AFM-readme.txt) 取自 [Matplotlib v3.10.8 留存原件](https://github.com/matplotlib/matplotlib/blob/v3.10.8/lib/matplotlib/mpl-data/fonts/pdfcorefonts/readme.txt)，包括其来源说明以及 Adobe 的原始分发条款。@pdf-lib/standard-fonts 已将度量表转换为压缩 JSON。归档脚本逐个读取其 Notice 字段，保留版权和商标声明并标明格式变化。脚本中的 LicenseRef-Adobe-Core14-AFM 对应这份文件。
- [@nodable/entities 3.1.0](https://registry.npmjs.org/@nodable%2fentities/3.1.0) 的发布包声明 MIT，许可全文来自 [同一 Git 提交](https://github.com/nodable/val-parsers/blob/ac48e7ea591da372be023a481875c747535812b3/LICENSE)。
- saxes 5.0.1 的许可证与贡献者来自 [对应版本标签](https://github.com/lddubeau/saxes/tree/v5.0.1)。MIT 模板来自 [SPDX 许可文本](https://github.com/spdx/license-list-data/blob/main/text/MIT.txt)，用于补全已明确声明 MIT 的条款。实际作者字段直接取自原包，模板不提供新的版权归属。
- `fluent-color/` 属于历史方案留档。当前构建只使用 Lucide 图标及其中源自 Feather 的部分，完整许可从 lucide-react 包直接取得。
- [Canvas Rust 声明索引](canvas-native/rust/SOURCES.json) 按 SBOM 中原始包的 SHA-256 复核并按内容去重。缺少归档或独立声明的项由离线校验脚本列出。Canvas 为按需安装组件，其声明核查范围不等于完成全部二进制再分发审查。
