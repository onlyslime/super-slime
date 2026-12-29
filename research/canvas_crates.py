"""Recover notices for the Windows canvas crate inventory from the shipped SBOM.
Fetch only immutable package versions. Check every archive against the SBOM
before reading its license members in memory. Never extract or run source code.
Previously matched entries are reused on subsequent runs.
For slow transfers, --ranges uses bounded 256 KiB HTTP ranges (curl >= 7.84).
"""
import concurrent.futures
import io
import json
import re
import subprocess
import sys
import tarfile
from capture_notices import DEST, digest, package_dir

base = package_dir("@napi-rs/canvas-win32-x64-msvc")
sbom = json.loads((base / "sbom.cdx.json").read_text("utf8"))
output = DEST / "canvas-native" / "rust"
output.mkdir(parents=True,exist_ok=True)
manifest = output / "SOURCES.json"
notices = output / "NOTICES.txt"
records = {}
texts = {}
if manifest.exists() and notices.exists():
    src=json.loads(manifest.read_text("utf8"))
    old=notices.read_bytes()
    for key, value in src["notices"].items():
        body=old[value["offset"]:value["offset"]+value["bytes"]]
        if digest(body)!=key:
            raise ValueError("cached notices damaged")
        texts[key]=body
    records=src["crates"]

def fetch_ranges(url):
    """Retrieve small chunks in memory, then verify against the original SBOM."""
    step = 256 * 1024
    cap = 25 * 1024 * 1024

    def read(start):
        end = min(start + step, cap) - 1
        for attempt in range(4):
            response = subprocess.run([
                "curl", "-fsSL", "--proto", "=https", "--max-filesize", str(cap),
                "--connect-timeout", "14", "--max-time", "70", "-H", "Accept-Encoding: identity",
                "--range", f"{start}-{end}", "-w", "\n%{http_code}\n%header{content-range}", url
            ], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if response.returncode:
                continue
            body, code, header = response.stdout.rsplit(b"\n", 2)
            if code == b"200" and not start and len(body) <= cap:
                return body, len(body)
            match = re.fullmatch(rb"bytes (\d+)-(\d+)/(\d+)", header.strip())
            if code != b"206" or not match:
                continue
            pos, last, total = (int(n) for n in match.groups())
            if pos == start and start < total <= cap and len(body) == min(end + 1, total) - start:
                return body, total
        raise ValueError(f"range {start}-{end} unavailable")

    initial, size = read(0)
    chunks = [initial]
    if size > len(initial):
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            for block, total in pool.map(read, range(step, size, step)):
                if total != size:
                    raise ValueError("inconsistent HTTP range response")
                chunks.append(block)
    return b"".join(chunks)

def process(component):
    name=component["name"]
    version=component["version"]
    if not re.fullmatch(r"[a-zA-Z0-9_-]+",name) or not re.fullmatch(r"[a-zA-Z0-9_.+-]+",version):
        raise ValueError("invalid package coordinate")
    key=name+"-"+version
    url="https://static.crates.io/crates/"+name+"/"+key+".crate"
    sha=next(v["content"] for v in component["hashes"] if v["alg"]=="SHA-256")
    if key in records and records[key]["archive_sha256"]==sha:
        return None
    # The digest is over the original .crate bytes, never an HTTP-decompressed body.
    data=fetch_ranges(url) if "--ranges" in sys.argv else subprocess.run([
                         "curl","-fsSL","--proto","=https","--max-filesize","26214400",
                         "--connect-timeout","20","--max-time","150",
                         "-H","Accept-Encoding: identity",url],
                        check=True,stdout=subprocess.PIPE).stdout
    if digest(data)!=sha:
        raise ValueError("archive digest mismatch")
    entries, sources = {}, {}
    with tarfile.open(fileobj=io.BytesIO(data),mode="r|gz") as tar:
        for f in tar:
            if not f.isfile() or f.size>2*1024*1024 or not f.name.startswith(key+"/"):
                continue
            rel=f.name[len(key)+1:]
            if not re.match(r"^(LICENSES?|COPYING|NOTICE|COPYRIGHT|UNLICENSE|PATENTS)(?:[_ .-].*)?$",
                            rel.split("/")[-1],re.I) or re.search(r"\.(?:rs|c|py|sh|pl|js|toml|json|h|in|png|pdf)$",rel,re.I):
                continue
            body=tar.extractfile(f).read()
            if len(body)<20 or b"\0" in body:
                continue
            h=digest(body)
            entries[rel]=h
            sources[h]=body
    record={"url":url,"archive_sha256":sha,"license":component.get("licenses",[]),"notices":entries}
    return key,record,sources

if __name__=="__main__":
    files=[c for c in sbom["components"] if c["type"]=="file"]
    for entry in files:
        expected=next(h["content"] for h in entry["hashes"] if h["alg"]=="SHA-256")
        if digest((base/entry["name"]).read_bytes())!=expected:
            raise ValueError("native module does not match installed SBOM")
    crates=[c for c in sbom["components"] if c.get("purl","").startswith("pkg:cargo/") and c.get("hashes")]
    keys={c["name"]+"-"+c["version"] for c in crates}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        jobs={pool.submit(process,c):c for c in crates}
        for f in concurrent.futures.as_completed(jobs):
            try:
                row=f.result()
                if row:
                    key,record,sources=row
                    texts.update(sources)
                    records[key]=record
                    if len(records)%10==0:
                        print("verified",len(records),"/",len(crates),flush=True)
            except Exception as exc:
                print("pending",jobs[f]["name"],str(exc),flush=True)
    records={k:v for k,v in records.items() if k in keys}
    origins={}
    for k,record in sorted(records.items()):
        for m,h in record["notices"].items():
            origins.setdefault(h,[]).append(k+"/"+m)
    catalog={}
    with notices.open("wb") as writer:
        for h,paths in sorted(origins.items(),key=lambda item:item[1]):
            writer.write(("\n"+"="*72+"\n"+"\n".join(paths)+"\n"+"="*72+"\n\n").encode())
            body=texts[h]
            catalog[h]={"offset":writer.tell(),"bytes":len(body)}
            writer.write(body+b"\n")
    manifest.write_text(json.dumps({"crates":records,"notices":catalog},sort_keys=True,indent=2)+"\n","utf8")
    print("verified",len(records),"archives;",len(catalog),"distinct notices")
    print("unavailable",sorted(keys-records.keys()))
    print("no conventional license files",sorted(k for k,v in records.items() if not v["notices"]))
    raise SystemExit(int(len(records)!=len(keys)))
