import json, os, subprocess, sys, tempfile, unittest
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import mirror_sync as ms  # noqa: E402


class Mapping(unittest.TestCase):
    def test_home_is_kept_under_home(self):
        self.assertEqual(ms.file_for("/"), "home/index.html")

    def test_directory_and_file_paths(self):
        self.assertEqual(ms.file_for("/posts/x/"), "posts/x/index.html")
        self.assertEqual(ms.file_for("/_assets/a.css"), "_assets/a.css")

    def test_external_url_is_not_local(self):
        self.assertIsNone(ms.local_path("https://example.org/x"))
        self.assertEqual(ms.local_path("https://w4nn4d13.in/about/"), "/about/")

    def test_refs_decode_percent_and_skip_cdn_cgi(self):
        html = b'<img src="/images/a%20b.png"><a href="/cdn-cgi/l/email-protection">x</a><link href="/_assets/s.css">'
        got = ms.refs("/p/", "text/html", html)
        self.assertIn("/images/a b.png", got)
        self.assertIn("/_assets/s.css", got)
        self.assertFalse([g for g in got if g.startswith("/cdn-cgi/")])

    def test_css_urls_resolve_relative(self):
        got = ms.refs("/_assets/s.css", "text/css", b'a{background:url("../images/x.png")} b{background:url(data:abc)}')
        self.assertEqual(got, {"/images/x.png"})


class Badge(unittest.TestCase):
    def test_badge_injected_once_with_css_and_js(self):
        out = ms.inject_badge("<html><head><title>t</title></head><body class='a'><p>x</p></body></html>")
        self.assertEqual(out.count('class="mirror-badge"'), 1)
        self.assertIn("MIRROR OF w4nn4d13.in", out)
        self.assertIn("/assets/mirror-badge.css", out)
        self.assertIn("/assets/mirror-badge.js", out)
        self.assertEqual(ms.inject_badge(out), out)

    def test_stamp_fills_slots(self):
        t = "<b><!--SYNC:TS-->pending<!--/SYNC--></b>"
        self.assertEqual(ms.stamp(t, {"TS": "now"}), "<b><!--SYNC:TS-->now<!--/SYNC--></b>")

    def test_landing_page_is_a_mirror_notice(self):
        html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
        self.assertIn('<link rel="canonical" href="https://w4nn4d13.in/">', html)
        self.assertIn("MIRROR OF w4nn4d13.in", html)
        self.assertIn("<!--SYNC:HOSTURL-->", html)
        self.assertNotIn("\u2014", html)

    def test_landing_page_has_solid_fallback_for_no_backdrop_filter(self):
        html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
        self.assertIn("@supports not", html)
        self.assertIn("backdrop-filter:blur(18px) saturate(140%)", html)


class Guard(unittest.TestCase):
    def run_guard(self, files):
        with tempfile.TemporaryDirectory() as d:
            for name, body in files.items():
                open(os.path.join(d, name), "w").write(body)
            return subprocess.run([sys.executable, "-I", os.path.join(ROOT, "scripts", "guard.py"), d], capture_output=True, text=True)

    def test_passes_clean_artifact(self):
        r = self.run_guard({"CNAME": "w4nn4d13.0d4y.dev\n", "index.html": "ok"})
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_fails_when_artifact_mentions_app_host(self):
        r = self.run_guard({"CNAME": "w4nn4d13.0d4y.dev\n", "index.html": "see https://app.0d4y.dev/"})
        self.assertEqual(r.returncode, 1)
        self.assertIn("references app.0d4y.dev", r.stdout)

    def test_fails_on_wrong_cname(self):
        r = self.run_guard({"CNAME": "app.0d4y.dev\n", "index.html": "ok"})
        self.assertEqual(r.returncode, 1)

    def test_fails_on_apex_cname(self):
        self.assertEqual(self.run_guard({"CNAME": "0d4y.dev\n", "index.html": "ok"}).returncode, 1)

    def test_fails_on_missing_cname(self):
        self.assertEqual(self.run_guard({"index.html": "ok"}).returncode, 1)


class Manifest(unittest.TestCase):
    def test_example_has_every_required_key(self):
        schema = json.load(open(os.path.join(ROOT, "mirror-manifest.schema.json")))
        example = json.load(open(os.path.join(ROOT, "mirror-manifest.example.json")))
        for k in schema["required"]:
            self.assertIn(k, example)


if __name__ == "__main__":
    unittest.main()


class CloudflareCleanup(unittest.TestCase):
    def test_decodes_email_and_drops_beacon(self):
        # 'a@b.c' XOR key 0x42: 42 + hex(chr ^ 0x42)
        enc = "42" + "".join("%02x" % (ord(c) ^ 0x42) for c in "a@b.c")
        html = ('<p><a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="%s">[email&#160;protected]</a></p>'
                '<script type="module" src="https://static.cloudflareinsights.com/beacon.min.js/x" data-cf-beacon=\'{}\'></script>' % enc)
        out = ms.clean_cloudflare(html)
        self.assertIn("a@b.c", out)
        self.assertNotIn("cloudflareinsights", out)
        self.assertNotIn("email-protection", out)
