# super-slime

**English** · [简体中文](README_zh.md)　|　[Download](https://github.com/onlyslime/super-slime/releases/latest) · [License](LICENSE)

A lightweight toolbox for Windows and Android. Drop in two PDFs to merge them, compare two text files, or resize a batch of photos. Files stay on your device. The app interface is in **Simplified Chinese**.

| Windows | Android |
| --- | --- |
| [![The Windows tool library](docs/screenshots/windows-tools.png)](docs/screenshots/windows-tools.png) | [![The Android home screen](docs/screenshots/android.png)](docs/screenshots/android.png) |

[Desktop home](docs/screenshots/windows.png) · [Dark theme](docs/screenshots/windows-dark.png) · [PDF suggestions](docs/screenshots/windows-files.png) · [Android tools](docs/screenshots/android-tools.png) · [Android file matching](docs/screenshots/android-files.png)

## Get started

| Platform | Download | Setup |
| --- | --- | --- |
| Windows x64 | [super-slime.zip](https://github.com/onlyslime/super-slime/releases/latest/download/super-slime.zip) | Extract the entire archive to a writable folder and run `super-slime.exe`. Requires WebView2 and .NET Framework 4.8. |
| Android 8+ | [super-slime.apk](https://github.com/onlyslime/super-slime/releases/latest/download/super-slime.apk) | Open the APK in the system installer. Keep Android System WebView up to date. |

The [release page](https://github.com/onlyslime/super-slime/releases/latest) includes SHA-256 checksums. The Windows executable is unsigned. The APK uses a local development certificate. Android testing covers the packaged web interface and JVM checks. Physical device testing is still pending.

1. **Pick files.** Drop files onto the home screen or press the folder icon in the search field. Add more files in batches. Press the file name to reorder or remove items. Choose 重选 to replace the selection.
2. **Find a tool.** Focus the search field for favorites and frequently used tools. Try `image compress`, `tpys`, `.json` or `PNG to JPG`. Opening a matching converter presets the output format for this run. On Windows, press `Ctrl + K` to search or `Ctrl + O` to open files.
3. **Reuse a workflow.** Open 工作流 (Workflows) to chain compatible tools, such as resize → convert → watermark. Save the steps and run them on another batch. Track progress in 任务 (Tasks).

## What runs locally

Browse the catalog and search offline. Small tools run immediately. Tools that need extra libraries, fonts, engines or models download them on demand, verify them and cache them for reuse. Windows also looks for Node.js 24+ when a background task needs it and can fetch a private copy. Keep the `Data` folder when upgrading.

There is no account requirement. Component hosts receive download requests. Looking up a paper sends the selected DOI to Crossref only after confirmation. File processing creates copies by default.

[Windows](docs/windows.md) · [Android](docs/android.md) · [Tool coverage](docs/coverage.md) · [Offline component import](docs/modules.md) · [Workflows](docs/workflows.md)

## Build from source

Use Windows x64 with Node.js 24 or newer. The Android build additionally requires Python 3.9+ and the [Android build tools](docs/android.md). Run these commands in PowerShell from the project root.

```powershell
npm.cmd ci
.\Build.cmd
.\Build-Android.cmd
```

Run `.\Start.cmd` to launch Windows. The builds write the ZIP and APK to `release/`. Building Android on a new machine creates a separate local signing identity. Keep signing files private.

Run `npm.cmd test` and `npm.cmd run test:mobile` for the two test suites. After both builds, run `npm.cmd run test:release`. Some integration tests need additional engines. The technical guides and test report are in Chinese.

[Architecture](ARCHITECTURE.md) · [Plugin development](docs/plugins.md) · [Test report](TEST_REPORT.md) · [Project research](OPEN_SOURCE_RESEARCH.md)

## License

Original work in super-slime is available under the [MIT + No Capture License](LICENSE) (MITNC, source-available). See the [upstream license](https://github.com/the-shop/mitnc) for background. Third-party code, fonts, models and tools retain their own licenses.

[Windows notices](THIRD_PARTY_LICENSES.md) · [Android notices](docs/android-licenses.md) · [Distribution review](docs/license-review.md)
