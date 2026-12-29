# super-slime 发布前复核

Windows 和 Android 各提供一个程序包，均在使用工具时准备缺少的组件。以下步骤在本机运行，不会上传或发布文件。

## 交付文件

| 文件 | 用途 |
| --- | --- |
| `release/super-slime.zip` | Windows x64，完整解压后运行 |
| `release/super-slime.apk` | Android 安装包 |
| `release/源码/super-slime-source.zip` | 当前本地 Git 标签的源码快照 |

每个文件旁保留同名 `.sha256`。`release/super-slime/` 是可选的本机运行目录，可能已有用户配置和缓存。**对外提供时只取表中列出的文件及其摘要**，不要整体复制 `release`、`.cache`、`artifacts` 或 `Data`。

## 构建前

1. **确认许可。** 保留根目录的 [MITNC 许可](../LICENSE) 及版权声明，并核对 Windows ZIP 和 Android 应用内的许可原文。第三方内容按各自许可分发。`private: true` 用于避免误发 npm。
2. **复查第三方文件。** 核对 [Windows 许可清单](../THIRD_PARTY_LICENSES.md)、[Android 许可清单](android-licenses.md)和[许可复核记录](license-review.md)。保留 Windows 的 `licenses/` 及 Android 页面内的原文声明。新增依赖、换模型、改下载来源或把外部组件打入程序包时，重新审查对应的许可、版权声明与源码提供条件。
3. **确定签名身份。** [Android 构建脚本](../android/build.py)默认使用 `.cache/android/signing` 下的本地开发签名。不要将私钥和口令入库或随包分发。对外持续提供更新前应规划长期签名和备份，核对应用 ID、升级编号和证书指纹。保留旧签名材料，避免无意破坏覆盖升级。参阅 [Android 应用签名](https://developer.android.com/studio/publish/app-signing)。
4. **确认构建来源。** 使用同一提交构建两端并制作源码包。复核示例、截图、日志和配置中是否含私人信息。仅凭相同的版本号无法确认两端程序都来自目标提交。

## 构建与验收

使用 Windows x64、Node.js 24 或更高版本、npm 和 Python 3.9 或更高版本。Windows 宿主编译依赖 .NET Framework 4.8、系统 WinMetadata 和 PowerShell。运行和界面验收需要 WebView2。Android 工具链会探测 JDK。首次准备 SDK、JDK 或其他构建工具可能需要联网。

在源码根目录逐步执行。若有失败，请先排查再继续。

```powershell
npm.cmd ci --no-audit --no-fund
npm.cmd run package
npm.cmd run package:android
node scripts/licenses.mjs --check
node scripts/licenses.mjs --mobile --check
.\android\build.cmd --verify .\release\super-slime.apk
```

`npm.cmd run package` 生成 Windows 压缩包、摘要与构建记录，保留本机运行目录不变。`.\Build.cmd` 还会调用 [ready.mjs](../scripts/ready.mjs) 安装或更新本机运行目录。签名或摘要与已有文件不符时，先核实原文件来源。若构建生成的声明与目标提交不一致，请审查差异并重新准备一致的提交和构建。

```powershell
npm.cmd test
npm.cmd run test:mobile
npm.cmd run test:packages
npm.cmd run test:release
```

记录实际通过、失败与跳过项。参照 [Windows 程序包验收](service-test.md) 和 [Android 实机清单](android-checklist.md)，验证首页离线打开、文件匹配、首次准备组件、取消与重试、重启后离线复用以及原件保留。浏览器和 JVM 测试不能覆盖手机安装、系统文件选择器和设备返回键的全部行为。

另可执行 `node --import tsx scripts/windows-live-test.mjs --live` 验证真实下载。脚本核对 ZIP 和锁定的依赖来源，只请求清单中的 jsDelivr 组件。它在 `artifacts` 下建立新的测试目录，逐个准备工具入口，验证共享依赖和重开后的离线复用。此步骤不读取用户配置，也不下载外部引擎、模型或专用运行时。

## 核验交付目录

按[源码归档说明](source-archive.md)生成并核验源码包。保留刚完成的发行构建及其 `dist` 和 `.cache` 记录，执行 `npm.cmd run delivery`。已有产物可用 `npm.cmd run delivery -- --check` 重复核对。两条命令均为原位检查，不生成额外目录。

- [交付脚本](../scripts/delivery.mjs)核对固定文件名、独立摘要、标签归档和两端许可清单。遇到缺件或额外条目时停止，不会自行清理。可选的运行目录仅检查目录类型。
- Windows 读取实际 ZIP，对照构建记录检查包内文件、CRC、摘要及[工具依赖清单](../scripts/check-library.mjs)。本地压缩模块会解包复核。远程组件须使用固定地址，不能预装同一份模块。下载端的实际可达性需另行验证。
- Android 根据 `.cache/android/report.json` 核对 APK 与入口 HTML，检查报告中的应用 ID、版本、仅声明的联网权限、下载地址列表，并复核页面字体声明和项目许可。三个归档中的项目许可必须与仓库根目录原文一致。`delivery` 使用构建报告中的签名验证结果。上面的 `--verify` 命令会直接验证 APK，不需要签名私钥。还应与可信渠道记录的证书指纹比对。
- Windows 构建脚本未执行 Authenticode 签名。摘要校验无法证明发布者身份。签名流程或打包字节有变化时，须同步构建记录、重新生成摘要并复验。

只有核实实际测试范围、授权与签名后，才将核验结果作为本轮发布依据。具体记录见[测试报告](../TEST_REPORT.md)。
