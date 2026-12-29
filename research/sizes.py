"""Snapshot package sizes from official registries. No package is installed."""
from collect import HOME, fetch, now
import base64
import concurrent.futures
import gzip
import hashlib
import io
import json
import re
import sys
import tarfile

NPM = """react react-dom typescript vite lucide-react pinyin-pro fuse.js
sharp @img/sharp-win32-x64 pdf-lib pdfjs-dist
@napi-rs/canvas @napi-rs/canvas-win32-x64-msvc globby archiver yauzl yazl
fast-xml-parser systeminformation marked dompurify katex mathjs
@citation-js/core @citation-js/plugin-bibtex @pdf-lib/fontkit colord csv-parse csv-stringify
diff docx echarts exceljs exifr fflate htmlparser2 iconv-lite jsqr mammoth p-queue pixelmatch
qrcode sql-formatter turndown yaml esbuild @esbuild/win32-x64 tsx playwright-core png-to-ico @pdf-lib/upng fontkit
@fontsource-variable/nunito @iconify-json/fluent-color gif.js mediabunny
tesseract.js-core @tesseract.js-data/chi_sim @tesseract.js-data/eng @jitsi/rnnoise-wasm""".split()
PYPI = ["PaddleOCR", "PaddlePaddle", "PySide6_Essentials", "rembg"]
lock = HOME.parent / "package-lock.json"
resolved = json.loads(lock.read_text("utf8")).get("packages", {}) if lock.exists() else {}

EXTERNAL = {
    "@jitsi/rnnoise-wasm": {"rnnoise": "dist/rnnoise-sync.js"},
    "tesseract.js-core": {"ocr-core": "tesseract-core-simd-lstm.js", "ocr-wasm": "tesseract-core-simd-lstm.wasm"},
    "@tesseract.js-data/chi_sim": {"ocr-chi": "4.0.0_best_int/chi_sim.traineddata.gz"},
    "@tesseract.js-data/eng": {"ocr-eng": "4.0.0_best_int/eng.traineddata.gz"}
}

def external_package(name, url, pkg):
    """Inspect the pinned npm archive. A local copy is usable only after integrity verification."""
    item = resolved["node_modules/" + name]
    source = pkg["dist"]["tarball"]
    if not source.startswith("https://registry.npmjs.org/") or source != item["resolved"]:
        raise ValueError("Unexpected external archive source")
    cache = HOME.parent / ".cache" / "mobile-ocr"
    candidate = cache / (name.split("/")[-1] + ".tgz")
    data = candidate.read_bytes() if name != "@jitsi/rnnoise-wasm" and candidate.is_file() else fetch(source)[0]
    integrity = "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")
    if integrity != item["integrity"] or integrity != pkg["dist"]["integrity"]:
        raise ValueError("Unexpected external archive integrity")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        size = sum(m.size for m in archive if m.isfile())
        if size != pkg["dist"]["unpackedSize"]:
            raise ValueError("Unexpected external package size")
        for asset, path in EXTERNAL[name].items():
            b = archive.extractfile("package/" + path).read()
            blob = hashlib.sha1(("blob " + str(len(b)) + "\0").encode() + b).hexdigest()
            target = {"path": path, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest(),
                      "git_blob": blob, "url": "https://cdn.jsdelivr.net/npm/" + name + "@" + pkg["version"] + "/" + path}
            if path.endswith(".gz"):
                raw = gzip.decompress(b)
                target.update({"expanded_bytes": len(raw), "expanded_sha256": hashlib.sha256(raw).hexdigest()})
            if "--verify-cdn" in sys.argv:
                if fetch(target["url"])[0] != b:
                    raise ValueError("CDN asset differs from npm original " + asset)
            files[asset] = target
    declared = pkg.get("license")
    if name == "@jitsi/rnnoise-wasm":
        # npm's legacy licenses[] field is not copied into the current lockfile.
        declared, = [value["type"] for value in pkg["licenses"]]
    return {"url": url, "version": pkg["version"], "license": declared, "source": source,
            "git_head": pkg["gitHead"], "unpacked_bytes": size, "archive_bytes": len(data),
            "integrity": integrity, "external_files": files, "collected_at": now()}

def metadata(name):
    if name in PYPI:
        url = "https://pypi.org/pypi/" + name + "/json"
        pkg = json.loads(fetch(url)[0])
        wheels = [f for f in pkg["urls"] if f["filename"].endswith(("win_amd64.whl", "none-any.whl"))]
        first = next((f for f in wheels if "cp312" in f["filename"]), wheels[0])
        return {"url": url, "version": pkg["info"]["version"], "wheel": first["filename"],
                "bytes": first["size"], "collected_at": now()}
    pinned = resolved.get("node_modules/" + name, {}).get("version", "latest")
    url = "https://registry.npmjs.org/" + name.replace("/", "%2f") + "/" + pinned
    pkg = json.loads(fetch(url)[0])
    if name in EXTERNAL:
        return external_package(name, url, pkg)
    if name in ("gif.js", "mediabunny"):
        # Inspect the pinned tarball in memory and record the actual mobile
        # input independently. Older releases may lack dist.unpackedSize.
        item = resolved["node_modules/" + name]
        source = pkg["dist"]["tarball"]
        if not source.startswith("https://registry.npmjs.org/") or source != item["resolved"]:
            raise ValueError("Unexpected " + name + " source")
        data = fetch(source)[0]
        integrity = "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode("ascii")
        if integrity != item["integrity"] or integrity != pkg["dist"]["integrity"]:
            raise ValueError("Unexpected " + name + " archive")
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            size = sum(f.size for f in archive.getmembers() if f.isfile())
            if name == "mediabunny":
                if size != pkg["dist"]["unpackedSize"]:
                    raise ValueError("Unexpected Mediabunny archive size")
                module = "dist/bundles/mediabunny.min.mjs"
                bundle = archive.extractfile("package/" + module).read()
                src = sorted(m.name for m in archive if m.isfile() and m.name.startswith("package/src/"))
                checksums = "".join(hashlib.sha256(archive.extractfile(path).read()).hexdigest()
                                    + "  " + path[len("package/"):] + "\n" for path in src)
                # The npm archive omits shared/*.ts used by the browser build.
                # Verify every src file against npm's gitHead and record the
                # matching shared sources and build inputs by Git blob ID.
                head = pkg["gitHead"]
                if not re.fullmatch("[0-9a-f]{40}", head):
                    raise ValueError("Unexpected gitHead")
                tree_url = "https://api.github.com/repos/Vanilagy/mediabunny/git/trees/" + head + "?recursive=1"
                git = json.loads(fetch(tree_url)[0])
                if git["truncated"] or git["sha"] != head:
                    raise ValueError("Incomplete upstream source tree")
                tree = {m["path"]: m["sha"] for m in git["tree"] if m["type"] == "blob"}
                actual = {}
                for path in src:
                    body = archive.extractfile(path).read()
                    header = ("blob " + str(len(body)) + "\0").encode()
                    actual[path[len("package/"):]] = hashlib.sha1(header + body).hexdigest()
                if actual != {k: v for k, v in tree.items() if k.startswith("src/")}:
                    raise ValueError("npm src differs from the corresponding upstream commit")
                debug = archive.extractfile("package/dist/bundles/mediabunny.mjs").read().decode()
                shared = sorted(set(re.findall(r"^// (shared/[^\n]+\.ts)$", debug, re.M)))
                extra = shared + ["LICENSE", "package.json", "package-lock.json", "scripts/build.sh",
                                  "scripts/bundle.ts"]
                return {"url": url, "version": pkg["version"], "license": pkg["license"],
                        "unpacked_bytes": size, "archive_bytes": len(data), "integrity": integrity,
                        "git_head": pkg["gitHead"], "module": module, "module_bytes": len(bundle),
                        "module_sha256": hashlib.sha256(bundle).hexdigest(), "src_files": len(src),
                        "src_checksums_sha256": hashlib.sha256(checksums.encode()).hexdigest(),
                        "source_tree": tree_url, "source_blobs": {key: tree[key] for key in extra},
                        "collected_at": now()}
            worker = archive.extractfile("package/dist/gif.worker.js").read()
        return {"url": url, "version": pkg["version"], "license": pkg["license"],
                "unpacked_bytes": size, "archive_bytes": len(data), "integrity": integrity,
                "worker_bytes": len(worker), "worker_sha256": hashlib.sha256(worker).hexdigest(),
                "collected_at": now()}
    return {"url": url, "version": pkg["version"], "license": pkg.get("license"),
            "unpacked_bytes": pkg["dist"]["unpackedSize"], "collected_at": now()}

if __name__ == "__main__":
    output = HOME / "packages.json"
    records = json.loads(output.read_text("utf8")) if output.exists() else {}
    failed = False
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        names = [arg for arg in sys.argv[1:] if arg != "--verify-cdn"]
        queries = {pool.submit(metadata, name): name for name in (names or NPM + PYPI)}
        for job in concurrent.futures.as_completed(queries):
            try:
                records[queries[job]] = job.result()
                print(queries[job], job.result(), flush=True)
                output.write_text(json.dumps(records, sort_keys=True, ensure_ascii=False, indent=2)
                                  + "\n", "utf8")
            except Exception as exc:
                print("ERROR", queries[job], str(exc), file=sys.stderr, flush=True)
                failed = True
    sys.exit(int(failed))

