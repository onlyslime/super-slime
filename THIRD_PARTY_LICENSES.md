# super-slime 第三方组件与许可

本清单由 scripts/licenses.mjs 根据 esbuild 输出、package-lock.json、宿主 SDK 和单独复制的界面资源生成。
发布构建。共核对 108 个 npm 包版本，其中 7 个仅供按需获取的组件使用。另含 WebView2 SDK 声明。

## 查阅与复核

- 发行目录 licenses/THIRD_PARTY_NOTICES.txt 合并保留许可、版权、作者及必要补充声明。licenses/manifest.json 记录源包、完整性、集成位置、原文 SHA-256 与字节偏移量。WebView2 的 LICENSE 和 NOTICE 另有独立文件。
- 随包清单依据实际交付的后台模块、界面和单独复制的 Nunito 可变字体生成。按需获取的原件和依赖单列。相同包的相同版本按归档完整性合并。纯开发依赖和仅解析但未输出的输入不计入随包清单。
- 完成发布构建后执行 node scripts/licenses.mjs 生成清单，随后执行 node scripts/licenses.mjs --check 核对构建输出和许可原件。此步骤完全离线。更换组件版本、编译选项、发行平台或改为自带外部二进制时需要重新核对。

## 运行环境

- 后台优先使用本机 Node.js 24 或更新版本。缺少时，按需下载 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/) Windows x64 官方归档，校验后将 node.exe 和对应 [LICENSE](https://github.com/nodejs/node/blob/v24.24.0/LICENSE) 保存在 Data/runtime/ 下。主程序 ZIP 不含 Node.js。
- .NET Framework 4.8 与 WebView2 Evergreen Runtime 由 Windows 本机提供。随包的 WebView2 托管程序集和 x64 Loader 使用下表 SDK 许可。浏览器运行时另见 [微软部署指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)。

## 随包组件

| 组件与来源 | 版本 | 许可表达式或声明 | 集成方式 |
|---|---|---|---|
| [@babel/runtime](https://registry.npmjs.org/@babel/runtime/-/runtime-7.29.20.tgz) | 7.29.20 | MIT | Node 后台 |
| [@citation-js/core](https://registry.npmjs.org/@citation-js/core/-/core-0.9.0.tgz) | 0.9.0 | MIT | Node 后台 |
| [@citation-js/date](https://registry.npmjs.org/@citation-js/date/-/date-0.5.1.tgz) | 0.5.1 | MIT | Node 后台 |
| [@citation-js/name](https://registry.npmjs.org/@citation-js/name/-/name-0.4.2.tgz) | 0.4.2 | MIT | Node 后台 |
| [@citation-js/plugin-bibtex](https://registry.npmjs.org/@citation-js/plugin-bibtex/-/plugin-bibtex-0.9.0.tgz) | 0.9.0 | MIT | Node 后台 |
| [@fast-csv/format](https://registry.npmjs.org/@fast-csv/format/-/format-4.3.5.tgz) | 4.3.5 | MIT | Node 后台 |
| [@fast-csv/parse](https://registry.npmjs.org/@fast-csv/parse/-/parse-4.3.6.tgz) | 4.3.6 | MIT | Node 后台 |
| [@fontsource-variable/nunito](https://registry.npmjs.org/@fontsource-variable/nunito/-/nunito-6.0.0.tgz) | 6.0.0 | OFL-1.1 | 本地字体 |
| [@mixmark-io/domino](https://registry.npmjs.org/@mixmark-io/domino/-/domino-2.3.0.tgz) | 2.3.0 | (BSD-2-Clause AND MIT) | Node 后台 |
| [@nodable/entities](https://registry.npmjs.org/@nodable/entities/-/entities-3.1.0.tgz) | 3.1.0 | MIT | Node 后台 |
| [@pdf-lib/upng](https://registry.npmjs.org/@pdf-lib/upng/-/upng-1.0.1.tgz) | 1.0.1 | MIT | Node 后台、按需获取 |
| [@xmldom/xmldom](https://registry.npmjs.org/@xmldom/xmldom/-/xmldom-0.8.15.tgz) | 0.8.15 | MIT | Node 后台 |
| [anynum](https://registry.npmjs.org/anynum/-/anynum-1.0.1.tgz) | 1.0.1 | MIT | Node 后台 |
| [base64-js](https://registry.npmjs.org/base64-js/-/base64-js-1.5.1.tgz) | 1.5.1 | MIT | Node 后台 |
| [buffer-crc32](https://registry.npmjs.org/buffer-crc32/-/buffer-crc32-1.0.0.tgz) | 1.0.0 | MIT | Node 后台 |
| [colord](https://registry.npmjs.org/colord/-/colord-2.14.1.tgz) | 2.14.1 | MIT | Node 后台、WebView2 界面 |
| [complex.js](https://registry.npmjs.org/complex.js/-/complex.js-2.4.2.tgz) | 2.4.2 | MIT | Node 后台 |
| [core-util-is](https://registry.npmjs.org/core-util-is/-/core-util-is-1.0.3.tgz) | 1.0.3 | MIT | Node 后台 |
| [csv-parse](https://registry.npmjs.org/csv-parse/-/csv-parse-7.0.3.tgz) | 7.0.3 | MIT | Node 后台 |
| [csv-stringify](https://registry.npmjs.org/csv-stringify/-/csv-stringify-6.9.0.tgz) | 6.9.0 | MIT | Node 后台 |
| [dayjs](https://registry.npmjs.org/dayjs/-/dayjs-1.11.23.tgz) | 1.11.23 | MIT | Node 后台 |
| [decimal.js](https://registry.npmjs.org/decimal.js/-/decimal.js-10.6.0.tgz) | 10.6.0 | MIT | Node 后台 |
| [diff](https://registry.npmjs.org/diff/-/diff-10.0.1.tgz) | 10.0.1 | BSD-3-Clause | Node 后台、WebView2 界面 |
| [dijkstrajs](https://registry.npmjs.org/dijkstrajs/-/dijkstrajs-1.0.3.tgz) | 1.0.3 | MIT | Node 后台 |
| [dingbat-to-unicode](https://registry.npmjs.org/dingbat-to-unicode/-/dingbat-to-unicode-1.0.2.tgz) | 1.0.2 | BSD-2-Clause | Node 后台 |
| [docx](https://registry.npmjs.org/docx/-/docx-9.21.0.tgz) | 9.21.0 | MIT | Node 后台、按需获取 |
| [domelementtype](https://registry.npmjs.org/domelementtype/-/domelementtype-3.0.0.tgz) | 3.0.0 | BSD-2-Clause | Node 后台 |
| [domhandler](https://registry.npmjs.org/domhandler/-/domhandler-6.0.1.tgz) | 6.0.1 | BSD-2-Clause | Node 后台 |
| [dompurify](https://registry.npmjs.org/dompurify/-/dompurify-3.5.2.tgz) | 3.5.2 | (MPL-2.0 OR Apache-2.0) | WebView2 界面 |
| [echarts](https://registry.npmjs.org/echarts/-/echarts-6.1.0.tgz) | 6.1.0 | Apache-2.0 | WebView2 界面 |
| [entities](https://registry.npmjs.org/entities/-/entities-8.1.0.tgz) | 8.1.0 | BSD-2-Clause | Node 后台 |
| [escape-latex](https://registry.npmjs.org/escape-latex/-/escape-latex-1.2.0.tgz) | 1.2.0 | MIT | Node 后台 |
| [exceljs](https://registry.npmjs.org/exceljs/-/exceljs-4.4.0.tgz) | 4.4.0 | MIT | Node 后台 |
| [fast-csv](https://registry.npmjs.org/fast-csv/-/fast-csv-4.3.6.tgz) | 4.3.6 | MIT | Node 后台 |
| [fast-xml-builder](https://registry.npmjs.org/fast-xml-builder/-/fast-xml-builder-1.3.4.tgz) | 1.3.4 | MIT | Node 后台 |
| [fast-xml-parser](https://registry.npmjs.org/fast-xml-parser/-/fast-xml-parser-5.12.2.tgz) | 5.12.2 | MIT | Node 后台 |
| [fflate](https://registry.npmjs.org/fflate/-/fflate-0.8.4.tgz) | 0.8.4 | MIT | Node 后台 |
| [fraction.js](https://registry.npmjs.org/fraction.js/-/fraction.js-5.2.1.tgz) | 5.2.1 | MIT | Node 后台 |
| [fuse.js](https://registry.npmjs.org/fuse.js/-/fuse.js-7.5.0.tgz) | 7.5.0 | Apache-2.0 | Node 后台、WebView2 界面 |
| [htmlparser2](https://registry.npmjs.org/htmlparser2/-/htmlparser2-12.0.0.tgz) | 12.0.0 | MIT | Node 后台 |
| [iconv-lite](https://registry.npmjs.org/iconv-lite/-/iconv-lite-0.7.3.tgz) | 0.7.3 | MIT | Node 后台 |
| [immediate](https://registry.npmjs.org/immediate/-/immediate-3.0.6.tgz) | 3.0.6 | MIT | Node 后台 |
| [inherits](https://registry.npmjs.org/inherits/-/inherits-2.0.4.tgz) | 2.0.4 | ISC | Node 后台、按需获取 |
| [is-unsafe](https://registry.npmjs.org/is-unsafe/-/is-unsafe-2.0.4.tgz) | 2.0.4 | MIT | Node 后台 |
| [isarray](https://registry.npmjs.org/isarray/-/isarray-1.0.0.tgz) | 1.0.0 | MIT | Node 后台 |
| [javascript-natural-sort](https://registry.npmjs.org/javascript-natural-sort/-/javascript-natural-sort-0.7.1.tgz) | 0.7.1 | MIT | Node 后台 |
| [jszip](https://registry.npmjs.org/jszip/-/jszip-3.10.2.tgz) | 3.10.2 | (MIT OR GPL-3.0-or-later) | Node 后台 |
| [katex](https://registry.npmjs.org/katex/-/katex-0.19.3.tgz) | 0.19.3 | MIT AND Apache-2.0 AND OFL-1.1 | WebView2 界面、按需获取 |
| [lie](https://registry.npmjs.org/lie/-/lie-3.3.0.tgz) | 3.3.0 | MIT | Node 后台 |
| [lodash.escaperegexp](https://registry.npmjs.org/lodash.escaperegexp/-/lodash.escaperegexp-4.1.2.tgz) | 4.1.2 | MIT | Node 后台 |
| [lodash.groupby](https://registry.npmjs.org/lodash.groupby/-/lodash.groupby-4.6.0.tgz) | 4.6.0 | MIT | Node 后台 |
| [lodash.isboolean](https://registry.npmjs.org/lodash.isboolean/-/lodash.isboolean-3.0.3.tgz) | 3.0.3 | MIT | Node 后台 |
| [lodash.isequal](https://registry.npmjs.org/lodash.isequal/-/lodash.isequal-4.5.0.tgz) | 4.5.0 | MIT | Node 后台 |
| [lodash.isfunction](https://registry.npmjs.org/lodash.isfunction/-/lodash.isfunction-3.0.9.tgz) | 3.0.9 | MIT | Node 后台 |
| [lodash.isnil](https://registry.npmjs.org/lodash.isnil/-/lodash.isnil-4.0.0.tgz) | 4.0.0 | MIT | Node 后台 |
| [lodash.isundefined](https://registry.npmjs.org/lodash.isundefined/-/lodash.isundefined-3.0.1.tgz) | 3.0.1 | MIT | Node 后台 |
| [lodash.uniq](https://registry.npmjs.org/lodash.uniq/-/lodash.uniq-4.5.0.tgz) | 4.5.0 | MIT | Node 后台 |
| [lop](https://registry.npmjs.org/lop/-/lop-0.4.2.tgz) | 0.4.2 | BSD-2-Clause | Node 后台 |
| [lucide-react](https://registry.npmjs.org/lucide-react/-/lucide-react-1.96.0.tgz) | 1.96.0 | ISC AND MIT | WebView2 界面 |
| [mammoth](https://registry.npmjs.org/mammoth/-/mammoth-1.13.1.tgz) | 1.13.1 | BSD-2-Clause | Node 后台 |
| [marked](https://registry.npmjs.org/marked/-/marked-18.4.4.tgz) | 18.4.4 | MIT | Node 后台、WebView2 界面 |
| [mathjs](https://registry.npmjs.org/mathjs/-/mathjs-15.3.0.tgz) | 15.3.0 | Apache-2.0 AND ISC | Node 后台 |
| [moo](https://registry.npmjs.org/moo/-/moo-0.5.3.tgz) | 0.5.3 | BSD-3-Clause | Node 后台 |
| [option](https://registry.npmjs.org/option/-/option-0.2.4.tgz) | 0.2.4 | BSD-2-Clause | Node 后台 |
| [p-queue](https://registry.npmjs.org/p-queue/-/p-queue-10.0.0.tgz) | 10.0.0 | MIT | Node 后台、WebView2 界面 |
| [pako](https://registry.npmjs.org/pako/-/pako-1.0.11.tgz) | 1.0.11 | (MIT AND Zlib) | Node 后台、按需获取 |
| [path-expression-matcher](https://registry.npmjs.org/path-expression-matcher/-/path-expression-matcher-1.6.2.tgz) | 1.6.2 | MIT | Node 后台 |
| [pend](https://registry.npmjs.org/pend/-/pend-1.2.0.tgz) | 1.2.0 | MIT | Node 后台 |
| [pixelmatch](https://registry.npmjs.org/pixelmatch/-/pixelmatch-8.0.0.tgz) | 8.0.0 | ISC | Node 后台 |
| [pngjs](https://registry.npmjs.org/pngjs/-/pngjs-5.0.0.tgz) | 5.0.0 | MIT | Node 后台 |
| [process-nextick-args](https://registry.npmjs.org/process-nextick-args/-/process-nextick-args-2.0.1.tgz) | 2.0.1 | MIT | Node 后台 |
| [qrcode](https://registry.npmjs.org/qrcode/-/qrcode-1.5.4.tgz) | 1.5.4 | MIT | Node 后台 |
| [react-dom](https://registry.npmjs.org/react-dom/-/react-dom-19.3.1.tgz) | 19.3.1 | MIT | WebView2 界面 |
| [react](https://registry.npmjs.org/react/-/react-19.3.1.tgz) | 19.3.1 | MIT | WebView2 界面 |
| [readable-stream](https://registry.npmjs.org/readable-stream/-/readable-stream-2.3.8.tgz) | 2.3.8 | MIT | Node 后台 |
| [readable-stream](https://registry.npmjs.org/readable-stream/-/readable-stream-3.6.2.tgz) | 3.6.2 | MIT | Node 后台 |
| [safe-buffer](https://registry.npmjs.org/safe-buffer/-/safe-buffer-5.1.2.tgz) | 5.1.2 | MIT | Node 后台 |
| [safe-buffer](https://registry.npmjs.org/safe-buffer/-/safe-buffer-5.2.1.tgz) | 5.2.1 | MIT | Node 后台 |
| [safer-buffer](https://registry.npmjs.org/safer-buffer/-/safer-buffer-2.1.2.tgz) | 2.1.2 | MIT | Node 后台 |
| [saxes](https://registry.npmjs.org/saxes/-/saxes-5.0.1.tgz) | 5.0.1 | ISC | Node 后台 |
| [scheduler](https://registry.npmjs.org/scheduler/-/scheduler-0.28.0.tgz) | 0.28.0 | MIT | WebView2 界面 |
| [seedrandom](https://registry.npmjs.org/seedrandom/-/seedrandom-3.0.5.tgz) | 3.0.5 | MIT | Node 后台 |
| [setimmediate](https://registry.npmjs.org/setimmediate/-/setimmediate-1.0.5.tgz) | 1.0.5 | MIT | Node 后台 |
| [string_decoder](https://registry.npmjs.org/string_decoder/-/string_decoder-1.1.1.tgz) | 1.1.1 | MIT | Node 后台 |
| [string_decoder](https://registry.npmjs.org/string_decoder/-/string_decoder-1.4.0.tgz) | 1.4.0 | MIT | Node 后台 |
| [strnum](https://registry.npmjs.org/strnum/-/strnum-2.5.1.tgz) | 2.5.1 | MIT | Node 后台 |
| [sync-fetch-undici](https://registry.npmjs.org/sync-fetch-undici/-/sync-fetch-undici-0.7.1.tgz) | 0.7.1 | MIT | Node 后台 |
| [tslib](https://registry.npmjs.org/tslib/-/tslib-2.3.0.tgz) | 2.3.0 | 0BSD | WebView2 界面 |
| [turndown](https://registry.npmjs.org/turndown/-/turndown-7.2.5.tgz) | 7.2.5 | MIT | Node 后台 |
| [typed-function](https://registry.npmjs.org/typed-function/-/typed-function-4.2.1.tgz) | 4.2.1 | MIT | Node 后台 |
| [underscore](https://registry.npmjs.org/underscore/-/underscore-1.13.9.tgz) | 1.13.9 | MIT | Node 后台 |
| [util-deprecate](https://registry.npmjs.org/util-deprecate/-/util-deprecate-1.0.2.tgz) | 1.0.2 | MIT | Node 后台 |
| [uuid](https://registry.npmjs.org/uuid/-/uuid-8.3.2.tgz) | 8.3.2 | MIT | Node 后台 |
| [whatwg-mimetype](https://registry.npmjs.org/whatwg-mimetype/-/whatwg-mimetype-5.0.0.tgz) | 5.0.0 | MIT | Node 后台 |
| [xml-naming](https://registry.npmjs.org/xml-naming/-/xml-naming-0.3.1.tgz) | 0.3.1 | MIT | Node 后台 |
| [xmlbuilder](https://registry.npmjs.org/xmlbuilder/-/xmlbuilder-10.1.1.tgz) | 10.1.1 | MIT | Node 后台 |
| [xmlchars](https://registry.npmjs.org/xmlchars/-/xmlchars-2.2.0.tgz) | 2.2.0 | MIT | Node 后台 |
| [yaml](https://registry.npmjs.org/yaml/-/yaml-2.9.1.tgz) | 2.9.1 | ISC | Node 后台 |
| [yauzl](https://registry.npmjs.org/yauzl/-/yauzl-3.4.0.tgz) | 3.4.0 | MIT | Node 后台 |
| [yazl](https://registry.npmjs.org/yazl/-/yazl-3.3.1.tgz) | 3.3.1 | MIT | Node 后台 |
| [zrender](https://registry.npmjs.org/zrender/-/zrender-6.1.0.tgz) | 6.1.0 | BSD-3-Clause | WebView2 界面 |
| [Microsoft.Web.WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50) | 1.0.4402.50 | BSD-3-Clause | WinForms 宿主与 x64 Loader |

### 按需组件及其依赖

以下 npm 包只用于按需获取的文件。包内保留原始声明。若部分文件已用于本机界面或后台，相关包在上表列出。

| 组件与来源 | 版本 | 许可表达式或声明 |
|---|---|---|
| [@pdf-lib/fontkit](https://registry.npmjs.org/@pdf-lib/fontkit/-/fontkit-1.1.1.tgz) | 1.1.1 | MIT |
| [@pdf-lib/standard-fonts](https://registry.npmjs.org/@pdf-lib/standard-fonts/-/standard-fonts-1.0.0.tgz) | 1.0.0 | MIT AND LicenseRef-Adobe-Core14-AFM |
| [exifr](https://registry.npmjs.org/exifr/-/exifr-7.1.3.tgz) | 7.1.3 | MIT |
| [jsqr](https://registry.npmjs.org/jsqr/-/jsqr-1.4.0.tgz) | 1.4.0 | Apache-2.0 |
| [nearley](https://registry.npmjs.org/nearley/-/nearley-2.20.1.tgz) | 2.20.1 | MIT |
| [pdf-lib](https://registry.npmjs.org/pdf-lib/-/pdf-lib-1.17.1.tgz) | 1.17.1 | MIT |
| [sql-formatter](https://registry.npmjs.org/sql-formatter/-/sql-formatter-15.10.1.tgz) | 15.10.1 | MIT |

### 声明补充

- Lucide 包声明 ISC，部分图标源于 Feather，另保留相应 MIT 声明。Nunito 字体保留上游 OFL 1.1 和原作者版权。
- JSZip 采用可选的 MIT 条款。DOMPurify 采用可选的 Apache-2.0 条款。各包内提供的其他许可也保留。pako 另含 Zlib 文件头。双重许可中的 AND 表示需同时遵守。
- @pdf-lib/fontkit 的分支包通过 README 声明 MIT。另附原始 fontkit 署名、分支作者、内嵌组件许可和 Apache 条款。@nodable/entities 的许可从发布版本对应的 Git 提交补入。isarray 的 MIT 全文位于其 README。
- KaTeX 采用 MIT。其辅助函数保留早期 React 的 Apache 声明，SVG 字形和字体保留 SIL OFL 1.1 与保留字体名。
- LicenseRef-Adobe-Core14-AFM 表示随附的 [Adobe Core 14 字体度量条款](https://github.com/matplotlib/matplotlib/blob/v3.10.8/lib/matplotlib/mpl-data/fonts/pdfcorefonts/readme.txt)。@pdf-lib/standard-fonts 已将 AFM 度量转为压缩 JSON。归档保留随文条件和各文件中的版权、商标说明。
- ECharts 另附 Apache NOTICE 与 D3 声明，相关依赖按各自许可处理。
- mathjs 采用 ESM 子集，保留 Apache LICENSE、NOTICE 与 LRU 队列改编涉及的 ISC 声明。
- @citation-js/name、@citation-js/date、javascript-natural-sort 的 npm 包声明 MIT 且缺少独立许可文件，保留已发布的作者和许可字段，另列 [SPDX MIT 通用条款](https://spdx.org/licenses/MIT.html)。

### 上游预打包的依赖

以下版本按相应的上游锁文件复核，从 npm 原包提取声明并记录 SHA-512。条目可能与主表中的独立依赖重合。docx 另保留 stream-browserify 3.0.0 改编声明，DOMPurify 使用的辅助函数另保留 Facebook 署名。
fontkit 1.1.1 缺少源码提交标识。其四个 JS 文件与 1.1.0 完全相同，表中据后者的公开锁文件及实际代码标记追溯。未单独提供 MIT 全文的五个内嵌包保留原包作者、许可字段和 README 声明，并附通用 MIT 条款。详见 docs/license-review.md。

| 内联来源 | 组件与来源 | 版本 | 许可 |
|---|---|---|---|
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [boolbase](https://registry.npmjs.org/boolbase/-/boolbase-2.0.0.tgz) | 2.0.0 | ISC |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [css-select](https://registry.npmjs.org/css-select/-/css-select-7.0.0.tgz) | 7.0.0 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [css-what](https://registry.npmjs.org/css-what/-/css-what-8.0.0.tgz) | 8.0.0 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [dom-serializer](https://registry.npmjs.org/dom-serializer/-/dom-serializer-3.1.1.tgz) | 3.1.1 | MIT |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [domelementtype](https://registry.npmjs.org/domelementtype/-/domelementtype-3.0.0.tgz) | 3.0.0 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [domhandler](https://registry.npmjs.org/domhandler/-/domhandler-6.0.1.tgz) | 6.0.1 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [domutils](https://registry.npmjs.org/domutils/-/domutils-4.0.2.tgz) | 4.0.2 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [entities](https://registry.npmjs.org/entities/-/entities-8.1.0.tgz) | 8.1.0 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [entities](https://registry.npmjs.org/entities/-/entities-9.0.0.tgz) | 9.0.0 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [fflate](https://registry.npmjs.org/fflate/-/fflate-0.8.3.tgz) | 0.8.3 | MIT |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [nanoid](https://registry.npmjs.org/nanoid/-/nanoid-6.0.2.tgz) | 6.0.2 | MIT |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [nth-check](https://registry.npmjs.org/nth-check/-/nth-check-3.0.1.tgz) | 3.0.1 | BSD-2-Clause |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [parse5](https://registry.npmjs.org/parse5/-/parse5-8.1.1.tgz) | 8.1.1 | MIT |
| [docx](https://github.com/dolanmiu/docx/blob/1d3f2939a40346a825143378a41bf58406676abb/package-lock.json) | [parse5-htmlparser2-tree-adapter](https://registry.npmjs.org/parse5-htmlparser2-tree-adapter/-/parse5-htmlparser2-tree-adapter-8.0.2.tgz) | 8.0.2 | MIT |
| [dompurify](https://github.com/cure53/DOMPurify/blob/cca1200842c1ceaa4c427ae82a7059f558c60213/package-lock.json) | [@babel/helpers](https://registry.npmjs.org/@babel/helpers/-/helpers-7.29.20.tgz) | 7.29.20 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [@babel/helpers](https://registry.npmjs.org/@babel/helpers/-/helpers-7.9.6.tgz) | 7.9.6 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [@pdf-lib/brotli](https://registry.npmjs.org/@pdf-lib/brotli/-/brotli-0.0.0.tgz) | 0.0.0 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [@pdf-lib/restructure](https://registry.npmjs.org/@pdf-lib/restructure/-/restructure-0.0.1.tgz) | 0.0.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [@pdf-lib/unicode-properties](https://registry.npmjs.org/@pdf-lib/unicode-properties/-/unicode-properties-0.0.1.tgz) | 0.0.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [base64-arraybuffer](https://registry.npmjs.org/base64-arraybuffer/-/base64-arraybuffer-0.1.5.tgz) | 0.1.5 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [base64-js](https://registry.npmjs.org/base64-js/-/base64-js-1.3.0.tgz) | 1.3.0 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [base64-js](https://registry.npmjs.org/base64-js/-/base64-js-1.3.1.tgz) | 1.3.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [buffer](https://registry.npmjs.org/buffer/-/buffer-5.6.0.tgz) | 5.6.0 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [clone](https://registry.npmjs.org/clone/-/clone-1.0.4.tgz) | 1.0.4 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [deep-equal](https://registry.npmjs.org/deep-equal/-/deep-equal-1.1.1.tgz) | 1.1.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [define-properties](https://registry.npmjs.org/define-properties/-/define-properties-1.1.3.tgz) | 1.1.3 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [dfa](https://registry.npmjs.org/dfa/-/dfa-1.2.0.tgz) | 1.2.0 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [es-abstract](https://registry.npmjs.org/es-abstract/-/es-abstract-1.17.5.tgz) | 1.17.5 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [function-bind](https://registry.npmjs.org/function-bind/-/function-bind-1.1.1.tgz) | 1.1.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [has](https://registry.npmjs.org/has/-/has-1.0.3.tgz) | 1.0.3 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [has-symbols](https://registry.npmjs.org/has-symbols/-/has-symbols-1.0.1.tgz) | 1.0.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [iconv-lite](https://registry.npmjs.org/iconv-lite/-/iconv-lite-0.4.24.tgz) | 0.4.24 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [ieee754](https://registry.npmjs.org/ieee754/-/ieee754-1.1.13.tgz) | 1.1.13 | BSD-3-Clause |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [is-arguments](https://registry.npmjs.org/is-arguments/-/is-arguments-1.0.4.tgz) | 1.0.4 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [is-date-object](https://registry.npmjs.org/is-date-object/-/is-date-object-1.0.2.tgz) | 1.0.2 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [is-regex](https://registry.npmjs.org/is-regex/-/is-regex-1.0.5.tgz) | 1.0.5 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [lodash](https://registry.npmjs.org/lodash/-/lodash-4.17.15.tgz) | 4.17.15 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [object-is](https://registry.npmjs.org/object-is/-/object-is-1.1.2.tgz) | 1.1.2 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [object-keys](https://registry.npmjs.org/object-keys/-/object-keys-1.1.1.tgz) | 1.1.1 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [process-es6](https://registry.npmjs.org/process-es6/-/process-es6-0.11.6.tgz) | 0.11.6 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [regexp.prototype.flags](https://registry.npmjs.org/regexp.prototype.flags/-/regexp.prototype.flags-1.3.0.tgz) | 1.3.0 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [safer-buffer](https://registry.npmjs.org/safer-buffer/-/safer-buffer-2.1.2.tgz) | 2.1.2 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [tiny-inflate](https://registry.npmjs.org/tiny-inflate/-/tiny-inflate-1.0.2.tgz) | 1.0.2 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [tiny-inflate](https://registry.npmjs.org/tiny-inflate/-/tiny-inflate-1.0.3.tgz) | 1.0.3 | MIT |
| [@pdf-lib/fontkit](https://github.com/Hopding/fontkit/blob/72b8e42bd6a398d496a63a6d483eabeed43861fb/yarn.lock) | [unicode-trie](https://registry.npmjs.org/unicode-trie/-/unicode-trie-0.3.1.tgz) | 0.3.1 | MIT |
| [pdf-lib](https://github.com/Hopding/pdf-lib/blob/v1.17.1/yarn.lock) | [pako](https://registry.npmjs.org/pako/-/pako-1.0.10.tgz) | 1.0.10 | (MIT AND Zlib) |
| [pdf-lib](https://github.com/Hopding/pdf-lib/blob/v1.17.1/yarn.lock) | [tslib](https://registry.npmjs.org/tslib/-/tslib-1.11.1.tgz) | 1.11.1 | Apache-2.0 |

### Windows 按需获取的预构建文件

首次使用相关工具时从固定地址获取下列预构建文件并校验。内嵌的旧版 pako 和 tslib 也单独归档。原始文件摘要和共用的许可见 manifest.json 的 browserFiles。

- [docx 9.21.0](https://cdn.jsdelivr.net/npm/docx@9.21.0/dist/index.cjs) · dist/index.cjs
- [pdf-lib 1.17.1](https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js) · dist/pdf-lib.min.js
- [@pdf-lib/fontkit 1.1.1](https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js) · dist/fontkit.umd.min.js
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/katex.min.js) · dist/katex.min.js
- [sql-formatter 15.10.1](https://cdn.jsdelivr.net/npm/sql-formatter@15.10.1/dist/sql-formatter.min.js) · dist/sql-formatter.min.js
- [jsqr 1.4.0](https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js) · dist/jsQR.js
- [exifr 7.1.3](https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/full.umd.js) · dist/full.umd.js
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_AMS-Regular.woff2) · dist/fonts/KaTeX_AMS-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Caligraphic-Bold.woff2) · dist/fonts/KaTeX_Caligraphic-Bold.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Caligraphic-Regular.woff2) · dist/fonts/KaTeX_Caligraphic-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Fraktur-Bold.woff2) · dist/fonts/KaTeX_Fraktur-Bold.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Fraktur-Regular.woff2) · dist/fonts/KaTeX_Fraktur-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Main-Bold.woff2) · dist/fonts/KaTeX_Main-Bold.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Main-BoldItalic.woff2) · dist/fonts/KaTeX_Main-BoldItalic.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Main-Italic.woff2) · dist/fonts/KaTeX_Main-Italic.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Main-Regular.woff2) · dist/fonts/KaTeX_Main-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Math-BoldItalic.woff2) · dist/fonts/KaTeX_Math-BoldItalic.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Math-Italic.woff2) · dist/fonts/KaTeX_Math-Italic.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_SansSerif-Bold.woff2) · dist/fonts/KaTeX_SansSerif-Bold.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_SansSerif-Italic.woff2) · dist/fonts/KaTeX_SansSerif-Italic.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_SansSerif-Regular.woff2) · dist/fonts/KaTeX_SansSerif-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Script-Regular.woff2) · dist/fonts/KaTeX_Script-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Size1-Regular.woff2) · dist/fonts/KaTeX_Size1-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Size2-Regular.woff2) · dist/fonts/KaTeX_Size2-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Size3-Regular.woff2) · dist/fonts/KaTeX_Size3-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Size4-Regular.woff2) · dist/fonts/KaTeX_Size4-Regular.woff2
- [katex 0.19.3](https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Typewriter-Regular.woff2) · dist/fonts/KaTeX_Typewriter-Regular.woff2

## 本机或按需安装的组件

下列来源和版本可在「设置 → 组件」中查看。主程序 ZIP 不含这些外部二进制、模型和组件缓存。用户本机已有版本可能不同，应以实际构建和随附许可为准。

| 组件与来源 | 版本 | 许可或核查范围 | 集成方式 |
|---|---|---|---|
| [@img/colour](https://registry.npmjs.org/@img/colour/-/colour-1.1.0.tgz) | 1.1.0 | MIT | 图像引擎的 npm 依赖 |
| [@img/sharp-win32-x64](https://registry.npmjs.org/@img/sharp-win32-x64/-/sharp-win32-x64-0.35.6.tgz) | 0.35.6 | Apache-2.0 AND LGPL-3.0-or-later | 图像引擎，原生库与源码义务另计 |
| [@napi-rs/canvas](https://registry.npmjs.org/@napi-rs/canvas/-/canvas-1.2.1.tgz) | 1.2.1 | MIT | 原生画布，Skia、Rust 和 ICU 等另计 |
| [@napi-rs/canvas-win32-x64-msvc](https://registry.npmjs.org/@napi-rs/canvas-win32-x64-msvc/-/canvas-win32-x64-msvc-1.2.1.tgz) | 1.2.1 | MIT | 原生画布，Skia、Rust 和 ICU 等另计 |
| [detect-libc](https://registry.npmjs.org/detect-libc/-/detect-libc-2.1.2.tgz) | 2.1.2 | Apache-2.0 | 图像引擎的 npm 依赖 |
| [pdfjs-dist](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz) | 6.5.438 | Apache-2.0 | 页面解析、渲染，字体和编解码许可另计 |
| [semver](https://registry.npmjs.org/semver/-/semver-7.8.6.tgz) | 7.8.6 | ISC | 图像引擎的 npm 依赖 |
| [sharp](https://registry.npmjs.org/sharp/-/sharp-0.35.6.tgz) | 0.35.6 | Apache-2.0 | 图像引擎的 npm 依赖 |
| [U²-NetP · Xuebin Qin 等](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx) | v0.0.0-85857953 | 原模型 Apache-2.0，ONNX 转换与数据集许可需另核 | 按需获取权重，使用系统 Windows ML，不随包分发 |
| [fd](https://github.com/sharkdp/fd/releases/download/v10.5.2/fd-v10.5.2-x86_64-pc-windows-msvc.zip) | 10.5.2 | MIT OR Apache-2.0 | 独立 Windows 命令行工具 |
| [ripgrep](https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-pc-windows-msvc.zip) | 16.0.0 | Unlicense OR MIT | 独立 Windows 命令行工具 |
| [FFmpeg / FFprobe](https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.7z) | 9.1 | GPLv3 | 独立 Windows 命令行工具 |
| [Pandoc](https://github.com/jgm/pandoc/releases/tag/3.15) | 3.15 | GPL-2.0-or-later | 独立文档转换工具 |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) | 1.9.6 / b5907 | MIT | 独立语音转写工具，模型单列 |
| [Whisper tiny](https://huggingface.co/ggerganov/whisper.cpp) | ggml-tiny.bin | MIT，另核模型卡及转换版本 | 本地模型 |
| [Tesseract OCR](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.3) | 5.5.3 | Apache-2.0，附带依赖另计 | 独立文字识别工具 |
| [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0) | 4.1.0 | Apache-2.0 | 中文简体与英文识别数据 |
| [7-Zip](https://github.com/ip7z/7zip/releases/tag/26.02) | 26.02 | LGPL-2.1-or-later、BSD 与 unRAR 限制等 | 安装时辅助解包，具体许可见官方发行物 |

### 再分发时应复核

- sharp 的 Windows 绑定包含 LGPL 库。自带 DLL 时需处理库替换、对应源码、构建脚本和其他编解码库许可。Canvas 的 Skia、ICU 和 Rust 依赖单列核查。PDF.js 的字体、Adobe CMap、ICC 与 WASM 资源有各自条款。
- FFmpeg 具体授权取决于构建选项。Pandoc、Tesseract、语音模型、识别数据及解包程序要按各自发行物核查。不要将含本地组件和用户数据的 Data 目录直接重新分发。
- 源码目录 docs/license-review.md 与 docs/licenses/ 保存主要上游说明、原件和复核摘要。未将尚需逐项审核的外部原生代码视为已取得再分发许可。
