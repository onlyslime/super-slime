"""Reproduce six external Android ML pins in memory without executing the payloads.

Run py -B research/mobile_ml.py to compare with the existing snapshot.
Use --record only after a deliberate version review. The offline build needs
only the recorded metadata and notices. No local documents are inspected.
"""
import argparse
import base64
import concurrent.futures
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
import urllib.parse
import urllib.request
from collect import HOME, now

ROOT = HOME.parent
FILE = HOME / "mobile-ml.json"
HF_VERSION = "5359861c739e955e79d9a303bcbc70fb988958b1"
HF_NAME = "ggerganov/whisper.cpp"
HF_FILE = "ggml-tiny-q5_1.bin"
HF_URL = "https://huggingface.co/" + HF_NAME + "/resolve/" + HF_VERSION + "/" + HF_FILE
HF_EDGE = ("https://us.aws.cdn.hf.co/xet-bridge-us/641ab5d15d107c5c5f346372/"
           "3e8822ab7e529860cd1844c54901cab7615db4e74c414caf40131e17036794d3")
NPM = "https://registry.npmjs.org/"
CDN = "https://cdn.jsdelivr.net/npm/"
PINS = {
    "onnxruntime-web": ("1.31.1", "sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw=="),
    "@rmbg/model-u2netp": ("0.0.1", "sha512-X/esC60di2GxORtpQs0r3scRNkW2HPy7icqd/4l+6kFKOSEXakn1pXCFledjGuTaxHBS0Q4aP1q/sxTCyf3q+A=="),
    "@fugood/node-whisper-wasm": ("1.2.0-rc.3", "sha512-3r0MHhLCHDN/oQUD8bF883bV60b7Meu9xOikq8JHEwqRNqkJcKtDbw8UCULrGA35HqwSdsyP94wKzu1mEN5S4w==")
}


def read(p):
    return json.loads(p.read_bytes())


def sha(b):
    return hashlib.sha256(b).hexdigest()


class Redirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, url):
        parsed = urllib.parse.urlsplit(url)
        # Never record, echo or cache the temporary CDN query.
        if (req.full_url != HF_URL or code != 302 or parsed.fragment or not parsed.query or
                parsed._replace(query="").geturl() != HF_EDGE):
            raise ValueError("Unexpected redirect. Review the public source.")
        return super().redirect_request(req, fp, code, msg, headers, url)


def get(url, limit):
    request = urllib.request.Request(url, headers={"User-Agent": "super-slime OSS review"})
    try:
        with urllib.request.build_opener(Redirect).open(request, timeout=90) as response:
            data = response.read(limit + 1)
            target = urllib.parse.urlsplit(response.url)._replace(query="").geturl()
            if response.status != 200 or target != (HF_EDGE if url == HF_URL else url) or len(data) > limit:
                raise ValueError("unexpected response")
            return data
    except Exception as exc:
        raise RuntimeError("Public reference check failed: " + url + " (" + type(exc).__name__ + ")") from None


def npm(name, specs):
    version, integrity = PINS[name]
    endpoint = NPM + name.replace("/", "%2f") + "/" + version
    meta = json.loads(get(endpoint, 2_000_000))
    source = NPM + name + "/-/" + name.split("/")[-1] + "-" + version + ".tgz"
    if meta["name"] != name or meta["version"] != version or meta["dist"]["tarball"] != source:
        raise ValueError("Unexpected upstream metadata " + name)
    body = get(source, 100_000_000)
    if ("sha512-" + base64.b64encode(hashlib.sha512(body).digest()).decode() != integrity or
            meta["dist"]["integrity"] != integrity):
        raise ValueError("New archive. Review before proceeding: " + name)
    info = {"version": version, "registry": endpoint, "source": source, "integrity": integrity,
            "archive_bytes": len(body), "license": meta.get("license"), "git_head": meta.get("gitHead")}
    files = {}
    with tarfile.open(fileobj=io.BytesIO(body), mode="r:gz") as tar:
        size = sum(m.size for m in tar.getmembers() if m.isfile())
        if size != meta["dist"]["unpackedSize"]:
            raise ValueError("Archive size changed")
        info["unpacked_bytes"] = size
        for s in specs:
            if s["package"] != name:
                continue
            if s["version"] != version or not re.fullmatch(r"(?:dist/|wasm/)?[\w.-]+", s["file"]):
                raise ValueError("Review version or path")
            data = tar.extractfile("package/" + s["file"]).read()
            url = CDN + name + "@" + version + "/" + s["file"]
            if data != get(url, s["size"]):
                raise ValueError("CDN file mismatch " + s["id"])
            files[s["id"]] = fingerprint(s, url, data)
        if name == "onnxruntime-web":
            path = "dist/ort.wasm.bundle.min.mjs.map"
            raw = tar.extractfile("package/" + path).read()
            members = json.loads(raw)["sources"]
            if len(members) != 39 or not all(m.startswith(("../../common/lib/", "../lib/"))
                    or m == "ort-wasm-simd-threaded.mjs" for m in members):
                raise ValueError("Review ONNX Runtime's embedded JavaScript dependencies")
            info["map"] = {"path": path, "sha256": sha(raw), "members": members}
    return name, info, files


def fingerprint(s, url, data):
    if len(data) != s["size"] or sha(data) != s["hash"]:
        raise ValueError("File digest mismatch: " + s["id"])
    # SHA-256 of the first 768 bytes allows the HTML audit to detect a
    # base64 data URL without reproducing any executable or model bytes.
    return {"url": url, "sha256": sha(data), "bytes": len(data), "prefix_sha256": sha(data[:768])}


def ggml(spec):
    if (spec["package"], spec["version"], spec["file"]) != (HF_NAME, HF_VERSION, HF_FILE):
        raise ValueError("Unexpected model revision")
    source = "https://huggingface.co/api/models/" + HF_NAME + "/tree/" + HF_VERSION
    entries = json.loads(get(source, 2_000_000))
    row, = [item for item in entries if item["path"] == HF_FILE]
    if row["lfs"]["oid"] != spec["hash"] or row["size"] != spec["size"]:
        raise ValueError("Hugging Face LFS mismatch")
    data = get(HF_URL, spec["size"])
    return {**fingerprint(spec, HF_URL, data), "lfs": source, "redirect": HF_EDGE}


def collect():
    specs = read(ROOT / "scripts/mobile-assets.json")
    data = {"packages": {}, "files": {}, "collected_at": now()}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [pool.submit(npm, name, specs) for name in PINS]
        model = pool.submit(ggml, next(item for item in specs if item["id"] == "whisper-model"))
        for job in jobs:
            name, package, files = job.result()
            data["packages"][name] = package
            data["files"].update(files)
        data["files"]["whisper-model"] = model.result()
    if len(data["files"]) != 6 or set(data["files"]) != {s["id"] for s in specs}:
        raise ValueError("Unexpected asset list")
    u2 = read(HOME / "assets.json")["danielgatis/rembg"]["asset"]
    if data["files"]["u2netp"]["sha256"] != u2["local_sha256"]:
        raise ValueError("U2NetP differs from the recorded Windows asset")
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--record", action="store_true")
    args = parser.parse_args()
    current = collect()
    if args.record:
        FILE.write_bytes((json.dumps(current, sort_keys=True, ensure_ascii=False, indent=2) + "\n").encode())
    else:
        existing = read(FILE)
        current["collected_at"] = existing["collected_at"]
        if current != existing:
            raise ValueError("Source metadata has changed")
    print("Verified", len(current["files"]), "external assets from three npm packages and one HF revision.")
