"""Build super-slime.apk from a local HTML entry. Only project-local tools are cached.
Run android\\build.cmd [--offline] or --verify <APK>.
No Gradle, Android SDK manager, emulator or connected device is used.
"""
import argparse
import base64
import concurrent.futures
import hashlib
import html
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from html.parser import HTMLParser

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CACHE = ROOT / ".cache" / "android"
TOOLS = CACHE / "tools"
SIGNING = CACHE / "signing"
RELEASE = ROOT / "release"
ENTRY = ROOT / "dist" / "mobile-shell" / "index.html"
META = ROOT / ".cache" / "build-mobile.json"
APK = "super-slime.apk"
LOCK = json.loads((HERE / "tools.lock.json").read_text("utf8"))
CORRETTO = json.loads((HERE / "corretto.lock.json").read_text("utf8"))
PORTABLE_JDK = CACHE / ("corretto-" + CORRETTO["version"])
BASE = "app.superslime.toolbox"
APPLICATION_ID = BASE + ".shell"  # Existing installs must keep their app data and IndexedDB.
MODEL_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin"
MODEL_HOST = "https://huggingface.co"
ORIGINS = ["https://cdn.jsdelivr.net", MODEL_HOST]
POLICY = HERE / "src" / "app" / "superslime" / "toolbox"
MAX_HTML = 24 * 1024 * 1024
JDK = None
AAPT = TOOLS / "aapt2.exe"
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def digest(file):
    h = hashlib.sha256()
    with file.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, str):
        data = data.encode("utf8")
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)
    return path


def invoke(args, env=None, timeout=150):
    result = subprocess.run([str(a) for a in args], cwd=ROOT, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, timeout=timeout, env=env, creationflags=FLAGS)
    text = result.stdout.decode("utf8", "replace").strip()
    if result.returncode:
        raise RuntimeError(Path(args[0]).name + " failed (" + str(result.returncode) + ")\n" + text[-4200:])
    return text


def jdk_bin(offline, portable):
    candidates = []
    for path in [os.getenv("SUPER_SLIME_JDK"), PORTABLE_JDK, CACHE / "jdk", os.getenv("JAVA_HOME")]:
        if path:
            candidates.append(Path(path))
    defaults = [Path.home() / ".jdks", Path(os.getenv("ProgramFiles", "C:/Program Files")) / "Java",
                Path(os.getenv("ProgramFiles", "C:/Program Files")) / "Eclipse Adoptium"]
    for folder in defaults:
        if folder.is_dir():
            candidates.extend(sorted(folder.iterdir(), reverse=True))
    found = shutil.which("javac.exe")
    if found:
        candidates.append(Path(found).resolve().parents[1])
    if portable:
        candidates = [PORTABLE_JDK]
    for candidate in candidates:
        folder = candidate / "bin"
        if not all((folder / (name + ".exe")).is_file() for name in ("java", "javac", "keytool")):
            continue
        try:
            version = invoke([folder / "javac.exe", "-version"], timeout=10)
            if re.search(r"javac (?:1[1-9]|2[0-9])\b", version):
                print("JDK  " + version, flush=True)
                return folder
        except (OSError, RuntimeError, subprocess.TimeoutExpired):
            continue
    return portable_jdk(offline)


def download(item, offline):
    path = TOOLS / item["file"]
    size = item["size"]
    if path.is_file() and path.stat().st_size == size and digest(path) == item["sha256"]:
        return
    require(not offline, "离线缓存不完整或摘要不匹配 " + item["file"])
    url = item["url"]
    require(url.startswith(("https://repo.maven.apache.org/maven2/", "https://dl.google.com/dl/android/maven2/",
                            "https://corretto.aws/downloads/resources/")),
            "非官方工具仓库 " + item["file"])
    curl = shutil.which("curl.exe")
    require(curl, "首次构建需 Windows curl.exe 下载已锁定的工具")
    print("下载 " + item["file"] + "  " + item["version"], flush=True)
    parts = CACHE / "downloads" / item["sha256"]
    parts.mkdir(parents=True, exist_ok=True)
    chunk = 4 * 1024 * 1024 if size > 16 * 1024 * 1024 else size

    def fetch(start):
        end = min(start + chunk, size) - 1
        part = parts / (str(start) + ".part")
        if part.is_file() and part.stat().st_size == end - start + 1:
            return part
        args = [curl, "-fsSL", "--proto", "=https", "--connect-timeout", "15",
                "--max-time", "125", "--retry", "2", "--retry-all-errors",
                "--max-filesize", str(end - start + 1), "-H", "Accept-Encoding: identity"]
        if chunk != size:
            args += ["--range", str(start) + "-" + str(end)]
        invoke(args + ["--output", part, url], timeout=405)
        require(part.stat().st_size == end - start + 1, "工具下载长度不匹配 " + item["file"])
        return part

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        files = list(pool.map(fetch, range(0, size, chunk)))
    staged = parts / "complete"
    with staged.open("wb") as out:
        for file in files:
            with file.open("rb") as src:
                shutil.copyfileobj(src, out)
    if digest(staged) != item["sha256"]:
        for file in files:
            file.unlink()
        staged.unlink()
        raise ValueError("工具 SHA-256 不匹配，已拒绝使用 " + item["file"])
    staged.replace(path)
    for file in files:
        file.unlink()


def portable_jdk(offline):
    require(not PORTABLE_JDK.exists(), "项目本地 JDK 无效，请检查 .cache/android 下的 Corretto 目录")
    download(CORRETTO, offline)
    archive = TOOLS / CORRETTO["file"]
    with tempfile.TemporaryDirectory(prefix="jdk-", dir=CACHE) as staging:
        tmp = Path(staging)
        require(tmp.resolve().is_relative_to(CACHE.resolve()), "JDK 解压路径无效")
        with zipfile.ZipFile(archive) as source:
            for member in source.infolist():
                dest = (tmp / member.filename).resolve()
                require(dest.is_relative_to(tmp.resolve()) and ":" not in member.filename, "JDK 包含无效文件名")
                if not member.is_dir():
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with source.open(member) as input_data, dest.open("xb") as output:
                        shutil.copyfileobj(input_data, output)
        boots = list(tmp.glob("*/bin/javac.exe"))
        require(len(boots) == 1, "JDK 归档目录不符合预期")
        source_dir = boots[0].parents[1].resolve()
        require(source_dir.parent == tmp.resolve() and PORTABLE_JDK.resolve().parent == CACHE.resolve(), "JDK 目录无效")
        source_dir.replace(PORTABLE_JDK)
    print("JDK  " + invoke([PORTABLE_JDK / "bin/javac.exe", "-version"]))
    return PORTABLE_JDK / "bin"


def prepare(offline, portable=False):
    global JDK
    TOOLS.mkdir(parents=True, exist_ok=True)
    JDK = jdk_bin(offline, portable)
    for item in LOCK:
        download(item, offline)
    with zipfile.ZipFile(TOOLS / "aapt2-windows.jar") as archive:
        write(AAPT, archive.read("aapt2.exe"))
        write(TOOLS / "aapt2-NOTICE", archive.read("NOTICE"))
    print(invoke([AAPT, "version"]))
    invoke([JDK / "javac.exe", "-J-Dfile.encoding=UTF-8", "-encoding", "UTF-8", "-proc:none",
            "-classpath", TOOLS / "apksig.jar", "-d", TOOLS, HERE / "tools/SignTool.java"])


def run_signer(action, *args, env=None):
    cp = os.pathsep.join([str(TOOLS), str(TOOLS / "apksig.jar")])
    result = invoke([JDK / "java.exe", "-Dfile.encoding=UTF-8", "-cp", cp, "SignTool", action, *args], env)
    match = re.search(r"APK_CERTIFICATE_SHA256=([a-f0-9]{64})", result)
    require(match and "APK_VERIFIED_V1_V2_V3" in result, "APK 签名验证未通过")
    return match.group(1)


def sign(unsigned, signed):
    SIGNING.mkdir(parents=True, exist_ok=True)
    key = SIGNING / "local-debug.p12"
    password = SIGNING / "local-debug.pass"
    if key.exists() and not password.exists():
        raise ValueError("本地密钥口令缺失，已停止以免覆盖原密钥")
    if not password.exists():
        with password.open("x", encoding="ascii") as out:
            out.write(secrets.token_urlsafe(32))
    env = dict(os.environ)
    env["SUPERSLIME_LOCAL_KEYPASS"] = password.read_text("ascii").strip()
    if not key.exists():
        invoke([JDK / "keytool.exe", "-genkeypair", "-noprompt", "-alias", "super-slime",
                "-keyalg", "RSA", "-keysize", "3072", "-validity", "7300", "-keystore", key,
                "-storetype", "PKCS12", "-storepass:env", "SUPERSLIME_LOCAL_KEYPASS",
                "-keypass:env", "SUPERSLIME_LOCAL_KEYPASS", "-dname", "CN=super-slime Local Debug"], env)
    return run_signer("sign", unsigned, signed, key, env=env)


def make_mark():
    # Adaptive icon, preserving the source path and the skewed white eyes.
    svg = ET.parse(ROOT / "assets/logo.svg").getroot()
    require(svg.attrib["viewBox"] == "0 0 128 128", "请复核图标尺寸")
    mark = svg.find("{*}path")
    group = svg.find("{*}g")
    skew = re.fullmatch(r"skewX\(([-.0-9]+)\)", group.attrib["transform"])
    factor = math.tan(math.radians(float(skew.group(1))))
    fill = svg.attrib["fill"]
    require(re.fullmatch("#[0-9a-fA-F]{6}", fill), "图标色值无效")
    data = ['<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="236" android:viewportHeight="236">',
            '  <group android:translateX="47" android:translateY="54">',
            '    <path android:fillColor="' + fill + '" android:pathData="' + html.escape(mark.attrib["d"]) + '"/>']
    for rect in group.findall("{*}rect"):
        x, y, w, h, r = [float(rect.attrib[k]) for k in ["x", "y", "width", "height", "rx"]]
        require(w == 2 * r, "请复核图标眼睛形状")
        k = 0.55228475 * r
        def p(a, b):
            return "%.4f,%.4f" % (a + b * factor, b)
        commands = [
            "M" + p(x, y+r),
            "C" + " ".join([p(x, y+r-k), p(x+r-k, y), p(x+r, y)]),
            "C" + " ".join([p(x+r+k, y), p(x+w, y+r-k), p(x+w, y+r)]),
            "L" + p(x+w, y+h-r),
            "C" + " ".join([p(x+w, y+h-r+k), p(x+r+k, y+h), p(x+r, y+h)]),
            "C" + " ".join([p(x+r-k, y+h), p(x, y+h-r+k), p(x, y+h-r)]), "Z"]
        data.append('    <path android:fillColor="#FFFFFF" android:pathData="' + " ".join(commands) + '"/>')
    require(len(data) == 5, "图标资源不完整")
    return "\n".join(data + ["  </group>", "</vector>"])


def sample():
    js = "window.superSlimeBack=()=>false;document.querySelector('button').onclick=()=>window.SuperSlimeAndroid.saveBase64('示例.txt','text/plain','aGk=');"
    sig = base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
    csp = "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + sig + "'; img-src data: blob:; worker-src blob:; font-src data:"
    csp += "; connect-src https://cdn.jsdelivr.net/npm/"
    return ('<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'
            + csp + '"></head><body><input type="file" multiple><button>保存测试</button><script>'
            + js + '</script></body></html>').encode("utf8")

class EntryCheck(HTMLParser):
    """Verify the shipped page is a self-contained document with a restrictive CSP."""
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.policy = {}
        self.script = None
        self.scripts = []

    def handle_starttag(self, name, attributes):
        attrs = dict(attributes)
        if name == "meta" and (attrs.get("http-equiv") or "").lower() == "content-security-policy":
            require(not self.policy, "入口包含多份 CSP，请合并后构建")
            for directive in attrs.get("content", "").split(";"):
                tokens = directive.strip().split()
                if tokens:
                    key = tokens[0].lower()
                    require(key not in self.policy, "CSP 指令重复 " + key)
                    self.policy[key] = tokens[1:]
        require(name not in ("iframe", "frame", "object", "embed", "base"), "入口包含不支持的外部容器")
        require(not (name == "meta" and (attrs.get("http-equiv") or "").lower() == "refresh"), "不允许页面自动跳转")
        if name == "script":
            require(self.policy and not attrs.get("src"), "脚本必须内联且在 CSP 之后")
            if (attrs.get("type") or "").lower() not in ("application/json", "text/plain", "application/ld+json"):
                self.script = []

    def handle_data(self, data):
        if self.script is not None:
            self.script.append(data)

    def handle_endtag(self, name):
        if name == "script" and self.script is not None:
            self.scripts.append("".join(self.script))
            self.script = None

    def verify(self, data, origins):
        require(0 < len(data) <= MAX_HTML, "HTML 文件为空或超过 24 MiB")
        self.feed(data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n"))
        self.close()
        require(self.policy.get("default-src") == ["'none'"], "必须设置 default-src 'none'")
        for key in ["frame-src", "object-src", "child-src", "script-src-attr"]:
            require(set(self.policy.get(key, [])) <= {"'none'"}, "不允许开放 " + key)
        require(not self.policy.get("script-src-elem"), "请使用统一的 script-src")
        allowed = self.policy.get("script-src", [])
        require(bool(self.scripts) and self.script is None, "未找到完整内联脚本")
        for token in allowed:
            require(re.fullmatch(r"'sha256-[A-Za-z0-9+/]{43}='", token) or token in ("blob:", "'wasm-unsafe-eval'"),
                    "脚本只允许固定摘要、已验证的本地 blob 和 WebAssembly")
        for script in self.scripts:
            digest64 = base64.b64encode(hashlib.sha256(script.encode("utf8")).digest()).decode()
            require("'sha256-" + digest64 + "'" in allowed, "内联脚本与 CSP 声明不匹配")
        actual = set(self.policy.get("connect-src", [])) - {"'none'"}
        permitted = set(origins) - {MODEL_HOST, "https://cdn.jsdelivr.net"}
        if "https://cdn.jsdelivr.net" in origins:
            permitted.add("https://cdn.jsdelivr.net/npm/")
        if MODEL_HOST in origins:
            permitted.add(MODEL_URL)
        require(actual <= permitted, "connect-src 与原生允许来源不一致")
        for key, allowed_values in {
            "img-src": {"'none'", "data:", "blob:"}, "worker-src": {"'none'", "blob:"},
            "font-src": {"'none'", "data:"}, "style-src": {"'none'", "'unsafe-inline'"},
            "media-src": {"'none'", "data:", "blob:"}
        }.items():
            require(set(self.policy.get(key, [])) <= allowed_values, "不允许的 CSP 来源 " + key)
        return len(self.scripts)


def entry_urls(data, origins):
    page = data.decode("utf8").replace("\\/", "/")
    urls = set()
    for origin in origins:
        if origin == MODEL_HOST:
            if re.search(re.escape(MODEL_URL) + r"""(?=["'\x60])""", page):
                urls.add(MODEL_URL)
            continue
        pattern = re.escape(origin) + r"/(?:npm/)?(?:@[\w.-]+/)?[\w.-]+@\d+\.\d+\.\d+(?:-[\w.-]+)?/[\w./-]+\.(?:m?js|wasm|woff2|onnx|traineddata\.gz)(?=[\"'\x60])"
        for match in re.finditer(pattern, page):
            url = match.group()
            require("/../" not in url and "/./" not in url and len(url) < 1024, "工具源路径不合法")
            if origin == "https://cdn.jsdelivr.net":
                require(url.startswith(origin + "/npm/"), "仅支持锁定 npm 发行物")
            urls.add(url)
    require(len(urls) <= 256, "工具源过多，请复核入口")
    return sorted(urls)


def compile_java(work, origins, urls):
    classes = work / "classes"
    tests = work / "tests"
    dex = work / "dex"
    for target in [classes, tests, dex]:
        target.mkdir()
    flags = [JDK / "javac.exe", "-J-Dfile.encoding=UTF-8", "-encoding", "UTF-8", "-proc:none",
             "-source", "8", "-target", "8", "-g:none", "-Xlint:-options"]
    invoke(flags + ["-d", tests, POLICY / "BridgePolicy.java", HERE / "tests/BridgePolicyTest.java"])
    policy_result = invoke([JDK / "java.exe", "-Xmx384m", "-cp", tests, BASE + ".BridgePolicyTest"])
    print(policy_result)
    config = ("package " + BASE + ";\nfinal class BuildProfile {\n"
              + "    static final String[] ORIGINS = {" + ",".join(json.dumps(s) for s in origins) + "};\n"
              + "    static final String[] URLS = {" + ",".join(json.dumps(s) for s in urls) + "};\n}\n")
    profile = write(work / "BuildProfile.java", config)
    invoke(flags + ["-classpath", TOOLS / "android-all.jar", "-d", classes,
                    profile, HERE / "shell/PackSource.java", HERE / "shell/DoiSource.java",
                    *sorted(POLICY.glob("*.java"))])
    test_files = [HERE / "tests/AndroidBoundaryTest.java", HERE / "tests/FolderScanTest.java",
                  HERE / "tests/ShareIntentTest.java", HERE / "tests/DoiTaskTest.java",
                  HERE / "tests/PasteRequestTest.java", HERE / "tests/PackSourceTest.java",
                  HERE / "tests/DoiSourceTest.java"]
    cp = os.pathsep.join([str(tests), str(classes), str(TOOLS / "android-all.jar")])
    invoke(flags + ["-classpath", cp, "-d", tests, *test_files])
    for test in test_files:
        output = invoke([JDK / "java.exe", "-Dfile.encoding=UTF-8", "-cp", cp, BASE + "." + test.stem,
                         CACHE / "bridge-events.json"])
        print(output)
    invoke([JDK / "java.exe", "-Dfile.encoding=UTF-8", "-Xmx768m", "-cp", TOOLS / "r8.jar",
            "com.android.tools.r8.D8", "--release", "--min-api", "26",
            "--lib", TOOLS / "android-all.jar", "--output", dex, *sorted(classes.rglob("*.class"))])
    return (dex / "classes.dex").read_bytes()


def package_resources(work, entry, version, code):
    res = work / "res"
    shutil.copytree(HERE / "res", res)
    write(res / "drawable/mark.xml", make_mark())
    write(work / "assets/index.html", entry)
    template = (HERE / "AndroidManifest.xml").read_text("utf8")
    template = template.replace('android:versionCode="1"', 'android:versionCode="' + str(code) + '"')
    template = template.replace('android:versionName="1.0.0"', 'android:versionName="' + version + '"')
    manifest = write(work / "AndroidManifest.xml", template)
    compiled = work / "compiled.zip"
    linked = work / "resources.apk"
    invoke([AAPT, "compile", "--dir", res, "-o", compiled])
    invoke([AAPT, "link", "-I", TOOLS / "android-all.jar", "--manifest", manifest, "-A", work / "assets",
            "--min-sdk-version", "26", "--target-sdk-version", "35", "-o", linked, compiled])
    return linked


def assemble(work, linked, dex):
    # resources.arsc must be stored and 4-byte aligned for apps targeting API 30+.
    unsigned = work / "unsigned.apk"
    with zipfile.ZipFile(linked) as source, zipfile.ZipFile(unsigned, "w") as target:
        members = [(name, source.read(name)) for name in sorted(source.namelist())]
        for name, data in members + [("classes.dex", dex)]:
            info = zipfile.ZipInfo(name)
            info.compress_type = zipfile.ZIP_DEFLATED
            if name == "resources.arsc":
                info.compress_type = zipfile.ZIP_STORED
                padding = -(target.fp.tell() + 30 + len(name.encode()) + 6) % 4
                info.extra = struct.pack("<HHH", 0xD935, padding + 2, 4) + b"\0" * padding
            target.writestr(info, data, compresslevel=9)
    return unsigned


def version_code(version):
    require(re.fullmatch(r"\d{1,3}\.\d{1,3}\.\d{1,3}(?:-[a-zA-Z0-9.-]+)?", version), "版本格式不正确")
    a, b, c = map(int, version.split("-")[0].split("."))
    # Reserve the lower range for local builds that preceded the public release.
    return 2_000_001 + a * 1_000_000 + b * 1_000 + c


def verify(apk, origins=ORIGINS, expected_entry=None, expected_cert=None):
    require(apk.is_file(), "找不到 APK 文件")
    fingerprint = run_signer("verify", apk)
    if expected_cert:
        require(fingerprint == expected_cert, "证书不一致")
    badging = invoke([AAPT, "dump", "badging", apk])
    package, code, version = re.search(r"package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", badging).groups()
    require(package == APPLICATION_ID, "包名错误")
    require(int(code) == version_code(version), "应用升级编号与版本不符")
    require(("minSdkVersion:'26'" in badging or "sdkVersion:'26'" in badging)
            and "targetSdkVersion:'35'" in badging, "SDK 目标不符")
    require("application-label:'super-slime'" in badging and "launchable-activity: name='" + BASE + ".MainActivity'" in badging,
            "入口或显示名称不符")
    description = invoke([AAPT, "dump", "permissions", apk])
    permissions = sorted(set(re.findall(r"uses-permission[^:\n]*: name='([^']+)'", description)))
    require(permissions == ["android.permission.INTERNET"], "Android 权限与预期不符 " + str(permissions))
    manifest = invoke([AAPT, "dump", "xmltree", apk, "--file", "AndroidManifest.xml"])
    require(manifest.count("E: uses-permission") == len(permissions), "未识别的权限声明")
    for attr in ("allowBackup", "usesCleartextTraffic", "debuggable"):
        require(re.search(r"android:" + attr + r"[^\n]*=(?:\(type 0x12\))?(?:0x0|false)(?:\s|$)", manifest),
                "清单中的 " + attr + " 应关闭")
    with zipfile.ZipFile(apk) as package_file:
        require(package_file.testzip() is None, "ZIP 结构或 CRC 错误")
        names = package_file.namelist()
        require(len(names) == len(set(names)), "APK 内部有同名文件")
        require(sorted(n for n in names if n.startswith("assets/")) == ["assets/index.html"], "附带多余资源")
        require(all(n in ("classes.dex", "AndroidManifest.xml", "resources.arsc", "assets/index.html")
                    or n.startswith(("META-INF/", "res/")) for n in names), "APK 包含未预期文件")
        require(not any(n.lower().endswith((".jks", ".key", ".p12", ".pass", ".keystore", ".pem")) for n in names),
                "APK 包含不应随包发送的文件")
        require(any("ic_launcher" in name for name in names), "缺少启动图标")
        resource = package_file.getinfo("resources.arsc")
        require(resource.compress_type == zipfile.ZIP_STORED, "资源表不应被压缩")
        with apk.open("rb") as src:
            src.seek(resource.header_offset + 26)
            offset = resource.header_offset + 30 + sum(struct.unpack("<HH", src.read(4)))
            require(offset % 4 == 0, "资源表未 4 字节对齐")
        dex = package_file.read("classes.dex")
        require(dex.startswith(b"dex\n") and b"Lapp/superslime/toolbox/MainActivity;" in dex, "缺少启动类")
        for symbol in [b"SuperSlimeAndroid", b"saveBase64", b"copyText", b"requestPaste",
                       b"superSlimeBack", b"requestDoi", b"cancelDoi", b"android.intent.action.CREATE_DOCUMENT",
                       b"android.intent.action.OPEN_DOCUMENT"]:
            require(symbol in dex, "缺少 Android 功能接口 " + symbol.decode())
        require(b"Ljavax/net/ssl/HttpsURLConnection;" in dex, "缺少组件下载实现")
        require(b"https://api.crossref.org/works/" in dex, "缺少 DOI 原生查询实现")
        entry = package_file.read("assets/index.html")
        if expected_entry is not None:
            require(entry == expected_entry, "入口 HTML 内容变化")
        script_count = EntryCheck().verify(entry, origins)
        urls = entry_urls(entry, origins)
        for url in urls:
            require(url.encode("utf8") in dex, "原生允许列表缺少工具源 " + url)
    return {"file": apk.name, "applicationId": package, "versionName": version, "versionCode": int(code),
            "minSdk": 26, "targetSdk": 35, "permissions": permissions, "signerCertificateSha256": fingerprint,
            "verifiedSignatures": ["v1", "v2", "v3"], "resourceTableAlignment": 4, "crcVerified": True,
            "entrySha256": sha(entry), "entryBytes": len(entry), "cspScripts": script_count,
            "allowedPackUrls": urls,
            "apkSha256": digest(apk), "apkBytes": apk.stat().st_size}


def checked_urls(entry, version, origins, meta):
    require(meta.get("version") == version and meta.get("entrySha256") == sha(entry),
            "移动端入口与当前构建不一致，请重新运行 npm run build:mobile")
    urls = entry_urls(entry, origins)
    require(urls and urls == sorted(item["url"] for item in meta["vendors"]), "组件地址与构建清单不一致")
    return urls


def check_destination(target):
    # A stable filename may already exist on the next build. Replace only a
    # matched pair of build artifacts and never write through a directory link.
    checksum = target.with_name(target.name + ".sha256")
    for path in (target, checksum):
        require(path.resolve() == path and not path.is_symlink() and (not path.exists() or path.is_file()),
                "输出路径异常 " + str(path))
    if target.exists() or checksum.exists():
        require(target.is_file() and checksum.is_file() and
                checksum.read_text("ascii").strip() == digest(target) + "  " + target.name,
                "同名文件与构建摘要不符，已保留原文件 " + str(target))
    return checksum


def build(options):
    origin_list = sorted(set(ORIGINS + options.allow_origin))
    version = json.loads((ROOT / "package.json").read_text("utf8"))["version"]
    code = version_code(version)
    if options.smoke:
        entry, urls = sample(), []
    else:
        require(ENTRY.is_file() and META.is_file(), "缺少移动端入口或清单，请先运行 npm run build:mobile")
        entry = ENTRY.read_bytes()
        urls = checked_urls(entry, version, origin_list, json.loads(META.read_text("utf8")))
    EntryCheck().verify(entry, origin_list)
    output_dir = CACHE / "smoke" if options.smoke else RELEASE
    output_dir.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(prefix="build-", dir=CACHE) as temp:
        work = Path(temp)
        require(work.resolve().is_relative_to(CACHE.resolve()), "构建目录异常")
        linked = package_resources(work, entry, version, code)
        dex = compile_java(work, origin_list, urls)
        unsigned = assemble(work, linked, dex)
        signed = work / APK
        cert = sign(unsigned, signed)
        report = verify(signed, origin_list, entry, cert)
        require(report["versionName"] == version, "APK 版本与项目不一致")
        target = output_dir / signed.name
        checksum = check_destination(target)
        if target.exists():
            require(run_signer("verify", target) == cert, "签名与现有 APK 不一致，已保留原文件")
        pending = write(work / checksum.name, report["apkSha256"] + "  " + target.name + "\n")
        report_dir = output_dir if options.smoke else CACHE
        metadata = write(work / "report.json", json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        signed.replace(target)
        pending.replace(checksum)
        metadata.replace(report_dir / "report.json")
        print("已验证", target.relative_to(ROOT), target.stat().st_size, "bytes", cert, flush=True)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--verify", type=Path, help="仅验证 APK，不需要签名私钥")
    choice.add_argument("--smoke", action="store_true", help="使用测试 HTML，输出仅在项目缓存")
    parser.add_argument("--offline", action="store_true", help="构建工具仅使用已验证的本机缓存")
    parser.add_argument("--portable-jdk", action="store_true", help="使用项目缓存中的 Corretto 21")
    parser.add_argument("--allow-origin", action="append", default=[], help="额外信任的 HTTPS 源，同时需前端 CSP 允许")
    options = parser.parse_args()
    for origin in options.allow_origin:
        require(re.fullmatch(r"https://(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}", origin) and
                origin != "https://appassets.androidplatform.net", "请输入不含路径的 HTTPS 源")
    prepare(options.offline, options.portable_jdk)
    if options.verify:
        print(json.dumps(verify(options.verify.resolve(), origins=ORIGINS + options.allow_origin),
                         ensure_ascii=False, indent=2))
    else:
        build(options)


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf8", errors="replace")
        sys.stderr.reconfigure(encoding="utf8", errors="replace")
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired, zipfile.BadZipFile) as failure:
        sys.exit(str(failure))
