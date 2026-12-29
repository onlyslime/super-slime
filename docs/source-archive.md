# 制作 super-slime 源码包

[归档脚本](../scripts/source-archive.mjs)从本地 Git 标签生成 `release/源码/super-slime-source.zip` 和 `super-slime-source.zip.sha256`。压缩包内只有一个根目录 `super-slime/`。文件名保持不变，版本记录在标签和包清单里。

## 制作与核对

在完整 Git 仓库的项目根目录操作。需要 Git、Node.js 24 或更高版本及锁文件中的依赖。首次准备依赖可运行 `npm.cmd ci --no-audit --no-fund`。归档内容只取自本地 Git 对象，不会创建标签、修改暂存区、拉取代码或上传文件。

默认标签使用 [package.json](../package.json) 中的版本号。先查看标签指向的提交，再预检。

```powershell
$tag = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
git rev-parse --verify ('refs/tags/' + $tag + '^{commit}')
git status --short
node scripts/source-archive.mjs --dry-run
```

`--dry-run` 在内存构造并核验归档。**工作区与标签不同只会触发提醒。** 未提交的修改、新增文件和本地构建结果不会进入归档。若刚更新了说明、截图或许可清单，请确认它们已包含在准备发布的提交中。

确认提交号和预检结果后执行以下命令。

```powershell
node scripts/source-archive.mjs
node scripts/source-archive.mjs --check
```

创建时采用独占写入，ZIP 或摘要文件任一已存在都会停止。复核已有文件直接用 `--check`。准备新归档时先在交付目录之外保留原文件及其摘要。`--tag` 可显式指定本地标签，`--out` 可指定项目内的普通子目录进行独立复核。最终[交付检查](release-review.md)使用默认路径和本轮版本对应的标签。

## 脚本会核对什么

- 对照 Git 树检查文件类型和路径，拒绝链接、子模块、Windows 重名或保留名、构建产物、运行数据、常见签名材料和未审核的目录。发现会改写或省略内容的 Git 属性时停止。
- 使用 [git archive](https://git-scm.com/docs/git-archive) 生成 ZIP。核对提交注释、目录、文件头、CRC 和每个文件对应的 Git 对象。按项目规则处理命令脚本的 CRLF 换行。
- 比较标签中的项目名、版本和锁文件，逐项核对[上游声明索引](licenses/SOURCES.json)记录的原始长度与 SHA-256。结束前再次确认标签指向的提交没有变化。
- 仅允许 `docs/screenshots/` 下指定的 Windows 和 Android 首页、深色、目录与文件匹配 PNG 截图，检查图片结构和附加数据。仍需人工查看画面和示例中有无个人资料。

`--check` 直接读取已有 ZIP 和摘要，再与本地标签逐项比对，无需解压。归档器的回归用例可用 `node --test tests/source-archive.test.mjs` 运行。

## 只有源码 ZIP 时

可在压缩包所在目录执行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\super-slime-source.zip`，与可信渠道提供的摘要比较。摘要用于核对文件完整性，发布者身份需另行确认。不同渠道生成的快照即使来自同一提交，也可能有不同摘要。

解压后可直接构建 Windows 和 Android 程序。源码包不含 Git 历史，标签级检查和 `npm.cmd run delivery` 需要包含相应标签的本地仓库。对外提供前请完成[授权、签名与隐私复核](release-review.md)。
