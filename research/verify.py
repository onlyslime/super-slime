"""Check research snapshots and supplemental notices without network access.

Run from the repository root with py -B research/verify.py.
A passing result means that the recorded files are internally consistent.
It is not a redistribution clearance or a substitute for reading the licenses.
"""
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys
from collect import REPOS
from rnnoise import wasm_bytes

HOME = Path(__file__).resolve().parent
ROOT = HOME.parent
LICENSES = ROOT / "docs" / "licenses"
RUST = LICENSES / "canvas-native" / "rust"
issues = []


def read(path):
    return json.loads(path.read_text("utf8"))


def check(condition, message):
    if not condition:
        issues.append(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def research():
    github = read(HOME / "github.json")
    licenses = read(HOME / "licenses.json")
    packages = read(HOME / "packages.json")
    check(set(REPOS) == set(github) == set(licenses), "incomplete project list")
    doc = (ROOT / "OPEN_SOURCE_RESEARCH.md").read_text("utf8")
    rows = [line for line in doc.splitlines() if line.startswith("| [")]
    check(len(rows) == len(github), "unexpected number of project rows")
    check(f"覆盖 {len(github)} 个 GitHub 项目" in doc, "project summary count differs from snapshot")
    for slug, entry in github.items():
        url = "(" + entry["html_url"] + ")"
        selected = [line for line in rows if url in line]
        check(len(selected) == 1, slug + " should have a single row")
        if selected:
            columns = selected[0].split("|")
            check(len(columns) == 9, slug + " invalid table format")
            if len(columns) == 9:
                check(columns[2].strip() == format(entry["stargazers_count"], ",d"), slug + " stars mismatch")
                check(columns[3].strip() == entry["pushed_at"][:10], slug + " date mismatch")
        check(licenses.get(slug, {}).get("url", "").startswith("https://"), slug + " missing license source")
    for name, item in packages.items():
        if "unpacked_bytes" in item:
            check(name + " " + item["version"] in doc, name + " missing package/version")
    manifest = read(ROOT / "package.json")
    lock = read(ROOT / "package-lock.json")["packages"]
    for name in manifest["dependencies"]:
        version = packages.get(name, {}).get("version")
        check(bool(version) and version == lock.get("node_modules/" + name, {}).get("version"),
              name + " snapshot/lock mismatch")
    print("Projects:", len(github), "Registry records:", len(packages),
          "Runtime dependencies:", len(manifest["dependencies"]))
    media(doc, packages, licenses, lock)
    browser_video(doc, packages["mediabunny"], licenses["Vanilagy/mediabunny"], lock)
    external_ocr(doc, packages, licenses, lock)
    external_noise(doc, packages, licenses, lock)
    external_mobile_ml(doc, licenses, lock)


def external_mobile_ml(research_doc, licenses, lock):
    """Check the external engine table and the release pin without downloading assets."""
    from mobile_ml import PINS, HF_EDGE, HF_URL, HF_VERSION, CDN
    snapshot = read(HOME / "mobile-ml.json")
    specs = read(ROOT / "scripts/mobile-assets.json")
    report = (ROOT / "docs/android-ml-evaluation.md").read_text("utf8")
    policy = (ROOT / "scripts/licenses.mjs").read_text("utf8")
    files = snapshot["files"]
    packages = snapshot["packages"]
    canonical = json.dumps([specs, files, packages], ensure_ascii=False, separators=(",", ":")).encode()
    check(sha(canonical) in policy, "Mobile ML source inventory differs from reviewed policy")
    check(set(packages) == set(PINS), "unexpected executable package")
    check(len(specs) == 6 and {s["id"] for s in specs} == set(files),
          "mobile models and engine manifest out of sync")
    for name, p in packages.items():
        check(PINS[name] == (p["version"], p["integrity"]), name + " npm tarball pin changed")
        check("node_modules/" + name not in lock, "unexpected dependency on external model " + name)
    m = packages["onnxruntime-web"]["map"]["members"]
    check(len(m) == 39 and sum(item.startswith("../../common/lib/") for item in m) == 21,
          "Review ONNX Runtime program source map")
    check(packages["@rmbg/model-u2netp"]["license"] is None, "Recheck new npm mirror license")
    check(packages["@fugood/node-whisper-wasm"]["git_head"] in licenses["mybigday/whisper.node"]["url"],
          "Whisper JS source and MIT mismatch")
    groups = {"speech": ["audio.transcribe", "video.transcribe"], "matte": ["image.cutout"]}
    for s in specs:
        row = files[s["id"]]
        check(s["uses"] == groups[s["format"]], "unexpected tool link " + s["id"])
        if s["id"] == "whisper-model":
            check(s["version"] == HF_VERSION and row["url"] == HF_URL and row["redirect"] == HF_EDGE,
                  "whisper.cpp source or redirection differs")
        else:
            name = s["package"]
            check(s["version"] == packages[name]["version"] and
                  row["url"] == CDN + name + "@" + s["version"] + "/" + s["file"],
                  "unexpected CDN target " + s["id"])
        check((s["size"], s["hash"]) == (row["bytes"], row["sha256"]), "ML payload changed " + s["id"])
        check(row["url"] in report and row["sha256"] in report and f'{row["bytes"]:,}' in report,
              "missing technical evidence " + s["id"])
    check(files["u2netp"]["sha256"] == read(ROOT / "src/shared/subject-model.json")["assets"][0]["sha256"],
          "Windows and Android U2NetP model bytes differ")
    for group in groups:
        total = sum(s["size"] for s in specs if s["format"] == group)
        check(f"{total:,}" in research_doc and f"{total:,}" in report, "missing mobile download total " + group)
    print("External Android ML files:", len(files), "without npm runtime installation")


def external_noise(doc, packages, licenses, lock):
    """Recheck the source, notice files and all captured weights without downloads."""
    name = "@jitsi/rnnoise-wasm"
    repo = "jitsi/rnnoise-wasm"
    pkg = packages[name]
    asset = pkg["external_files"]["rnnoise"]
    entry = lock["node_modules/" + name]
    upstream = read(HOME / "assets.json")[repo]
    model = upstream["model"]
    script = (ROOT / "scripts/licenses.mjs").read_text("utf8")
    check(pkg["source"] == entry["resolved"] and pkg["version"] == entry["version"] == "0.2.1"
          and pkg["integrity"] == entry["integrity"], "Jitsi archive differs from lock")
    check(pkg["license"] == licenses[repo]["license"] == "Apache-2.0" and
          licenses[repo]["member"] == "package/LICENSE", "Jitsi declaration missing")
    check(upstream["git_head"] == pkg["git_head"] and upstream["sync_sha256"] == asset["sha256"] and
          upstream["rnnoise_commit"] in licenses["xiph/rnnoise"]["url"], "Jitsi submodule or npm mismatch")
    for token in [pkg["git_head"], pkg["integrity"], licenses[repo]["sha256"], asset["sha256"], asset["path"],
                  upstream["rnnoise_commit"], upstream["emscripten"], upstream["wasm_sha256"], model["url"]]:
        check(token in script, "Missing noise pin " + token)
    for token in [asset["sha256"], f'{asset["bytes"]:,} 字节', f'{upstream["wasm_bytes"]:,} 字节',
                  model["url"], "xiph/rnnoise/issues/284", "xiph/rnnoise/issues/286"]:
        check(token in doc, "Missing noise reference " + token)
    check(len(model["matched_arrays"]) == 43 and len(model["unused_float_alternatives"]) == 7,
          "Review new model layout")
    check(licenses["xiph/rnnoise"]["sha256"] == sha((LICENSES / "rnnoise/RNNoise-COPYING.txt").read_bytes()),
          "Xiph COPYING mismatch")
    folder = ROOT / "node_modules" / name
    if folder.is_dir():
        check(read(folder / "package.json")["licenses"][0]["type"] == pkg["license"],
              "Jitsi legacy licenses field changed")
        check(licenses[repo]["sha256"] == sha((folder / "LICENSE").read_bytes()), "Jitsi LICENSE changed")
        js = (folder / asset["path"]).read_bytes()
        blob = hashlib.sha1(("blob " + str(len(js)) + "\0").encode() + js).hexdigest()
        check(sha(js) == asset["sha256"] and len(js) == asset["bytes"] and blob == asset["git_blob"],
              "Jitsi sync bytes mismatch")
        wasm = wasm_bytes(js)
        check(len(wasm) == upstream["wasm_bytes"] and sha(wasm) == upstream["wasm_sha256"],
              "Jitsi WASM payload differs")
        for label, row in model["matched_arrays"].items():
            start = row["offset"]
            check(sha(wasm[start:start + row["bytes"]]) == row["sha256"], "RNNoise weight mismatch " + label)
    print("External RNNoise source pins checked. Local WASM present:", folder.is_dir())


def external_ocr(doc, packages, licenses, lock):
    """Compare npm, GitHub blob IDs, external-only pins and optional local installs."""
    assets = read(HOME / "assets.json")
    script = (ROOT / "scripts/licenses.mjs").read_text("utf8")
    selected = {
        "tesseract.js-core": ("naptha/tesseract.js-core", {"ocr-core", "ocr-wasm"}),
        "@tesseract.js-data/chi_sim": ("naptha/tessdata", {"ocr-chi"}),
        "@tesseract.js-data/eng": ("naptha/tessdata", {"ocr-eng"})
    }
    total = 0
    for name, (repo, ids) in selected.items():
        pkg = packages[name]
        entry = lock["node_modules/" + name]
        check(pkg["integrity"] == entry["integrity"] and pkg["source"] == entry["resolved"] and
              pkg["version"] == entry["version"] and pkg["license"] == entry["license"],
              "OCR package mismatch " + name)
        check(pkg["git_head"] == assets[repo]["git_head"] and pkg["git_head"] in script and
              pkg["integrity"] in script, "OCR source pin missing " + name)
        check(set(pkg["external_files"]) == ids, "Unexpected OCR inputs " + name)
        for key, item in pkg["external_files"].items():
            total += item["bytes"]
            check(assets[repo]["files"][item["path"]] == item["git_blob"], key + " Git blob differs")
            check(item["sha256"] in script and item["path"] in script and key in script and
                  f'{item["bytes"]:,} 字节' in doc, key + " build or documentation mismatch")
            if "expanded_bytes" in item:
                check(item["expanded_sha256"] in script and f'{item["expanded_bytes"]:,} 字节' in doc,
                      key + " expanded model pin mismatch")
            folder = ROOT / "node_modules" / name
            if folder.is_dir():
                data = (folder / item["path"]).read_bytes()
                blob = hashlib.sha1(("blob " + str(len(data)) + "\0").encode() + data).hexdigest()
                check(sha(data) == item["sha256"] and len(data) == item["bytes"] and blob == item["git_blob"],
                      key + " installed bytes differ")
                if "expanded_bytes" in item and sha(data) == item["sha256"]:
                    expanded = gzip.decompress(data)
                    check(sha(expanded) == item["expanded_sha256"] and len(expanded) == item["expanded_bytes"],
                          key + " decompressed model mismatch")
    check(f"{total:,} 字节" in doc, "OCR total size missing")
    check(assets["naptha/tessdata"]["submodules"]["tesseract-ocr/tessdata_best"] in
          licenses["tesseract-ocr/tessdata_best"]["url"], "OCR model license source mismatch")
    check(assets["naptha/tesseract.js-core"]["submodules"]["third_party/leptonica"] in
          licenses["DanBloomberg/leptonica"]["url"], "Leptonica license source mismatch")
    print("External OCR files checked:", total, "bytes")


def browser_video(doc, pkg, license_record, lock):
    """Keep the separately acquired ESM, source offer and MPL text tied to one release."""
    entry = lock["node_modules/mediabunny"]
    check(pkg["version"] == entry["version"] == license_record["version"], "Mediabunny version mismatch")
    check(entry["integrity"] == pkg["integrity"] and entry["resolved"] == license_record["url"],
          "Mediabunny npm archive mismatch")
    check(pkg["license"] == entry["license"] == license_record["license"] == "MPL-2.0",
          "Mediabunny license mismatch")
    check(sha((LICENSES / "mediabunny/MPL-2.0.txt").read_bytes()) == license_record["sha256"],
          "Mediabunny MPL text mismatch")
    check(pkg["module_sha256"] in doc and f'{pkg["module_bytes"]:,} 字节' in doc and pkg["module"] in doc,
          "Mediabunny browser file missing from research")
    check(pkg["git_head"] in doc and pkg["git_head"] in pkg["source_tree"],
          "Mediabunny source link missing")
    expected = {"shared/" + f + ".ts" for f in ("aac-misc", "ac3-misc", "bitstream", "mp3-misc", "truehd-misc")}
    check(expected | {"LICENSE", "package.json", "package-lock.json", "scripts/build.sh", "scripts/bundle.ts"}
          == set(pkg["source_blobs"]), "Mediabunny source snapshot missing build or shared files")
    check(all(re.fullmatch("[0-9a-f]{40}", v) for v in pkg["source_blobs"].values()),
          "Invalid Git blob identifier")
    script = (ROOT / "scripts/licenses.mjs").read_text("utf8")
    check(all(pkg[key] in script for key in ("module", "version", "module_sha256", "git_head", "integrity")),
          "Mediabunny build audit pin differs from research")
    folder = ROOT / "node_modules/mediabunny"
    if folder.exists():
        bundle = (folder / pkg["module"]).read_bytes()
        check(len(bundle) == pkg["module_bytes"] and sha(bundle) == pkg["module_sha256"],
              "Mediabunny ESM digest mismatch")
        files = sorted(p.relative_to(folder).as_posix() for p in (folder / "src").rglob("*") if p.is_file())
        sums = "".join(sha((folder / name).read_bytes()) + "  " + name + "\n" for name in files)
        check(len(files) == pkg["src_files"] and sha(sums.encode()) == pkg["src_checksums_sha256"],
              "Mediabunny sources differ from verified npm archive")
        debug = (folder / "dist/bundles/mediabunny.mjs").read_text("utf8")
        check(set(re.findall(r"^// (shared/[^\n]+\.ts)$", debug, re.M)) == expected,
              "Mediabunny shared source list changed")
    print("External video module and source snapshot checked. Installed:", folder.exists())


def media(doc, packages, licenses, lock):
    """Cross-check the release assets without downloading or executing models."""
    gif = packages["gif.js"]
    js = lock["node_modules/gif.js"]
    check(gif["integrity"] == js["integrity"], "gif.js npm integrity mismatch")
    check(licenses["jnordberg/gif.js"]["url"] == js["resolved"], "gif.js npm source mismatch")
    check(f'{gif["worker_bytes"]:,} 字节' in doc, "gif.js Worker size missing from research")
    folder = ROOT / "node_modules" / "gif.js"
    if folder.exists():
        worker = (folder / "dist" / "gif.worker.js").read_bytes()
        check(len(worker) == gif["worker_bytes"] and sha(worker) == gif["worker_sha256"],
              "gif.js Worker size or SHA-256 mismatch")
        readme = (folder / "README.md").read_bytes()
        check(sha(readme) == licenses["jnordberg/gif.js"]["sha256"], "gif.js README license changed")
        check(b"Copyright (c) 2013 Johan Nordberg" in readme, "gif.js author notice missing")
    releases = read(HOME / "assets.json")
    runner = releases["microsoft/onnxruntime"]
    model = releases["danielgatis/rembg"]
    for record in [runner, model]:
        check(record["release"] in doc and f'{record["asset"]["bytes"]:,} 字节' in doc,
              "missing release or size " + record["filename"])
    check("rembg " + packages["rembg"]["version"] in doc, "rembg Python metadata is stale")
    info = read(ROOT / "src" / "shared" / "subject-model.json")
    asset = model["asset"]
    check(info["entry"] == model["filename"], "model filename mismatch")
    check(info["version"] == model["tag"] + "-" + str(asset["id"]), "model version mismatch")
    check(len(info["assets"]) == 1, "unexpected subject-model assets")
    target = info["assets"][0]
    check(target["fallback"] == "https://api.github.com/repos/danielgatis/rembg/releases/assets/" +
          str(asset["id"]), "model fallback is not the reviewed GitHub asset")
    check(target["url"] == asset["url"] and target["size"] == asset["bytes"], "model URL or size mismatch")
    check(target["sha256"] == asset.get("local_sha256") and target["sha256"] in doc,
          "model local SHA-256 mismatch")
    if asset["github_digest"]:
        check(asset["github_digest"] == "sha256:" + target["sha256"], "GitHub model digest mismatch")
    local = ROOT / ".cache" / "engines" / "u2netp.onnx"
    if local.is_file():
        check(local.stat().st_size == target["size"] and sha(local.read_bytes()) == target["sha256"],
              "local model differs from the reviewed asset")
    for ref in ("xuebinqin/U-2-Net/issues/208", "danielgatis/rembg/issues/837"):
        check("https://github.com/" + ref in doc, "model rights reference missing " + ref)
    print("GIF and model metadata checked. Optional model present:", local.is_file())


def notices():
    sources = read(LICENSES / "SOURCES.json")
    for relative, item in sources.items():
        path = LICENSES / relative
        if not path.resolve().is_relative_to(LICENSES.resolve()) or not path.is_file():
            issues.append(relative + " missing or invalid file")
            continue
        body = path.read_bytes()
        check(item.get("source", "").startswith("https://"), relative + " missing source")
        check(item["sha256"] == sha(body) and item["bytes"] == len(body), relative + " bytes changed")
    for doc in (ROOT / "docs" / "license-review.md", ROOT / "OPEN_SOURCE_RESEARCH.md"):
        for link in re.findall(r"\]\(((?:docs/)?licenses/[^)]+)\)", doc.read_text("utf8")):
            check((doc.parent / link).is_file(), str(doc.name) + " broken license path " + link)
    print("License files:", len(sources))
    index = read(RUST / "SOURCES.json")
    texts = (RUST / "NOTICES.txt").read_bytes()
    for key, item in index["notices"].items():
        offset = item["offset"]
        check(sha(texts[offset:offset + item["bytes"]]) == key, "notice offset/content mismatch " + key)
    components = read(LICENSES / "canvas-native" / "sbom.cdx.json")["components"]
    crates = {c["name"] + "-" + c["version"]: c for c in components
              if c.get("hashes") and c.get("purl", "").startswith("pkg:cargo/")}
    missing = sorted(crates.keys() - index["crates"].keys())
    for key, data in index["crates"].items():
        hashes = crates.get(key, {}).get("hashes", [])
        check(any(h["alg"] == "SHA-256" and h["content"] == data["archive_sha256"] for h in hashes),
              key + " SBOM mismatch")
        for digest in data["notices"].values():
            check(digest in index["notices"], key + " missing notice body")
    print("Rust archives indexed:", len(index["crates"]), "/", len(crates),
          "Distinct notices:", len(index["notices"]))
    if missing:
        print("Review pending:", ", ".join(missing))
    omitted = {k for k, v in index["crates"].items() if not v.get("notices")}
    covered = set()
    for path, notice in sources.items():
        if not path.startswith("canvas-native/rust/official/"):
            continue
        for commit, data in notice["revisions"].items():
            check(re.fullmatch("[0-9a-f]{40}", commit) and ("/" + commit + "/") in data["source"],
                  "unverified source revision " + path)
            for key, crate in data["crates"].items():
                record = index["crates"].get(key, {})
                check(record.get("url") == crate["url"] and record.get("archive_sha256") == crate["archive_sha256"],
                      key + " source repository / crate mismatch")
                check({"expression": notice["license"]} in record.get("license", []),
                      key + " source repository license mismatch")
                covered.add(key)
    mpl = sources["canvas-native/MPL-2.0.txt"]["associatedCrate"]
    record = index["crates"].get(mpl["name"], {})
    check(record.get("archive_sha256") == mpl["archive_sha256"] and record.get("url") == mpl["source"]
          and {"expression": "MPL-2.0"} in record.get("license", []), "selectors source license mismatch")
    covered.add(mpl["name"])
    print("Archives without in-package notices covered from other sources:", len(covered & omitted))
    if omitted - covered:
        print("No conventional license filename or supplemental source:", ", ".join(sorted(omitted - covered)))


if __name__ == "__main__":
    research()
    notices()
    if issues:
        print("\n".join(issues), file=sys.stderr)
        raise SystemExit(1)
    print("Snapshot checks passed.")
