import json, os, re, subprocess, sys, unittest
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.join(REPO, "landing")
def read(*p): return open(os.path.join(ROOT, *p), encoding="utf-8").read()
HOME, POL, REM = read("index.html"), read("policies", "index.html"), read("removal", "index.html")
CSS = read("assets", "site.css")
MIRRORS = [dict(m, host=m["mirror_host"], upstream=f"https://{m['upstream_host']}/") for m in json.load(open(os.path.join(REPO, "config", "mirrors.json"), encoding="utf-8"))["mirrors"]]
PAGES = {"home": HOME, "policies": POL, "removal": REM}


def run(script, *args):
    return subprocess.run([sys.executable, "-I", os.path.join(REPO, "scripts", script), *args], capture_output=True, text=True)


class Site(unittest.TestCase):
    def test_check_script_passes(self):
        r = run("check_landing.py")
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_directory_matches_mirrors_json(self):
        r = run("render_landing.py", "--check")
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_first_mirror_and_badge(self):
        m = MIRRORS[0]
        self.assertEqual((m["host"], m["upstream"]), ("w4nn4d13.0d4y.dev", "https://w4nn4d13.in/"))
        self.assertIn('<a class="host" href="https://w4nn4d13.0d4y.dev/">', HOME)
        self.assertIn('<a href="https://w4nn4d13.in/">', HOME)
        self.assertEqual(HOME.count(">Read-only</span>"), len([x for x in MIRRORS if x["status"] == "active"]))

    def test_app_site_is_not_listed_or_linked_anywhere(self):
        for name, html in PAGES.items():
            self.assertNotIn("app.0d4y.dev", html, name)
        self.assertNotIn("app.0d4y.dev", json.dumps(MIRRORS))

    def test_home_is_clean_and_policies_live_on_their_own_pages(self):
        for word in ("mailto:", "takedown", "telemetry", "<ol"):
            self.assertNotIn(word, HOME.lower())
        self.assertIn('href="/policies/"', HOME)
        self.assertIn('href="/removal/"', HOME)
        self.assertIn('id="mirror-policy"', POL)
        self.assertIn('id="privacy"', POL)
        self.assertIn('id="disclosure"', POL)
        self.assertIn("mailto:support@0d4y.dev", REM)
        for need in ("mirrored URL", "original URL", "Reason or authority", "Permanent changes happen at the source"):
            self.assertIn(need, REM)

    def test_every_page_has_own_canonical_and_the_same_nav(self):
        canon = {"home": "https://0d4y.dev/", "policies": "https://0d4y.dev/policies/", "removal": "https://0d4y.dev/removal/"}
        navs = []
        for name, html in PAGES.items():
            self.assertIn('<link rel="canonical" href="%s">' % canon[name], html)
            nav = re.search(r"<nav aria-label=\"Site\">(.*?)</nav>", html, re.S).group(1)
            navs.append(re.sub(r' aria-current="page"|href="#mirrors"|href="/#mirrors"', "", nav))
        self.assertEqual(len(set(navs)), 1)

    def test_sitemap_lists_all_three_pages(self):
        sm = read("sitemap.xml")
        for loc in ("https://0d4y.dev/", "https://0d4y.dev/policies/", "https://0d4y.dev/removal/"):
            self.assertIn("<loc>%s</loc>" % loc, sm)

    def test_feeds_list_the_live_mirror_and_parse(self):
        import xml.etree.ElementTree as ET
        items = ET.parse(os.path.join(ROOT, "feed.xml")).getroot().findall("./channel/item")
        live = sorted("https://%s/" % m["host"] for m in MIRRORS if m["status"] == "active")
        self.assertEqual(sorted(i.findtext("link") for i in items), live)
        jf = json.loads(read("feed.json"))
        self.assertEqual(jf["version"], "https://jsonfeed.org/version/1.1")
        self.assertIn(("https://w4nn4d13.0d4y.dev/", "https://w4nn4d13.in/"), [(i["url"], i["external_url"]) for i in jf["items"]])
        self.assertEqual(len(jf["items"]), len([m for m in MIRRORS if m["status"] == "active"]))
        for html in PAGES.values():
            self.assertIn('href="/feed.xml"', html)
            self.assertIn('href="/feed.json"', html)

    def test_seo_head_on_every_page(self):
        for name, html in PAGES.items():
            for need in ('name="description"', 'rel="canonical"', 'property="og:image"', 'name="twitter:card" content="summary_large_image"',
                         'application/ld+json', 'name="theme-color"', 'og:site_name'):
                self.assertIn(need, html, (name, need))
        self.assertIn('"@type": "CollectionPage"', HOME)
        self.assertIn("BreadcrumbList", POL)
        self.assertIn('content="noindex, follow"', read("404.html"))
        self.assertIn("Sitemap: https://0d4y.dev/sitemap.xml", read("robots.txt"))
        self.assertIn("Contact: mailto:support@0d4y.dev", read(".well-known", "security.txt"))
        self.assertTrue(os.path.getsize(os.path.join(ROOT, "assets", "og.png")) > 5000)

    def test_plates_are_clickable_images_with_alt_and_size(self):
        for name, html in PAGES.items():
            figs = re.findall(r'<figure class="plate[^>]*><a href="([^"]+)"><img src="([^"]+)" width="(\d+)" height="(\d+)" alt="([^"]+)"', html)
            self.assertTrue(figs, name)
            for href, src, w, h, alt in figs:
                self.assertTrue(os.path.isfile(os.path.join(ROOT, src.lstrip("/"))), src)
                self.assertGreater(len(alt), 15)
        self.assertEqual(len(re.findall(r"<figure class=\"plate", HOME)), 3)

    def test_glass_has_solid_fallback(self):
        self.assertIn("@supports not", CSS)
        self.assertIn("backdrop-filter:blur(16px) saturate(135%)", CSS)

    def test_motion_stops_under_reduced_motion_and_there_is_no_script(self):
        self.assertIn("@media (prefers-reduced-motion:reduce)", CSS)
        for html in PAGES.values():
            self.assertNotIn("<script src", html)
            self.assertNotIn('class="pause"', html)
        globe = read("assets", "img", "globe.svg")
        self.assertEqual(globe.count('class="m"'), 12)
        self.assertIn("@keyframes m0", globe)
        self.assertIn("prefers-reduced-motion:reduce", globe)

    def test_nothing_is_loaded_from_other_sites(self):
        for name, html in PAGES.items():
            for ref in re.findall(r'(?:src|href)="(https?://[^"]+)"', html):
                self.assertRegex(ref, r"^https://(([a-z0-9-]+\.)?w4nn4d13\.in|[a-z0-9-]*w4nn4d13\.0d4y\.dev|0d4y\.dev)/", (name, ref))
            self.assertEqual(re.findall(r'<link[^>]+rel="stylesheet"[^>]+href="(?!/assets/)', html), [])
        self.assertEqual(re.findall(r"@import|url\(['\"]?https?:", CSS), [])
        self.assertNotIn("fonts.googleapis", CSS)

    def test_icons_are_decorative_and_use_one_stroke_weight(self):
        for name, html in PAGES.items():
            self.assertEqual(len(re.findall(r"<symbol", html)), 5, name)
            for tag in re.findall(r'<svg class="i[^>]*>', html):
                self.assertIn('aria-hidden="true"', tag)
        self.assertIn("stroke-width:1.75", CSS)

    def test_favicon_and_single_h1_and_no_em_dash(self):
        for name, html in PAGES.items():
            self.assertIn('rel="icon" type="image/svg+xml" href="/assets/favicon.svg"', html)
            self.assertEqual(len(re.findall(r"<h1[ >]", html)), 1, name)
            self.assertNotIn("\u2014", html)
        self.assertIn("<title>0d4y.dev</title>", read("assets", "favicon.svg"))


if __name__ == "__main__":
    unittest.main()
