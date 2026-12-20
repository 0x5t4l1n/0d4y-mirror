#!/usr/bin/env python3
"""Mirror https://w4nn4d13.in into ./_site and write mirror-manifest.json.

Standard library only. Usage: python scripts/mirror_sync.py [--out _site] [--previous URL_OR_FILE] [--force]
Prints key=value lines (changed, content_sha256, ...) for GitHub Actions to read from $GITHUB_OUTPUT.

Layout of the result:
  /                       landing notice page (index.html from this repo)
  /home/                  mirrored copy of the upstream home page
  /<any upstream path>    mirrored copy of the upstream page or asset, same path
Every mirrored HTML page gets the mirror badge (assets/mirror-badge.html) and its stylesheet. Upstream
canonical/og:url values are left untouched on purpose: they keep pointing at the original site.
"""
import argparse, concurrent.futures as cf, datetime as dt, hashlib, html as html_lib, json, os, re, shutil, sys
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET

UPSTREAM = os.environ.get("MIRROR_UPSTREAM", "https://w4nn4d13.in").rstrip("/")
MIRROR_HOST = os.environ.get("MIRROR_HOST", "w4nn4d13.0d4y.dev")
UA = "0d4y-mirror/1.0 (+https://w4nn4d13.0d4y.dev/)"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHEMA_VERSION = 1
SKIP_PATHS = {"/robots.txt", "/sitemap-index.xml"}          # replaced by the mirror's own files
SKIP_RE = re.compile(r"^/sitemap-\d+\.xml$")                 # upstream sitemaps list upstream URLs
ASSET_EXT = r"(?:css|js|mjs|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|xml|txt|webmanifest|pdf)"


def fetch(url, retries=3):
    last = None
    for n in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.read(), r.headers.get("Content-Type", "")
        except urllib.error.HTTPError as e:
            if e.code < 500:
                return e.code, b"", ""
            last = e
        except Exception as e:  # network error: retry
            last = e
    raise RuntimeError(f"fetch failed {url}: {last}")


def sitemap_urls():
    status, body, _ = fetch(UPSTREAM + "/sitemap-index.xml")
    if status != 200:
        raise RuntimeError(f"upstream sitemap-index.xml returned {status}")
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    urls = []
    for loc in ET.fromstring(body).findall(".//s:sitemap/s:loc", ns):
        st, sm, _ = fetch(loc.text.strip())
        if st != 200:
            raise RuntimeError(f"upstream sitemap {loc.text} returned {st}")
        urls += [u.text.strip() for u in ET.fromstring(sm).findall(".//s:url/s:loc", ns)]
    return sorted(set(urls))


def local_path(url):
    """Upstream URL -> absolute path on the mirror ('/posts/x/'), or None if it is not an upstream URL."""
    p = urllib.parse.urlsplit(url)
    if p.scheme in ("http", "https") and p.netloc not in (urllib.parse.urlsplit(UPSTREAM).netloc,):
        return None
    return urllib.parse.unquote(p.path) or "/"


def file_for(path):
    """Mirror path -> relative file path. '/' is the upstream home, kept under /home/."""
    if path == "/":
        return "home/index.html"
    rel = path.lstrip("/")
    if path.endswith("/"):
        return rel + "index.html"
    return rel


def refs(path, content_type, data):
    """Local asset paths referenced by a downloaded file."""
    text = data.decode("utf-8", "replace")
    out = set()
    if "html" in content_type or path.endswith("/"):
        for m in re.finditer(r'''(?:href|src|data-src|poster)=["'](/[^"'#?]*)''', text):
            out.add(m.group(1))
        for m in re.finditer(r'''srcset=["']([^"']+)''', text):
            out.update(p.split()[0] for p in m.group(1).split(",") if p.strip().startswith("/"))
        for m in re.finditer(r'''["'](/_[A-Za-z0-9_./-]+\.''' + ASSET_EXT + r''')["']''', text):
            out.add(m.group(1))
    elif path.endswith(".css"):
        for m in re.finditer(r'''url\(\s*["']?([^)"']+)''', text):
            u = m.group(1)
            if not u.startswith(("data:", "http:", "https:", "//", "#")):
                out.add(urllib.parse.urljoin(path, u.split("?")[0].split("#")[0]))
    elif re.search(r"\.m?js$", path):
        for m in re.finditer(r'''["'](\.{0,2}/[A-Za-z0-9_./-]+\.''' + ASSET_EXT + r''')["']''', text):
            u = m.group(1)
            out.add(u if u.startswith("/") and not u.startswith("//") else urllib.parse.urljoin(path, u))
    out = {urllib.parse.unquote(p) for p in out}
    return {p for p in out if p.startswith("/") and not p.startswith("//") and not p.startswith("/cdn-cgi/")
            and p not in SKIP_PATHS and not SKIP_RE.match(p)}


def _cf_decode(hexstr):
    k = int(hexstr[:2], 16)
    return "".join(chr(int(hexstr[i:i + 2], 16) ^ k) for i in range(2, len(hexstr), 2))


def clean_cloudflare(html):
    """Remove what only works behind upstream's own Cloudflare proxy.
    - the Web Analytics beacon (it would report this host's visits to upstream's analytics and POST to a 404)
    - Cloudflare e-mail obfuscation: decode data-cfemail the way Cloudflare's script does, so the mirror shows the
      same address upstream visitors see instead of '[email protected]'."""
    html = re.sub(r"<script[^>]*static\.cloudflareinsights\.com[^>]*></script>", "", html, flags=re.I)
    html = re.sub(r"<script[^>]*/cdn-cgi/scripts/[^>]*></script>", "", html, flags=re.I)
    def repl(m):
        return html_lib.escape(_cf_decode(m.group(1)), quote=False)
    html = re.sub(r'<a[^>]*class="__cf_email__"[^>]*data-cfemail="([0-9a-fA-F]+)"[^>]*>.*?</a>', repl, html, flags=re.S)
    html = re.sub(r'<a[^>]*data-cfemail="([0-9a-fA-F]+)"[^>]*class="__cf_email__"[^>]*>.*?</a>', repl, html, flags=re.S)
    html = re.sub(r'<span[^>]*class="__cf_email__"[^>]*data-cfemail="([0-9a-fA-F]+)"[^>]*>.*?</span>', repl, html, flags=re.S)
    html = re.sub(r'href="/cdn-cgi/l/email-protection#([0-9a-fA-F]+)"', lambda m: 'href="mailto:' + _cf_decode(m.group(1)) + '"', html)
    return html


def badge_html():
    return open(os.path.join(ROOT, "assets", "mirror-badge.html"), encoding="utf-8").read().strip()


def inject_badge(html):
    if "mirror-badge" in html:
        return html
    css = '<link rel="stylesheet" href="/assets/mirror-badge.css">'
    js = '<script src="/assets/mirror-badge.js" defer></script>'
    html = re.sub(r"</head>", css + "</head>", html, count=1, flags=re.I) if re.search(r"</head>", html, re.I) else css + html
    html, n = re.subn(r"(<body[^>]*>)", lambda m: m.group(1) + badge_html(), html, count=1, flags=re.I)
    if not n:
        html = badge_html() + html
    html = re.sub(r"</body>", js + "</body>", html, count=1, flags=re.I) if re.search(r"</body>", html, re.I) else html + js
    return html


def stamp(text, values):
    """Fill <!--SYNC:KEY-->...<!--/SYNC--> slots so the notice is correct even with JavaScript off."""
    return re.sub(r"<!--SYNC:(\w+)-->.*?<!--/SYNC-->", lambda m: f"<!--SYNC:{m.group(1)}-->{values.get(m.group(1), '')}<!--/SYNC-->", text, flags=re.S)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def load_previous(src):
    if not src:
        return None
    try:
        if re.match(r"https?://", src):
            st, body, _ = fetch(src, retries=2)
            return json.loads(body) if st == 200 else None
        return json.load(open(src, encoding="utf-8"))
    except Exception:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "_site"))
    ap.add_argument("--previous", default=f"https://{MIRROR_HOST}/mirror-manifest.json")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--max-age-hours", type=float, default=24.0)
    a = ap.parse_args()

    pages = sitemap_urls()
    if not pages:
        raise RuntimeError("upstream sitemap is empty; refusing to publish an empty mirror")
    todo = {local_path(u) for u in pages} | {"/"}
    todo = {p for p in todo if p and p not in SKIP_PATHS and not SKIP_RE.match(p)}
    seen, files, problems, html_paths = set(), {}, [], set()
    with cf.ThreadPoolExecutor(max_workers=8) as ex:
        while todo:
            batch = sorted(todo - seen)
            todo = set()
            seen.update(batch)
            for path, res in zip(batch, ex.map(lambda p: fetch(UPSTREAM + urllib.parse.quote(p)), batch)):
                status, data, ctype = res
                if status != 200:
                    problems.append(f"{status} {path}")
                    continue
                rel = file_for(path)
                is_html = "html" in ctype
                if is_html:
                    html_paths.add(rel)
                files[rel] = (data, is_html)
                todo |= refs(path, ctype, data) - seen
    page_problems = [p for p in problems if p.split(" ", 1)[1].endswith("/")]
    if page_problems:
        raise RuntimeError("upstream pages missing: " + ", ".join(page_problems[:10]))

    out = os.path.abspath(a.out)
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)
    final = {}
    for rel, (data, is_html) in files.items():
        if is_html:
            data = inject_badge(clean_cloudflare(data.decode("utf-8"))).encode("utf-8")
        final[rel] = data
    for name in ("assets/mirror-badge.css", "assets/mirror-badge.js", "assets/mirror-badge.html"):
        final[name] = open(os.path.join(ROOT, name), "rb").read()

    content_sha = sha("\n".join(f"{k} {sha(v)}" for k, v in sorted(final.items())).encode())
    prev = load_previous(a.previous)
    prev_files = (prev or {}).get("files", {})
    now_files = {k: sha(v) for k, v in final.items()}
    added = sorted(set(now_files) - set(prev_files))
    removed = sorted(set(prev_files) - set(now_files))
    modified = sorted(k for k in now_files if k in prev_files and now_files[k] != prev_files[k])
    age_h = None
    if prev and prev.get("synced_at"):
        age_h = (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(prev["synced_at"].replace("Z", "+00:00"))).total_seconds() / 3600
    changed = a.force or prev is None or prev.get("content_sha256") != content_sha
    stale = age_h is None or age_h >= a.max_age_hours
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    manifest = {
        "schema_version": SCHEMA_VERSION,
        "mirror": {"host": MIRROR_HOST, "url": f"https://{MIRROR_HOST}/"},
        "upstream": {"url": UPSTREAM + "/", "canonical": UPSTREAM + "/", "source_repo": os.environ.get("UPSTREAM_REPO") or None,
                     "source_sha": os.environ.get("UPSTREAM_SHA") or None, "sitemap": UPSTREAM + "/sitemap-index.xml"},
        "synced_at": now,
        "trigger": os.environ.get("MIRROR_TRIGGER", "manual"),
        "mirror_commit": os.environ.get("GITHUB_SHA") or None,
        "build_run": os.environ.get("MIRROR_RUN_URL") or None,
        "content_sha256": content_sha,
        "stats": {"pages": len(html_paths), "files": len(final) + 1, "warnings": len(problems)},
        "changed_paths": {"added": added[:500], "modified": modified[:500], "removed": removed[:500],
                          "counts": {"added": len(added), "modified": len(modified), "removed": len(removed)}},
        "warnings": problems[:100],
        "files": now_files,
    }
    final["mirror-manifest.json"] = (json.dumps(manifest, indent=2, sort_keys=False) + "\n").encode()

    # Landing page, robots and sitemap belong to the mirror, not to upstream.
    html_host = {"HOST": MIRROR_HOST, "HOSTURL": f"https://{MIRROR_HOST}/"}
    values = {**html_host, "STATUS": "IN SYNC | " + now.replace("T", " ")[:-4] + " UTC", "TS": now, "SHA": content_sha, "PAGES": str(len(html_paths))}
    final["index.html"] = stamp(open(os.path.join(ROOT, "index.html"), encoding="utf-8").read(), values).encode("utf-8")
    final["robots.txt"] = f"User-agent: *\nAllow: /\n\nSitemap: https://{MIRROR_HOST}/sitemap.xml\n".encode()
    final["sitemap.xml"] = (f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                            f'<url><loc>https://{MIRROR_HOST}/</loc><lastmod>{now[:10]}</lastmod></url></urlset>\n').encode()
    final["CNAME"] = (MIRROR_HOST + "\n").encode()
    final[".nojekyll"] = b""
    # Mirrored pages are canonicalised to the original, so only the landing page is listed in the sitemap.

    for rel, data in final.items():
        dest = os.path.join(out, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as fh:
            fh.write(data)

    deploy = changed or stale
    for k, v in {"changed": str(changed).lower(), "deploy": str(deploy).lower(), "content_sha256": content_sha,
                 "pages": len(html_paths), "files": len(final), "warnings": len(problems),
                 "added": len(added), "modified": len(modified), "removed": len(removed)}.items():
        print(f"{k}={v}")
    for p in problems[:20]:
        print(f"::warning::upstream asset not mirrored: {p}", file=sys.stderr)


if __name__ == "__main__":
    main()
