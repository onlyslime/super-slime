"""Refresh the public metadata used in OPEN_SOURCE_RESEARCH.md.

Python >= 3.9 + curl. Does not request a token, upload files or install code.
Run from the repository root with `py research/collect.py`. To retry missing
entries only use `py research/collect.py --resume`. GitHub allows 60 unauthenticated
requests/hour per IP. Keep the snapshot under review, never use it as an installer.
"""
import argparse
import base64
import concurrent.futures
import datetime
import hashlib
import html
import json
from pathlib import Path
import re
import subprocess
import sys
import urllib.parse

HOME = Path(__file__).resolve().parent
REPOS = """
microsoft/PowerToys DevToys-app/DevToys CorentinTh/it-tools Stirling-Tools/Stirling-PDF
Flow-Launcher/Flow.Launcher Tichau/FileConverter FFmpeg/FFmpeg ImageMagick/ImageMagick
jgm/pandoc tesseract-ocr/tesseract qpdf/qpdf pdfcpu/pdfcpu PaddlePaddle/PaddleOCR
ggml-org/whisper.cpp sharkdp/fd BurntSushi/ripgrep qarmin/czkawka
electron/electron facebook/react microsoft/TypeScript vitejs/vite nodejs/node
lucide-icons/lucide zh-lx/pinyin-pro krisk/Fuse lovell/sharp libvips/libvips
Hopding/pdf-lib mozilla/pdf.js Brooooooklyn/canvas
tauri-apps/tauri dotnet/wpf microsoft/microsoft-ui-xaml
oschwartz10612/poppler-windows sindresorhus/globby
archiverjs/node-archiver thejoshwolfe/yauzl NaturalIntelligence/fast-xml-parser
sebhildebrandt/systeminformation markedjs/marked cure53/DOMPurify KaTeX/KaTeX
josdejong/mathjs SheetJS/sheetjs thejoshwolfe/yazl dotnet/winforms MicrosoftEdge/WebView2Samples
citation-js/citation-js Hopding/fontkit omgovich/colord adaltas/node-csv kpdecker/jsdiff dolanmiu/docx
apache/echarts exceljs/exceljs MikeKovarik/exifr 101arrowz/fflate fb55/htmlparser2 pillarjs/iconv-lite
cozmo/jsQR mwilliamson/mammoth.js sindresorhus/p-queue mapbox/pixelmatch soldair/node-qrcode
sql-formatter-org/sql-formatter mixmark-io/turndown eemeli/yaml evanw/esbuild privatenumber/tsx
microsoft/playwright steambap/png-to-ico lovell/sharp-libvips libvips/build-win64-mxe google/skia foliojs/fontkit
Hopding/upng fontsource/font-files microsoft/fluentui-system-icons iconify/icon-sets googlefonts/nunito
jnordberg/gif.js danielgatis/rembg xuebinqin/U-2-Net microsoft/onnxruntime Vanilagy/mediabunny
naptha/tesseract.js-core naptha/tessdata tesseract-ocr/tessdata_best DanBloomberg/leptonica
jitsi/rnnoise-wasm xiph/rnnoise
openai/whisper mybigday/whisper.node mybigday/whisper.rn huggingface/transformers.js k2-fsa/sherpa-onnx
""".split()

def fetch(url):
    p = subprocess.run(["curl", "--silent", "--show-error", "--fail", "--location",
                        "--proto", "=https", "--compressed", "--connect-timeout", "10",
                        "--max-time", "35", "--retry", "1",
                        "--user-agent", "super-slime-research/1.0", "-w", "\n%{url_effective}", url],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if p.returncode:
        raise RuntimeError(p.stderr.decode("utf-8", "replace").strip())
    data, final = p.stdout.rsplit(b"\n", 1)
    return data, final.decode().strip()

def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def public_source(url):
    """Read a public, pinned upstream file or the repository activity page."""
    import urllib.request
    if not url.startswith(("https://github.com/", "https://raw.githubusercontent.com/",
                           "https://media.xiph.org/")):
        raise ValueError("Unexpected attribution source")
    request = urllib.request.Request(url, headers={"User-Agent":"super-slime OSS research"})
    with urllib.request.urlopen(request, timeout=40) as response:
        if response.url != url:
            raise ValueError("Unexpected change of origin")
        return response.read(), response.url

def repo(slug):
    if slug in ("jitsi/rnnoise-wasm", "xiph/rnnoise", "openai/whisper", "mybigday/whisper.node",
                "mybigday/whisper.rn", "huggingface/transformers.js", "k2-fsa/sherpa-onnx"):
        # GitHub shows branch and repository activity separately. Keep both:
        # recent pushes may not change the package used by the application.
        url = "https://github.com/" + slug
        html = public_source(url)[0].decode()
        activity = public_source(url + "/activity")[0].decode()
        head = re.search(r'"currentOid":"([0-9a-f]{40})"', html)[1]
        commit = public_source(url + "/commit/" + head)[0].decode()
        def utc(date):
            return datetime.datetime.fromisoformat(date.replace("Z", "+00:00")).astimezone(
                datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return {"full_name": slug, "html_url": url, "default_commit": head,
                "default_branch": re.search(r'"defaultBranch":"([^"]+)"', html)[1],
                "default_commit_date": utc(re.search(r'"committedDate":"([^"]+)"', commit)[1]),
                "pushed_at": max(utc(stamp) for stamp in re.findall(r'"pushedAt":"([^"]+)"', activity)),
                "activity_source": url + "/activity", "stargazers_count": int(re.search(r'"stargazerCount":(\d+)', html)[1]),
                "archived": json.loads(re.search(r'"isArchived":(true|false)', html)[1]),
                "license_detected": None, "collected_at": now()}
    meta = json.loads(fetch("https://api.github.com/repos/" + slug)[0])
    record = {key: meta[key] for key in ("full_name", "html_url", "pushed_at",
                                        "archived", "stargazers_count", "default_branch")}
    record["license_detected"] = (meta.get("license") or {}).get("spdx_id")
    record["collected_at"] = now()
    return record

def assets(slug):
    location = "https://github.com/" + slug
    if slug == "jitsi/rnnoise-wasm":
        from rnnoise import inspect_rnnoise
        packages = json.loads((HOME / "packages.json").read_text("utf8"))
        return inspect_rnnoise(packages["@jitsi/rnnoise-wasm"], public_source, now)
    if slug in ("naptha/tesseract.js-core", "naptha/tessdata"):
        packages = json.loads((HOME / "packages.json").read_text("utf8"))
        names = (["tesseract.js-core"] if slug == "naptha/tesseract.js-core" else
                 ["@tesseract.js-data/chi_sim", "@tesseract.js-data/eng"])
        head, = set(packages[name]["git_head"] for name in names)
        if not re.fullmatch("[0-9a-f]{40}", head):
            raise ValueError("Unexpected OCR gitHead")
        source = "https://api.github.com/repos/" + slug + "/git/trees/" + head + "?recursive=1"
        tree = json.loads(fetch(source)[0])
        if tree.get("truncated") or tree["sha"] != head:
            raise ValueError("Unexpected OCR source tree")
        git = {row["path"]: row["sha"] for row in tree["tree"]}
        files = {}
        for name in names:
            for item in packages[name]["external_files"].values():
                if git[item["path"]] != item["git_blob"]:
                    raise ValueError("The OCR file does not match its npm source commit")
                files[item["path"]] = git[item["path"]]
        pins = {row["path"]: row["sha"] for row in tree["tree"] if row["type"] == "commit"}
        return {"source": source, "git_head": head, "files": files, "submodules": pins,
                "collected_at": now()}
    if slug in ("danielgatis/rembg", "microsoft/onnxruntime"):
        endpoint = "https://api.github.com/repos/" + slug + "/releases/"
        if slug == "danielgatis/rembg":
            # Model binaries have a separate release from the Python CLI.
            release = json.loads(fetch(endpoint + "tags/v0.0.0")[0])
            filename = "u2netp.onnx"
        else:
            release = json.loads(fetch(endpoint + "latest")[0])
            filename = "onnxruntime-win-x64-" + release["tag_name"].removeprefix("v") + ".zip"
        asset = next(a for a in release["assets"] if a["name"] == filename)
        item = {"id": asset["id"], "url": asset["browser_download_url"], "bytes": asset["size"],
                "github_digest": asset.get("digest"), "updated_at": asset["updated_at"]}
        if slug == "danielgatis/rembg":
            candidate = HOME.parent / ".cache" / "engines" / filename
            # The SHA-256 is a local fingerprint, never an upstream attestation.
            if candidate.is_file():
                if candidate.stat().st_size != asset["size"]:
                    raise ValueError("Model size differs from the GitHub release")
                item["local_sha256"] = hashlib.sha256(candidate.read_bytes()).hexdigest()
            else:
                snapshot = HOME / "assets.json"
                if snapshot.is_file():
                    previous = json.loads(snapshot.read_text("utf8")).get(slug, {}).get("asset", {})
                    if previous.get("local_sha256") and item == {k: previous.get(k) for k in item}:
                        item["local_sha256"] = previous["local_sha256"]
        return {"release": release["html_url"], "tag": release["tag_name"], "filename": filename,
                "asset": item, "collected_at": now()}
    _, final = fetch(location + "/releases/latest")
    if "/releases/tag/" not in final:
        return {"latest_release": None}
    tag = final.split("/releases/tag/", 1)[1]
    page, _ = fetch(location + "/releases/expanded_assets/" + tag)
    results = {}
    for block in re.findall(r"<li\b[^>]*>(.*?)</li>", page.decode(), re.S):
        name = re.search(r'href="[^"]+/releases/download/[^"]+/([^"]+)"', block)
        size = re.search(r">\s*([0-9.]+\s+(?:[GMK]B|Bytes))\s*<", block)
        if name and size:
            filename = urllib.parse.unquote(html.unescape(name.group(1)))
            if re.search("win|x64|msvc|msi|exe|\\.jar|\\.nupkg|\\.zip", filename, re.I):
                if not re.search("macos|darwin|linux|android|arm|ppc|riscv|freebsd|.sha256|.asc$", filename, re.I):
                    results[filename] = size.group(1)
    return {"latest_release": final, "selected_assets": results, "collected_at": now()}

def licensing(slug):
    info = json.loads((HOME / "github.json").read_text("utf8"))[slug]
    # When a dependency is already locked, prefer the exact published package
    # license to a potentially newer document on the repository default branch.
    package_map = {
        "citation-js/citation-js": "@citation-js/core", "Hopding/fontkit": "@pdf-lib/fontkit",
        "omgovich/colord": "colord", "adaltas/node-csv": "csv-parse", "kpdecker/jsdiff": "diff",
        "dolanmiu/docx": "docx", "apache/echarts": "echarts", "exceljs/exceljs": "exceljs",
        "MikeKovarik/exifr": "exifr", "101arrowz/fflate": "fflate", "fb55/htmlparser2": "htmlparser2",
        "pillarjs/iconv-lite": "iconv-lite", "cozmo/jsQR": "jsqr", "mwilliamson/mammoth.js": "mammoth",
        "sindresorhus/p-queue":"p-queue", "mapbox/pixelmatch":"pixelmatch", "soldair/node-qrcode":"qrcode",
        "sql-formatter-org/sql-formatter":"sql-formatter", "mixmark-io/turndown":"turndown",
        "eemeli/yaml":"yaml", "evanw/esbuild":"esbuild", "privatenumber/tsx":"tsx",
        "microsoft/playwright":"playwright-core", "steambap/png-to-ico":"png-to-ico",
        "Hopding/upng":"@pdf-lib/upng", "fontsource/font-files":"@fontsource-variable/nunito",
        "iconify/icon-sets":"@iconify-json/fluent-color", "jnordberg/gif.js":"gif.js",
        "Vanilagy/mediabunny":"mediabunny", "naptha/tesseract.js-core":"tesseract.js-core",
        "jitsi/rnnoise-wasm":"@jitsi/rnnoise-wasm"
    }
    package = package_map.get(slug)
    if package:
        folder = HOME.parent / "node_modules" / package
        lock = HOME.parent / "package-lock.json"
        if lock.exists() and folder.is_dir():
            metadata = json.loads(lock.read_text("utf8"))["packages"]["node_modules/" + package]
            for name in ["LICENSE","LICENSE.md","LICENSE.txt","license","info.json","README.md"]:
                source = next((f for f in folder.iterdir() if f.name==name),None)
                if source and source.is_file():
                    data=source.read_bytes()
                    declared = metadata.get("license")
                    if package == "@jitsi/rnnoise-wasm":
                        declared, = [v["type"] for v in json.loads((folder / "package.json").read_text("utf8"))["licenses"]]
                    return {"url":metadata["resolved"], "member":"package/"+source.name,
                            "license": declared, "version":metadata["version"],
                            "bytes":len(data), "sha256":hashlib.sha256(data).hexdigest(), "collected_at":now()}
    references = {
        "openai/whisper":"mobile-ml/openai-whisper-MIT.txt",
        "mybigday/whisper.node":"mobile-ml/whisper-node-MIT.txt",
        "mybigday/whisper.rn":"mobile-ml/whisper-rn-MIT.txt",
        "microsoft/onnxruntime":"mobile-ml/onnxruntime-MIT.txt",
        "xuebinqin/U-2-Net":"mobile-ml/U-2-Net-Apache-2.0.txt",
        "danielgatis/rembg":"mobile-ml/rembg-MIT.txt",
        "xiph/rnnoise":"rnnoise/RNNoise-COPYING.txt",
        "naptha/tessdata":"ocr/naptha-tessdata-Apache-2.0.txt",
        "tesseract-ocr/tessdata_best":"ocr/tessdata_best-Apache-2.0.txt",
        "DanBloomberg/leptonica":"ocr/Leptonica-LICENSE.txt",
        "google/skia":"canvas-native/Skia-LICENSE.txt",
        "microsoft/fluentui-system-icons":"fluent-color/LICENSE.txt",
        "googlefonts/nunito":"Nunito/LICENSE",
        "foliojs/fontkit":"fontkit/foliojs-fontkit-LICENSE.txt",
        "lovell/sharp-libvips":"sharp-win32-x64/THIRD-PARTY-NOTICES.md"
    }
    catalog = HOME.parent / "docs" / "licenses" / "SOURCES.json"
    if slug in references and catalog.exists():
        record = json.loads(catalog.read_text("utf8")).get(references[slug])
        if record:
            return {"url":record["source"], "member":record.get("member",""), "bytes":record["bytes"],
                    "sha256":record["sha256"], "collected_at":now()}
    root = "https://raw.githubusercontent.com/" + info["full_name"] + "/" + info.get("default_commit", info["default_branch"]) + "/"
    files = {"FFmpeg/FFmpeg": "LICENSE.md", "ImageMagick/ImageMagick": "LICENSE",
             "jgm/pandoc": "COPYING.md", "sharkdp/fd": "LICENSE-MIT",

             "libvips/libvips": "LICENSE", "lucide-icons/lucide": "LICENSE",
             "lovell/sharp": "LICENSE", "Tichau/FileConverter": "LICENSE.md",
             "dotnet/wpf": "LICENSE.TXT", "qpdf/qpdf": "LICENSE.txt",
             "qarmin/czkawka": "czkawka_cli/Cargo.toml", "markedjs/marked": "LICENSE",
             "sindresorhus/globby": "license", "dotnet/winforms": "LICENSE.TXT",
             "DevToys-app/DevToys": "LICENSE.md", "tauri-apps/tauri": "LICENSE-MIT",
             "pdfcpu/pdfcpu": "LICENSE.txt",
             "microsoft/TypeScript": "LICENSE.txt", "Hopding/pdf-lib": "LICENSE.md",
             "BurntSushi/ripgrep": "LICENSE-MIT", "Hopding/fontkit": "README.md",
             "citation-js/citation-js": "LICENSE.md", "omgovich/colord": "LICENSE.md",
             "sindresorhus/p-queue": "license", "soldair/node-qrcode": "license",
             "evanw/esbuild": "LICENSE.md"}
    if slug == "MicrosoftEdge/WebView2Samples":
        return {"url": info["html_url"], "license": "no top-level license found, use documentation only",
                "collected_at": now()}
    if slug in ("libvips/build-win64-mxe", "danielgatis/rembg"):
        query = "?ref=v8.18.8" if slug == "libvips/build-win64-mxe" else ""
        meta = json.loads(fetch("https://api.github.com/repos/" + slug + "/license" + query)[0])
        data = base64.b64decode(meta["content"])
        return {"url":meta["html_url"],"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest(),
                "collected_at":now()}
    name = files.get(slug, "LICENSE")
    data, final = (public_source if "default_commit" in info else fetch)(root + name)
    return {"url": final, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
            "collected_at": now()}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--part", choices=["all", "github", "assets", "licenses"], default="all")
    parser.add_argument("--github-offset", type=int, default=0,
                        help="Skip this many repository records when refreshing an existing snapshot.")
    parser.add_argument("slugs", nargs="*")
    args = parser.parse_args()
    if args.github_offset < 0:
        parser.error("--github-offset must be nonnegative")
    failed = False
    for name, func in [("github", repo), ("assets", assets), ("licenses", licensing)]:
        if args.part not in ["all", name]:
            continue
        out = HOME / (name + ".json")
        result = json.loads(out.read_text("utf-8")) if out.exists() else {}
        queue = args.slugs or (REPOS if name != "assets" else REPOS[:17] + [
            "electron/electron", "libvips/libvips", "oschwartz10612/poppler-windows",
            "danielgatis/rembg", "microsoft/onnxruntime", "naptha/tesseract.js-core", "naptha/tessdata",
            "jitsi/rnnoise-wasm"])
        if name == "licenses":
            data = json.loads((HOME / "github.json").read_text("utf8"))
            queue = [slug for slug in queue if slug in data]
        if name == "github":
            queue = queue[args.github_offset:]
            queue = [slug for slug in queue if slug not in result or not args.resume]
            if len(queue)>55:
                print("Reading 55 records. After quota reset use --resume for missing entries or",
                      "--github-offset", args.github_offset + 55, "to refresh existing entries.")
                queue = queue[:55]
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            jobs = {pool.submit(func, slug): slug for slug in queue if slug not in result or not args.resume}
            for job in concurrent.futures.as_completed(jobs):
                slug = jobs[job]
                try:
                    result[slug] = job.result()
                    data = json.dumps(result, sort_keys=True, ensure_ascii=False, indent=2) + "\n"
                    out.with_suffix(".tmp").write_text(data, "utf-8")
                    out.with_suffix(".tmp").replace(out)
                    print(name, slug, str(result[slug])[:190], flush=True)
                except Exception as exc:
                    print("ERROR", name, slug, str(exc), file=sys.stderr, flush=True)
                    failed = True
    return int(failed)

if __name__ == "__main__":
    sys.exit(main())
