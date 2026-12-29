"""Run with py -3 -B android/tests/test_build.py after building super-slime.apk."""
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build


class PageChecks(unittest.TestCase):
    def validate(self, page):
        return build.EntryCheck().verify(page, build.ORIGINS)

    def test_origin_limits(self):
        self.assertEqual(self.validate(build.sample()), 1)
        for other in [b"https:", b"https://cdn.jsdelivr.net", b"https://other.example/npm/",
                      build.MODEL_HOST.encode(), build.MODEL_URL.encode() + b"?unsafe=1"]:
            with self.subTest(origin=other), self.assertRaises(ValueError):
                self.validate(build.sample().replace(b"https://cdn.jsdelivr.net/npm/", other))
        with self.assertRaises(ValueError):
            build.EntryCheck().verify(build.sample(), [])

    def test_frontend_and_package_must_match(self):
        url = "https://cdn.jsdelivr.net/npm/example@1.2.3/dist/main.js"
        text = json.dumps([url]).encode()
        meta = {"version": "1.1.0", "entrySha256": build.sha(text), "vendors": [{"url": url}]}
        self.assertEqual(build.checked_urls(text, "1.1.0", build.ORIGINS, meta), [url])
        for bad in [{"version": "1.0.0"}, {"entrySha256": "stale"}, {"vendors": []},
                    {"vendors": [{"url": url + "x"}]}, {"vendors": [{"url": url}, {"url": url}]}]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                build.checked_urls(text, "1.1.0", build.ORIGINS, {**meta, **bad})

    def test_upgrade_identity(self):
        self.assertEqual(build.APPLICATION_ID, "app.superslime.toolbox.shell")
        self.assertGreater(build.version_code("0.0.0"), 1_001_001)
        self.assertEqual(build.version_code("1.0.0"), 3000001)
        self.assertEqual(build.version_code("1.1.0"), 3001001)
        self.assertLess(build.version_code("1.0.999"), build.version_code("1.1.0"))
        with self.assertRaises(ValueError):
            build.version_code("1.0.1000")

    def test_same_name_file_must_be_verified(self):
        with tempfile.TemporaryDirectory() as path:
            target = Path(path).resolve() / "中文 副本.apk"
            checksum = build.check_destination(target)
            target.write_bytes(b"personal")
            with self.assertRaises(ValueError):
                build.check_destination(target)
            checksum.write_text("wrong", "utf8")
            with self.assertRaises(ValueError):
                build.check_destination(target)
            self.assertEqual(target.read_bytes(), b"personal")
            target = target.parent / build.APK
            checksum = build.check_destination(target)
            target.write_bytes(b"example")
            checksum.write_text(build.digest(target) + "  " + target.name + "\n", "ascii")
            self.assertEqual(build.check_destination(target), checksum)
            target.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                build.check_destination(target)

    def test_policy_and_content_must_match(self):
        local = build.sample()
        self.validate(local.replace(b"script-src ", b"script-src 'wasm-unsafe-eval' "))
        cases = [
            local.replace(b"window.superSlimeBack", b"window.someOtherHook"),
            local.replace(b"default-src 'none'", b"default-src *"),
            local.replace(b"script-src ", b"script-src 'unsafe-inline' "),
            local.replace(b"script-src ", b"script-src 'unsafe-eval' "),
            local.replace(b"script-src ", b"script-src data: "),
            local.replace(b"worker-src blob:", b"worker-src https:"),
            local.replace(b"worker-src blob:", b"worker-src blob:; frame-src https:"),
            local.replace(b"worker-src blob:", b"worker-src blob:; script-src-elem https:"),
            local.replace(b"<script>", b"<script src='/elsewhere'>"),
            local.replace(b"<script>", b"<iframe></iframe><script>"),
            local.replace(b"<script>", b"<object></object><script>"),
            local.replace(b"<script>", b"<base href='/other/'><script>"),
            local.replace(b"<script>", b"<meta http-equiv='refresh' content='5'><script>"),
            local.replace(b"default-src", b"default-src 'none'; default-src"),
            local.replace(b"</script>", b""),
            b"", b"X" * (build.MAX_HTML + 1)
        ]
        for case_id, page in enumerate(cases):
            with self.subTest(case=case_id), self.assertRaises(ValueError):
                self.validate(page)

    def test_url_extraction(self):
        urls = [
            "https://cdn.jsdelivr.net/npm/example@1.2.3/dist/main.js",
            "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs",
            "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm",
            "https://cdn.jsdelivr.net/npm/@tesseract.js-data/chi_sim@1.0.0/4.0.0_best_int/chi_sim.traineddata.gz",
            "https://cdn.jsdelivr.net/npm/katex@0.19.3/dist/fonts/KaTeX_Main-Regular.woff2",
            build.MODEL_URL,
            "https://cdn.jsdelivr.net/npm/@rmbg/model-u2netp@0.0.1/u2netp.onnx",
            "https://cdn.jsdelivr.net/npm/@scope/lib@1.2.3-beta/lib/main.js"
        ]
        skipped = [
            build.MODEL_URL + "?alternate=1",
            build.MODEL_URL.replace("q5_1", "q8_0"),
            "https://cdn.jsdelivr.net/npm/other@latest/dist/main.js",
            "https://cdn.jsdelivr.net/npm/other@1.2.3/dist/main.js?x=1",
            "https://other.example/npm/other@1.2.3/dist/main.js"
        ]
        data = str(urls * 2 + skipped).encode()
        self.assertEqual(build.entry_urls(data, build.ORIGINS), sorted(urls))
        with self.assertRaises(ValueError):
            build.entry_urls(b'"https://cdn.jsdelivr.net/npm/p@2.3.4/../other.js"', build.ORIGINS)


class PackageChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        build.prepare(True)

    def test_apk(self):
        apk = build.RELEASE / "super-slime.apk"
        entry = build.ENTRY.read_bytes()
        report = build.verify(apk, expected_entry=entry)
        self.assertEqual(json.loads((build.CACHE / "report.json").read_text("utf8")), report)
        checksum = hashlib.sha256(apk.read_bytes()).hexdigest()
        self.assertEqual((build.RELEASE / "super-slime.apk.sha256").read_text("ascii"),
                         checksum + "  " + apk.name + "\n")
        self.assertEqual(report["applicationId"], "app.superslime.toolbox.shell")
        self.assertEqual(report["permissions"], ["android.permission.INTERNET"])
        version = json.loads((build.ROOT / "package.json").read_text("utf8"))["version"]
        self.assertEqual(report["versionName"], version)
        self.assertGreater(report["versionCode"], 1000001)
        self.assertEqual(report["allowedPackUrls"], build.checked_urls(
            entry, version, build.ORIGINS, json.loads(build.META.read_text("utf8"))))

    def test_incomplete_copy_rejected(self):
        apk = build.RELEASE / "super-slime.apk"
        with tempfile.TemporaryDirectory(dir=build.CACHE, prefix="verify-") as path:
            copy = Path(path) / "未下完整 副本.apk"
            copy.write_bytes(apk.read_bytes()[:-128])
            with self.assertRaisesRegex(RuntimeError, "java.exe failed"):
                build.run_signer("verify", copy)


if __name__ == "__main__":
    unittest.main(verbosity=2)
