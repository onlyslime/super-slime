"""Reproduce supplemental notices in docs/licenses from local packages and upstream.
No binary is executed, installed or unpacked to disk by the network fetcher.
Usage: py -B research/capture_notices.py [--refresh]
"""
import concurrent.futures
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import tarfile
from collect import fetch

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "docs" / "licenses"
LOCK = json.loads((ROOT / "package-lock.json").read_text("utf8"))["packages"]
WEBVIEW = "1.0.4402.50"
WEBVIEW_URL = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{0}/microsoft.web.webview2.{0}.nupkg".format(WEBVIEW)
SKIA = "37e919d8669ebe4a8912dcef03db14b9b55f70c7"
VIPS_PACK = "2f980c03e4bdb18da89c4761bfd9828d6b4dd158"
NODE = "24.14.0"
ICU_LICENSE_BLOB = "5a2eda629500c36c75377c1d693d8b584fcf40e6"
ICU_LICENSE_DIGEST = "e55522d81edc687a341a4411e0776e54ca654e90147f354a90458aaced4116af"
FLUENT_LICENSE_BLOB = "bc9c36b28f467f7006c4e5f1be4ca0a1a0b895f3"
FLUENT_LICENSE_DIGEST = "69bc45dc42b9acb96a69823adbc6ae538374e3c0bde169b855b32c48eaaef52f"

def digest(b):
    return hashlib.sha256(b).hexdigest()

def record(target, name, data, url, member=None):
    path = DEST / name
    if not path.resolve().is_relative_to(DEST.resolve()):
        raise ValueError("not a license path")
    path.parent.mkdir(exist_ok=True, parents=True)
    if not path.exists() or path.read_bytes()!=data:
        path.write_bytes(data)
    info = {"source":url,"bytes":len(data),"sha256":digest(data)}
    if member:
        info["member"] = member
    target[name]=info

def source_package(package):
    return LOCK["node_modules/" + package]["resolved"]

def package_dir(package):
    return ROOT / "node_modules" / package

def capture_mediabunny(index):
    # These are license texts for a separately obtained browser component.
    # Do not copy the browser bundle or any of its implementation files here.
    package = "mediabunny"
    body = (package_dir(package) / "LICENSE").read_bytes()
    if digest(body) != "3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04":
        raise ValueError("Recheck the upstream Mediabunny license")
    record(index, "mediabunny/MPL-2.0.txt", body, source_package(package), "package/LICENSE")
    key = "mediabunny/halloweeks-MIT.txt"
    url = ("https://raw.githubusercontent.com/halloweeks/AES-128-CBC/"
           "3be68c8b14c9e29917acc36e842978a7ef9b3129/LICENSE")
    expected = "e6437f2d4632b15155f8577779ff227ac19fa2328d5fdefae13ed797a174b24c"
    path = DEST / key
    if "--refresh" not in sys.argv and path.exists() and digest(path.read_bytes()) == expected:
        body = path.read_bytes()
    else:
        body = fetch(url)[0]
    if digest(body) != expected:
        raise ValueError("Recheck the upstream MIT reference in Mediabunny")
    record(index, key, body, url)

def npm_archive_member(package, version, member):
    metadata = json.loads(fetch("https://registry.npmjs.org/"+package+"/"+version)[0])
    tar_url=metadata["dist"]["tarball"]
    data,_=fetch(tar_url)
    actual="sha512-"+base64.b64encode(hashlib.sha512(data).digest()).decode()
    if actual != metadata["dist"]["integrity"]:
        raise ValueError("invalid npm archive digest")
    with tarfile.open(fileobj=io.BytesIO(data),mode="r:gz") as tar:
        return tar.extractfile(member).read(),tar_url

def capture_ocr(index):
    # Preserve exact upstream copyright texts. The index records pinned
    # canonical URLs and any immutable source mirror actually used.
    for key, item in sorted(index.items()):
        if not key.startswith("ocr/"):
            continue
        saved = DEST / key
        if "--refresh" not in sys.argv and saved.is_file() and digest(saved.read_bytes()) == item["sha256"]:
            continue
        if item.get("member") == "package/LICENSE":
            if item["source"] != source_package("tesseract.js-core"):
                raise ValueError("Recheck OCR core version")
            body = (package_dir("tesseract.js-core") / "LICENSE").read_bytes()
        else:
            for url in dict.fromkeys([item["source"], item.get("mirror", item["source"])]):
                if not url.startswith("https://"):
                    raise ValueError("Unexpected OCR notice URL")
                try:
                    body = fetch(url)[0]
                    if digest(body) == item["sha256"]:
                        break
                except RuntimeError:
                    continue
            else:
                raise ValueError("Could not recover original OCR notice " + key)
        if digest(body) != item["sha256"] or len(body) != item["bytes"]:
            raise ValueError("OCR notice changed " + key)
        saved.parent.mkdir(exist_ok=True, parents=True)
        saved.write_bytes(body)

def capture_rnnoise(index):
    """Only retain the upstream notices. No executable, model or training data is archived."""
    rev = "372f7b4b76cde4ca1ec4605353dd17898a99de38"
    em = "https://raw.githubusercontent.com/emscripten-core/emscripten/3.1.14/"
    root = "https://raw.githubusercontent.com/xiph/rnnoise/" + rev + "/"
    for name, url, expected in [
        ("RNNoise-COPYING.txt", root + "COPYING", "45d37ca1cdb278c088e1aa85e0e65ca3a534ed86a28dcc96ca16810248a61d35"),
        ("Emscripten-LICENSE.txt", em + "LICENSE", "620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86"),
        ("musl-COPYRIGHT.txt", em + "system/lib/libc/musl/COPYRIGHT", "f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af"),
    ]:
        key = "rnnoise/" + name
        local = DEST / key
        body = local.read_bytes() if "--refresh" not in sys.argv and local.is_file() else fetch(url)[0]
        if digest(body) != expected:
            raise ValueError("Unexpected license bytes " + key)
        record(index, key, body, url)
    # Individual C headers include additional authors absent from COPYING.
    key = "rnnoise/source-notices.txt"
    local = DEST / key
    if ("--refresh" not in sys.argv and local.is_file() and
            digest(local.read_bytes()) == index.get(key, {}).get("sha256")):
        return
    url = "https://codeload.github.com/xiph/rnnoise/tar.gz/" + rev
    data = fetch(url)[0]
    expected = "40ff1568af151959933699fcbf2db3ee3c62fa9559557dbf61a65e7a12cd335d"
    if digest(data) != expected:
        raise ValueError("Review RNNoise source archive")
    entries = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for member in tar:
            filename = member.name.partition("/")[2]
            if not member.isfile() or not re.fullmatch(r"(?:src|include)/[\w-]+\.[ch]", filename):
                continue
            if filename.startswith(("src/dump_", "src/write_", "src/vec_avx", "src/vec_neon")):
                continue
            body = tar.extractfile(member).read()
            head = re.match(rb"(?:\s*/\*.*?\*/)+", body, flags=re.S)
            if not head or b"copyright" not in head[0].lower():
                if filename not in ("src/rnnoise_tables.c", "src/common.h"):
                    raise ValueError("Check RNNoise source " + filename)
                continue
            comment = head[0].strip()
            if b"redistribution" not in comment.lower():
                raise ValueError("Check RNNoise license " + filename)
            entries.setdefault(comment, []).append(filename)
    out = b"".join((", ".join(names) + "\n").encode() + text + b"\n\n" for text, names in entries.items())
    record(index, key, out, url, "src/ and include/ · original C/C++ copyright and license headers")
    index[key]["archive_sha256"] = expected

def capture_mobile_ml(index):
    """Keep notices for the external-only browser engines, not their binaries."""
    ort = "microsoft/onnxruntime/v1.31.1/"
    node = "mybigday/whisper.node/b474a15d218825d2e8d5acecf5140680db760cab/"
    rn = "mybigday/whisper.rn/4b48946fa56332632f522e5197628024905f9cce/"
    files = {
        "onnxruntime-MIT.txt": (ort + "LICENSE",
            "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"),
        "onnxruntime-ThirdPartyNotices.txt": (ort + "ThirdPartyNotices.txt",
            "143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3"),
        "U-2-Net-Apache-2.0.txt": ("xuebinqin/U-2-Net/ac7e1c817ecab7c7dff5ce6b1abba61cd213ff29/LICENSE",
            "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"),
        "rembg-MIT.txt": ("danielgatis/rembg/03326059fbcbf2348bd475413cc66a4619477ec6/LICENSE.txt",
            "90a3215072968fd304669c5389f04f1274a587abdd0507d99dead0f5511f8999"),
        "whisper-node-MIT.txt": (node + "LICENSE",
            "dcf058ad1c7a2eac57e41d3d45baae7b10eb3da71b9fa4c7f899b99e56fe3a7e"),
        "whisper-rn-MIT.txt": (rn + "LICENSE",
            "b22eff2c123a71b45b110a2933dd8a4360e119d38dbb8fd2dcf3a85627712883"),
        "whisper-cpp-MIT.txt": (rn + "vendor/whisper.cpp/LICENSE",
            "94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d"),
        "vad-cpp-MIT.txt": (rn + "vendor/vad.cpp/LICENSE",
            "e83f0a0e40103b0203f7c737fb5ab9ded4174a5d6d1815439a14eb6261fcf956"),
        "openai-whisper-MIT.txt": ("openai/whisper/86098128c0b4f24f0e2aa2994de830614b474227/LICENSE",
            "b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d"),
        "Emscripten-LICENSE.txt": ("emscripten-core/emscripten/4.0.13/LICENSE",
            "620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86"),
        "musl-COPYRIGHT.txt": ("emscripten-core/emscripten/4.0.13/system/lib/libc/musl/COPYRIGHT",
            "f9bc4423732350eb0b3f7ed7e91d530298476f8fec0c6c427a1c04ade22655af"),
    }
    def obtain(name):
        path, expected = files[name]
        url = "https://raw.githubusercontent.com/" + path
        key = "mobile-ml/" + name
        saved = DEST / key
        if "--refresh" not in sys.argv and saved.is_file() and digest(saved.read_bytes()) == expected:
            data = saved.read_bytes()
        else:
            from collect import public_source
            data = public_source(url)[0]
        if digest(data) != expected:
            raise ValueError("Changed license bytes " + key)
        return key, data, url
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for name, data, url in pool.map(obtain, files):
            record(index, name, data, url)

def capture_blob(index,key,url,expected_blob,expected_digest):
    local=DEST/key
    if "--refresh" not in sys.argv and local.exists() and digest(local.read_bytes())==expected_digest:
        data=local.read_bytes()
    else:
        data=base64.b64decode(json.loads(fetch(url)[0])["content"])
    blob=hashlib.sha1(("blob "+str(len(data))+"\0").encode()+data).hexdigest()
    if blob != expected_blob or digest(data) != expected_digest:
        raise ValueError(key+" license blob does not match the pinned version")
    record(index,key,data,url,"LICENSE (Git blob, base64 decoded)")

def capture_license_references(index):
    # Gitiles displays the ICU license blob for Chromium's pinned ICU revision
    # d578f2e8b7bd5938e21cfb6bf15c079e0aa5b738. Unicode hosts the same blob.
    capture_blob(index,"canvas-native/ICU-LICENSE.txt",
                 "https://api.github.com/repos/unicode-org/icu/git/blobs/"+ICU_LICENSE_BLOB,
                 ICU_LICENSE_BLOB,ICU_LICENSE_DIGEST)
    # Historical research only. The current UI uses Lucide.
    capture_blob(index,"fluent-color/LICENSE.txt",
                 "https://api.github.com/repos/microsoft/fluentui-system-icons/contents/LICENSE?ref=1.1.316",
                 FLUENT_LICENSE_BLOB,FLUENT_LICENSE_DIGEST)
    member="package/LICENSE"
    body,url=npm_archive_member("fontkit","3.1.1",member)
    if b"2014-present Devon Govett" not in body:
        raise ValueError("upstream attribution changed")
    record(index,"fontkit/foliojs-fontkit-LICENSE.txt",body,url,member)
    member="package/licenses/LGPL-3.0-only.json"
    source,url=npm_archive_member("spdx-license-list","6.12.0",member)
    text=json.loads(source)["licenseText"].encode()
    if b"GNU LESSER GENERAL PUBLIC LICENSE" not in text or b"Combined Works" not in text:
        raise ValueError("incomplete LGPL reference")
    record(index,"sharp-win32-x64/LGPL-3.0.txt",text,url,member+" (licenseText)")

def capture_npm(index):
    for package, relative in [
        ("@img/sharp-win32-x64", "sharp-win32-x64"),
        ("@napi-rs/canvas", "canvas"),
        ("@napi-rs/canvas-win32-x64-msvc", "canvas-native"),
        ("@fontsource-variable/nunito", "Nunito"),
        ("sharp","sharp"),
        ("pdfjs-dist", "pdfjs-dist")
    ]:
        folder = package_dir(package)
        paths = list(folder.rglob("LICENSE*"))
        if package=="@img/sharp-win32-x64":
            paths.extend([folder/"README.md",folder/"versions.json"])
        if package=="@napi-rs/canvas-win32-x64-msvc":
            paths.append(folder/"sbom.cdx.json")
        for p in paths:
            member=p.relative_to(folder).as_posix()
            record(index,relative + "/" + member,p.read_bytes(),source_package(package),"package/"+member)
    sdk = ROOT / ".cache" / "WebView2"
    if not sdk.exists():
        print("Build cache unavailable, retaining WebView2 notices from the previous snapshot.")
    else:
        if ("<version>"+WEBVIEW+"</version>") not in (sdk/"Microsoft.Web.WebView2.nuspec").read_text("utf-8-sig"):
            raise ValueError("WebView2 version changed, review the new license before copying")
        for name in ["LICENSE.txt","NOTICE.txt"]:
            record(index,"WebView2/"+name,(sdk/name).read_bytes(),WEBVIEW_URL,name)

def capture_fontkit(index):
    pkg = "@pdf-lib/fontkit"
    path = package_dir(pkg)
    readme = (path / "README.md").read_bytes()
    statement = readme[readme.rindex(b"## License"):].strip()
    record(index,"fontkit/fork-license-excerpt.txt",statement+b"\n",source_package(pkg),
           "package/README.md (License section)")
    binary = (path / "dist" / "fontkit.es.js").read_text("utf8")
    blocks=[]
    lines=binary.splitlines()
    for i,l in enumerate(lines):
        if "Copyright Joyent," in l:
            chunk=[]
            for line in lines[i:]:
                if not line.strip().startswith("//"):
                    break
                chunk.append(line)
            blocks.append("\n".join(chunk))
    for m in re.finditer(r"/\*[^*]*\*+(?:[^/*][^*]*\*+)*/",binary):
        text = m.group()
        if re.search(r"copyright(?:[\s(]+(?:\(c\)|\d{4}|[©]))|licensed under|@license",text,re.I) and len(text)<20000:
            blocks.append(text)
    blocks=list(dict.fromkeys(blocks))
    if not blocks or not all(any(k in v for v in blocks) for k in ["Joyent","Google Inc.","Niklas"]):
        raise ValueError("Review changed fontkit bundle")
    record(index,"fontkit/embedded-notices.txt",("\n\n".join(blocks)+"\n").encode(),source_package(pkg),
           "package/dist/fontkit.es.js (deduplicated license comments)")

def capture_remote(index):
    spdx="https://raw.githubusercontent.com/spdx/license-list-data/main/text/"
    remote={
        "Node/LICENSE-v"+NODE+".txt": ["https://raw.githubusercontent.com/nodejs/node/v"+NODE+"/LICENSE"],
        "sharp-win32-x64/THIRD-PARTY-NOTICES.md": [
            "https://raw.githubusercontent.com/lovell/sharp-libvips/"+VIPS_PACK+"/THIRD-PARTY-NOTICES.md"],
        "sharp-win32-x64/GPL-3.0.txt": ["https://www.gnu.org/licenses/gpl-3.0.txt",spdx+"GPL-3.0-only.txt"],
        "sharp-win32-x64/MPL-1.1.txt": ["https://www.mozilla.org/en-US/MPL/1.1.txt",spdx+"MPL-1.1.txt"],
        "canvas-native/MPL-2.0.txt": ["https://www.mozilla.org/en-US/MPL/2.0.txt",spdx+"MPL-2.0.txt"],
        "canvas-native/Skia-LICENSE.txt": ["https://raw.githubusercontent.com/google/skia/"+SKIA+"/LICENSE"],
        "canvas-native/Unicode-3.0.txt": ["https://www.unicode.org/license.txt",spdx+"Unicode-3.0.txt"],
        "fontkit/Apache-2.0.txt": ["https://www.apache.org/licenses/LICENSE-2.0.txt",spdx+"Apache-2.0.txt"],
    }
    def get(key, urls):
        local = DEST/key
        if "--refresh" not in sys.argv and key in index and local.exists() and digest(local.read_bytes())==index[key]["sha256"]:
            return
        error=""
        for url in urls:
            try:
                data, effective = fetch(url)
                if len(data)<450 or b"<html" in data[:1500].lower():
                    raise ValueError("expected license text")
                return (data,url)
            except Exception as exc:
                error=str(exc)
        print("ERROR",key,error,file=sys.stderr,flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        jobs={pool.submit(get,key,urls):key for key,urls in remote.items()}
        for future in concurrent.futures.as_completed(jobs):
            result=future.result()
            if result:
                data,url=result
                record(index,jobs[future],data,url)
                print(jobs[future],len(data),url,flush=True)
    missing = remote.keys()-index.keys()
    if missing:
        print("pending:",sorted(missing),file=sys.stderr)
    return missing

if __name__ == "__main__":
    DEST.mkdir(exist_ok=True,parents=True)
    catalog=DEST / "SOURCES.json"
    index=json.loads(catalog.read_text("utf8")) if catalog.exists() else {}
    capture_npm(index)
    capture_mediabunny(index)
    capture_ocr(index)
    capture_rnnoise(index)
    capture_mobile_ml(index)
    capture_fontkit(index)
    capture_license_references(index)
    missing = capture_remote(index)
    catalog.write_bytes((json.dumps(index,sort_keys=True,ensure_ascii=False,indent=2)+"\n").encode("utf8"))
    print("Recorded",len(index),"supplemental license files.")
    sys.exit(bool(missing))
