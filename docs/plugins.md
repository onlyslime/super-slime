# 为 super-slime 添加工具

工具以源代码插件的方式维护，在构建时登记。每个工具有稳定 ID、表单描述、依赖和执行函数。已发布程序只信任随版本提供的清单。用户可以按工具使用、停用和清理。添加第三方实现后，需要重新构建并分发新版本的目录及清单。插件和外部可执行文件都可能接触本机数据，引入前需要审查。

## 运行一个最小示例

示例文件 [examples/normalize.ts](../examples/normalize.ts) 将混合换行符转成 LF 或 CRLF，使用实际的参数与执行接口。示例独立于发布目录。源码工程中，在安装了锁定依赖的终端执行

```powershell
node --import tsx --test tests/plugin-example.test.ts
```

在自己的分支把示例复制为 `src/plugins/normalize/index.ts`，将类型导入路径改为 `../../shared/plugin.js`。运行 `npm.cmd run build`，启动 `dist/super-slime.exe` 后搜索“规范化换行”。每个一级插件目录的 `index.ts` 默认导出工具数组，构建脚本自动扫描这些入口。已有模块也可用它的 `index.ts` 汇总新工具。

以 `src/shared/plugin.ts` 为类型定义。`id` 推荐采用已有分类前缀和简短英文动作。ID 用于收藏、启用状态、参数、工作流和缓存，迁移时需兼容旧 ID。`icon` 取 Lucide 导出名，区分大小写。`version` 建议显式给出。使用 `keywords` 补充搜索别名，中文全拼和首字母在构建时按名称生成。

## 界面和执行

| 字段 | 用法 |
| --- | --- |
| `input` | `text`、`files`、`folder`、`paths` 或 `none`。文件扩展名使用小写，不带点。按实际能力填写输入数量上限。 |
| `fields` | 文本、长文本、数字、选择、开关、颜色或文件/目录。写入默认值、取值边界及 `showIf` 联动，不把确认开关或敏感数据当默认值保存。 |
| `run(ctx)` | 输入位于 `files`、`text` 和已验证的 `options`。返回 `Result`，可提供 `text`、`table`、`chart`、`image`、`diff`、`markdown` 或 `files`。 |
| `produces` | 写明允许的输出扩展名，用于工作流与再次处理。保存文件时 `output` 设为 `files`。 |
| `engines` | 固定依赖写在列表里。依赖随输入或参数变化时，在 `src/shared/dependencies.ts` 写同一套判断，主进程、执行端和表单共同使用。 |

每个新文件用 `ctx.output('结果.txt')` 申请路径，以独占方式写入。原件只读，临时文件放入 `ctx.tempDir`。批次按顺序累加进度，处理大文件时分块，使用 `ctx.signal.throwIfAborted()` 响应取消。日志避免记录原始正文或敏感元数据。插件内不启动命令解释器。第三方 CLI 经 `ctx.exec('引擎ID', 参数数组, 选项)` 调用，按任务设置超时并验证输出能被重新打开。

工作流按顺序传递前一步的 `files`，以及 `text` 或 `markdown`。中间结果留在临时目录。表格、图表和预览本身不会转换成下一步的文件输入。不同工具对格式、数量和大小的约束会分别检查。扩展前先看 `src/main/execution.ts`、`src/main/tasks.ts` 与 `src/main/worker.ts`。

## 目录和文件匹配

沿用现有 `category` 即可进入对应的界面分组。`src/shared/catalog.ts` 统一两端的七类标签、常用工具顺序和文件推荐排序。注册 ID 要保持稳定，避免收藏和已保存工作流失效。搜索共用 `src/shared/search.ts`，拼音表由构建脚本生成，英文别名写在 `keywords`。

文件工具按输入、扩展名、数量和大小匹配。文本工具若需从文件自动带入内容，在 `src/shared/text-drop.ts` 声明允许的类型和字段映射，并测试错误编码、批量和超限路径。目录只检查元数据。用户选择工具后才可读取正文。

## 按需加载和许可

1. 优先查阅 GitHub 仓库、上游发行渠道、实际许可证、维护情况及包体积。将选择依据和版本记录在 `OPEN_SOURCE_RESEARCH.md` 与 `research/`。使用精确版本和 npm 锁文件。
2. 部分功能才需要的库用 `await import(...)` 延迟加载。`scripts/modules.mjs` 从 esbuild 的依赖图生成模块仓库。需要在打开工具时就准备的动态分块可以登记在 `startPaths`。同一分块只保存一份。
3. 外置 CLI 需要在 `src/main/packages.ts` 配置版本、官方地址、字节长度、摘要和解压入口，并在 `src/main/engines.ts` 配置用途、来源、授权及检测方式。优先使用已有可用安装。不确定再分发许可的二进制或权重不要加入仓库和发布包。
4. Windows 的独立 npm 发行物见 `scripts/vendor-windows.mjs`。移动端的按需资源见 `scripts/vendor-mobile.mjs`、`mobile/cache.ts` 和 `android/build.py`。应使用锁定的版本、URL 和哈希，禁止动态远程清单替换本机信任根。增加文件类型时同步核对原生分享允许列表、选择器和 CSP。
5. 将版权说明和内嵌依赖审计加入 `scripts/licenses.mjs`。令打包器生成许可清单，保留上游原件，再执行 `node scripts/licenses.mjs --check` 和 `node scripts/licenses.mjs --mobile --check`。

## Android 适配

将适配器放入 `mobile/plugins/` 下以小写字母、数字、短划线命名的 `.ts` 文件，默认导出 `MobileTool[]`，内部文件可放进同名子目录。共享纯计算函数，隔离 Node、路径和窗口 API。表单与桌面基本相同，文件输入使用 `File[]`，导出用 `outputs: [{name, blob}]`。用本地浏览器特性、Web Worker 或已核验的模块处理，最后由用户通过系统选择器保存。

大型计算在工作线程中执行并及时终止。注意解码后的内存、总像素、输出字节数和浏览器的媒体格式支持。重建后测试选文件、选项切换、首次使用、取消、重试、断网复开、共用组件、清理和浏览器降级。涉及 Android 桥的改动同时更新 Java 和页面边界测试。

## 合并前复核

- 把新增 ID 与功能边界写进 `docs/coverage.md`，同时添加真实输入、中文空格路径、异常、批量、重名和取消用例。
- 桌面可用 `executeForTest` 调用真实执行器。运行 `npm.cmd run typecheck` 和 `npm.cmd test`。手机执行 `npm.cmd run build:mobile` 和 `npm.cmd run test:mobile`。
- 执行 `node scripts/check-coverage.mjs --built --summary` 查看统计，将输出拷入统计区块，再运行 `node scripts/check-coverage.mjs --built`。表格只能核对注册与格式，结果内容必须在测试中另行断言。
- 用发行目录的真实应用复测。`node scripts/test-packages.mjs --full`、`node scripts/mobile-cache.mjs` 和 `node android/tests/apk-browser.mjs` 分别覆盖桌面产物、触屏缓存和 APK 入口，在 Windows 端需先完成相应构建。

## 桌面模块封装

发行构建将一个插件分组及依赖拆成若干可复用的模块。打包器读 esbuild 的依赖关系，按实际入口确定工具初次使用所需的文件。其他动态导入等工具实际执行到对应分支时再取。仓库中的 .ssm 自 v0.11 起使用 Node 内置 Brotli，清单中的 codec 值为 br，缺少此字段的旧压缩块使用 Gzip。复用原厂发行文件时按原字节保存与校验。

打包器 `scripts/modules.mjs` 先算压缩前后的两个摘要。服务在读取前检查本地清单与路径，取得后逐次验证下载大小、传输摘要、解压上限、正文大小和正文摘要。测试见 `tests/features.test.ts`。服务不执行仓库提供的安装脚本，仓库无权更新本机清单。

## 动态输出与首次获取

`produces` 列出实际可能输出的文件扩展名。输出目录时设 `producesDirectories: true`。重命名等操作无法预知文件类型时保持扩展名列表为空。若处理模式决定准确的输出类型，补充 `src/shared/dependencies.ts` 中的 `nextInputs` 和 `preparationOptions`，让引擎选择只看必要枚举。切勿把路径、关键词、表达式或正文当作准备参数。

新增移动端能力时同时验证 `mobile/flow-inputs.ts` 中的独立和串联输入。保证单步与工作流使用一致的文件限制，检查失败后能继续编辑、重选、重试。参考 `tests/workflow-deps.test.ts`、`tests/mobile-flow-deps.test.mjs` 和 `tests/mobile-workspace-input.test.mjs`。
