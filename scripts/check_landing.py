#!/usr/bin/env python3
"""Pre-deploy checks for the 0d4y.dev landing site (home, /policies/, /removal/). Exits 1 on any failure.

  1. CNAME is exactly 0d4y.dev.
  2. app.0d4y.dev appears nowhere in this repository (the check, the directory renderer and the tests excepted), so nothing
     here can deploy to it, route to it or share its routes. Those three files name it only to refuse it.
  3. No workflow contains Cloudflare/DNS/worker commands (the site deploys to GitHub Pages only).
  4. Every page has one h1, a unique title and description of a sensible length, valid JSON-LD, every <img> has alt/width/height,
     every internal link and asset resolves to a file, feeds and the sitemap parse and list only real pages; the 404 page is noindex;
     every page has one h1, its own canonical, no em dash and no overflow:hidden; local #anchors resolve; every mailto
     goes to support@0d4y.dev; the home page carries no policy text; mirror links are *.0d4y.dev hosts.
"""
import json, os, re, sys
import xml.etree.ElementTree as ET
ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "landing")
APP = re.compile(r"app\.0d4y\.dev", re.I)
ALLOW_APP = set()
DANGEROUS = re.compile(r"\b(wrangler|api\.cloudflare\.com|dns_records|CLOUDFLARE_API_TOKEN|workers/scripts)\b", re.I)
PAGES = {"index.html": "https://0d4y.dev/", os.path.join("policies", "index.html"): "https://0d4y.dev/policies/",
         os.path.join("removal", "index.html"): "https://0d4y.dev/removal/"}
errors = []
cn = os.path.join(ROOT, "CNAME")
cname = open(cn).read().strip() if os.path.exists(cn) else ""
if cname != "0d4y.dev":
    errors.append(f"CNAME must be exactly 0d4y.dev, found {cname!r}")
for d, dirs, names in os.walk(ROOT):
    dirs[:] = [x for x in dirs if x not in {".git", "_site", "__pycache__"}]
    for n in names:
        rel = os.path.relpath(os.path.join(d, n), ROOT)
        text = open(os.path.join(d, n), "rb").read().decode("utf-8", "ignore")
        if APP.search(text) and rel not in ALLOW_APP:
            errors.append(f"{rel} references app.0d4y.dev (only the checks and the directory renderer may name it, to refuse it)")
        if rel.startswith(".github") and DANGEROUS.search(text):
            errors.append(f"{rel} contains a Cloudflare/DNS/worker command")
css = open(os.path.join(ROOT, "assets", "site.css"), encoding="utf-8").read()
if re.search(r"overflow:\s*hidden", css): errors.append("assets/site.css: overflow:hidden can clip content")
for rel, canon in PAGES.items():
    path = os.path.join(ROOT, rel)
    if not os.path.exists(path):
        errors.append(f"{rel} is missing"); continue
    html = open(path, encoding="utf-8").read()
    if len(re.findall(r"<h1[ >]", html)) != 1: errors.append(f"{rel}: needs exactly one h1")
    if f'<link rel="canonical" href="{canon}">' not in html: errors.append(f"{rel}: canonical must be {canon}")
    if "\u2014" in html: errors.append(f"{rel}: em dash")
    ids = set(re.findall(r'id="([^"]+)"', html))
    for frag in re.findall(r'href="#([^"]+)"', html):
        if frag not in ids: errors.append(f"{rel}: anchor #{frag} has no target")
    for addr in re.findall(r"mailto:([^?\"]+)", html):
        if addr != "support@0d4y.dev": errors.append(f"{rel}: unexpected mailto address {addr}")
    for href in re.findall(r'<a class="host" href="([^"]+)"', html):
        if not re.match(r"https://[a-z0-9.-]+\.0d4y\.dev/$", href): errors.append(f"{rel}: unexpected mirror link {href}")
    if rel == "index.html":
        for word in ("mailto:", "takedown", "telemetry", "responsible disclosure", "<ol"):
            if word in html.lower(): errors.append(f"index.html must not carry policy text ({word!r})")
def exists(url):
    path = url.split("#")[0].split("?")[0]
    if not path.startswith("/"):
        return True
    rel = path.lstrip("/")
    return os.path.isfile(os.path.join(ROOT, rel)) or os.path.isfile(os.path.join(ROOT, rel, "index.html")) or rel == ""
titles, descs = {}, {}
for rel in list(PAGES) + ["404.html"]:
    path = os.path.join(ROOT, rel)
    if not os.path.exists(path): errors.append(f"{rel} is missing"); continue
    html = open(path, encoding="utf-8").read()
    t = re.search(r"<title>(.*?)</title>", html).group(1)
    d = re.search(r'<meta name="description" content="([^"]*)"', html).group(1)
    if not 10 <= len(t) <= 60: errors.append(f"{rel}: title length {len(t)} (10 to 60)")
    if not 50 <= len(d) <= 160: errors.append(f"{rel}: description length {len(d)} (50 to 160)")
    if t in titles: errors.append(f"{rel}: duplicate title with {titles[t]}")
    if d in descs: errors.append(f"{rel}: duplicate description with {descs[d]}")
    titles[t], descs[d] = rel, rel
    for need in ('rel="alternate" type="application/rss+xml"', 'rel="alternate" type="application/feed+json"', 'name="theme-color"',
                 'property="og:image" content="https://0d4y.dev/assets/og.png"', 'name="twitter:card" content="summary_large_image"', 'og:image:alt'):
        if need not in html: errors.append(f"{rel}: missing {need}")
    if rel == "404.html" and 'content="noindex, follow"' not in html: errors.append("404.html must be noindex")
    for blob in re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.S):
        try: json.loads(blob)
        except ValueError as exc: errors.append(f"{rel}: invalid JSON-LD ({exc})")
    for tag in re.findall(r"<img\b[^>]*>", html):
        for attr in ("alt=", "width=", "height="):
            if attr not in tag: errors.append(f"{rel}: <img> without {attr[:-1]}: {tag[:60]}")
    for url in re.findall(r'(?:href|src)="(/[^"]*)"', html):
        if not exists(url): errors.append(f"{rel}: {url} does not resolve to a file")
for need in ("assets/og.png", "assets/img/globe.svg", "assets/img/compass.svg", "assets/img/seal.svg", ".well-known/security.txt", "robots.txt"):
    if not os.path.isfile(os.path.join(ROOT, need)): errors.append(f"{need} is missing")
try:
    rss = ET.parse(os.path.join(ROOT, "feed.xml")).getroot()
    if rss.tag != "rss" or not rss.findall("./channel/item"): errors.append("feed.xml: not an RSS 2.0 feed with items")
    for link in [i.findtext("link") for i in rss.findall("./channel/item")]:
        if not re.match(r"https://[a-z0-9.-]+\.0d4y\.dev/$", link or ""): errors.append(f"feed.xml: unexpected item link {link}")
    jf = json.load(open(os.path.join(ROOT, "feed.json"), encoding="utf-8"))
    if not jf["version"].startswith("https://jsonfeed.org/version/1") or not jf["items"]: errors.append("feed.json: not a JSON Feed with items")
    sm = ET.parse(os.path.join(ROOT, "sitemap.xml")).getroot()
    locs = [u.text for u in sm.iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
    if sorted(locs) != sorted(PAGES.values()): errors.append(f"sitemap.xml must list exactly the three pages, found {locs}")
except (ET.ParseError, ValueError, KeyError) as exc:
    errors.append(f"feed or sitemap does not parse: {exc}")
if "Sitemap: https://0d4y.dev/sitemap.xml" not in open(os.path.join(ROOT, "robots.txt")).read(): errors.append("robots.txt must point to the sitemap")
if errors:
    print("LANDING CHECK FAILED", *errors, sep="\n  "); sys.exit(1)
print("landing check passed")
