"""Identify the Xiph model in Jitsi's synchronous distribution without running it.

Read public upstream data in memory only. Never unpack PyTorch checkpoints,
execute generated scripts or store redistributable copies of the model.
"""
import base64
import hashlib
import io
import re
import struct
import tarfile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def wasm_bytes(js):
    encoded, = re.findall(rb'"data:application/octet-stream;base64,(AGFzbQ[A-Za-z0-9+/=]+)"', js)
    wasm = base64.b64decode(encoded, validate=True)
    if not wasm.startswith(b"\0asm\x01\0\0\0") or b"rnnoise_process_frame" not in wasm:
        raise ValueError("Expected a single RNNoise WASM payload")
    return wasm


def match_weights(wasm, code):
    """Match full little-endian arrays, not names or a few selected coefficients."""
    arrays = re.findall(rb"static const (\w+) (\w+)\[(\d+)\]\s*=\s*\{([^}]+)\}", code)
    found = {}
    omitted = []
    for kind, label, count, raw in arrays:
        fmt = {b"float": "f", b"int": "i", b"opus_int8": "b"}[kind]
        number = float if fmt == "f" else int
        numbers = [number(n.strip().rstrip(b"f")) for n in raw.split(b",") if n.strip()]
        packed = struct.pack("<" + count.decode() + fmt, *numbers)
        offset = wasm.find(packed)
        name = label.decode("ascii")
        if offset < 0:
            omitted.append(name)
        else:
            found[name] = {"offset": offset, "bytes": len(packed), "sha256": digest(packed)}
    if len(found) != 43 or len(omitted) != 7 or not all(
            name.endswith("_weights_float") and name[:-5] + "int8" in found for name in omitted):
        raise ValueError("Review changed RNNoise model data or quantization")
    return found, omitted


def inspect_rnnoise(pkg, fetch, now):
    head = pkg["git_head"]
    if not re.fullmatch("[0-9a-f]{40}", head):
        raise ValueError("Unexpected Jitsi commit")
    source = "https://github.com/jitsi/rnnoise-wasm/tree/" + head
    tree = fetch(source)[0].decode()
    rev, = set(re.findall(r'"submoduleUrl":"/xiph/rnnoise/tree/([0-9a-f]{40})"', tree))
    jitsi = "https://raw.githubusercontent.com/jitsi/rnnoise-wasm/" + head + "/"
    xiph = "https://raw.githubusercontent.com/xiph/rnnoise/" + rev + "/"
    asset = pkg["external_files"]["rnnoise"]
    if asset["path"] != "dist/rnnoise-sync.js":
        raise ValueError("Expected sync build")
    js = fetch(jitsi + asset["path"])[0]
    if digest(js) != asset["sha256"] or len(js) != asset["bytes"]:
        raise ValueError("npm and GitHub disagree")
    wasm = wasm_bytes(js)
    docker = fetch(jitsi + "Dockerfile")[0]
    sdk = re.search(rb"FROM emscripten/emsdk:([\d.]+)", docker)[1].decode()
    model = fetch(xiph + "model_version")[0].decode().strip()
    if not re.fullmatch("[0-9a-f]{7,64}", model):
        raise ValueError("Unexpected model identifier")
    url = "https://media.xiph.org/rnnoise/models/rnnoise_data-" + model + ".tar.gz"
    data = fetch(url)[0]
    if digest(data) != "4ac81c5c0884ec4bd5907026aaae16209b7b76cd9d7f71af582094a2f98f4b43":
        raise ValueError("Check the new model archive before parsing")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        members = [entry.name for entry in tar if entry.isfile()]
        code = tar.extractfile("src/rnnoise_data.c").read()
    found, omitted = match_weights(wasm, code)
    return {"source": source, "git_head": head, "rnnoise_commit": rev, "emscripten": sdk,
            "sync_url": jitsi + asset["path"], "sync_sha256": digest(js),
            "wasm_bytes": len(wasm), "wasm_sha256": digest(wasm),
            "model": {"id": model, "url": url, "bytes": len(data), "sha256": digest(data),
                      "members": members, "rnnoise_data_c_sha256": digest(code),
                      "matched_arrays": found, "unused_float_alternatives": omitted},
            "collected_at": now()}
