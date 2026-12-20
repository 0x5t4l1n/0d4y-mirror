#!/usr/bin/env python3
"""Render everything on the landing page that depends on the mirror list, from config/mirrors.json.

Writes: the mirror directory, the revision date and the structured data (JSON-LD) in index.html, plus feed.xml (RSS 2.0),
feed.json (JSON Feed 1.1) and sitemap.xml. Only the text between each START/END marker pair in index.html is replaced.
  python scripts/render_landing.py          rewrite the files
  python scripts/render_landing.py --check  exit 1 if any of them is out of date (used by the tests and CI)
"""
import datetime, email.utils, html, json, os, re, sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.join(REPO, "landing")
SITE = "https://0d4y.dev"
HOST_RE = re.compile(r"^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.0d4y\.dev$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FIRST_STAGGER = 9  # entrance order of the first ledger row (--i)
TITLE = "0d4y.dev: mirror directory"
BLURB = "New read-only mirrors listed on 0d4y.dev."
PAGES = ("/", "/policies/", "/removal/")


def load():
    raw = json.load(open(os.path.join(REPO, "config", "mirrors.json"), encoding="utf-8"))
    if not DATE_RE.match(raw.get("updated", "")):
        raise SystemExit("config/mirrors.json: 'updated' must be YYYY-MM-DD")
    seen = set()
    mirrors = []
    for m in raw["mirrors"]:
        for key in ("name", "mirror_host", "upstream_host", "description", "status", "added"):
            if not m.get(key):
                raise SystemExit(f"config/mirrors.json: entry {m.get('host', '?')} is missing {key!r}")
        m = {**m, "host": m["mirror_host"], "upstream": f"https://{m['upstream_host']}/"}
        mirrors.append(m)
        if not HOST_RE.match(m["host"]):
            raise SystemExit(f"config/mirrors.json: {m['host']!r} must be a *.0d4y.dev host")
        if m["host"] == "app.0d4y.dev":
            raise SystemExit("config/mirrors.json: app.0d4y.dev is not a mirror and must not be listed")
        if not m["upstream"].startswith("https://"):
            raise SystemExit(f"config/mirrors.json: upstream of {m['host']} must be https")
        if m["status"] not in ("active", "planned"):
            raise SystemExit(f"config/mirrors.json: status of {m['host']} must be active or planned")
        if not DATE_RE.match(m["added"]):
            raise SystemExit(f"config/mirrors.json: 'added' of {m['host']} must be YYYY-MM-DD")
        if m["host"] in seen:
            raise SystemExit(f"config/mirrors.json: duplicate host {m['host']}")
        seen.add(m["host"])
    return raw["updated"], mirrors


def utc(day):
    return datetime.datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)


def row(n, m):
    e = html.escape
    up_host = re.sub(r"^https://|/$", "", m["upstream"])
    arrow = '<svg class="i go" aria-hidden="true"><use href="#i-arrow"/></svg>'
    if m["status"] == "active":
        host = f'<a class="host" href="https://{e(m["host"])}/">{e(m["host"])}{arrow}</a>'
        tag = '<span class="tag">Read-only</span>'
    else:
        host = f'<span class="host planned">{e(m["host"])}</span>'
        tag = '<span class="tag soft">Planned</span>'
    return (f'<tr class="rise" style="--i:{FIRST_STAGGER + min(n, 8)}">'
            f'<td class="no" data-label="No.">{n + 1:02d}</td>'
            f'<td data-label="Mirror host"><span class="mname">{e(m["name"])}</span>{host}<span class="mdesc">{e(m["description"])}</span></td>'
            f'<td data-label="Original site"><a href="{e(m["upstream"])}">{e(up_host)}</a></td>'
            f'<td data-label="Status">{tag}</td></tr>')


def live(mirrors):
    return sorted((m for m in mirrors if m["status"] == "active"), key=lambda m: m["added"], reverse=True)


def jsonld(updated, mirrors):
    items = [{"@type": "ListItem", "position": i + 1, "name": m["name"], "url": f"https://{m['host']}/"}
             for i, m in enumerate(m for m in mirrors if m["status"] == "active")]
    graph = {"@context": "https://schema.org", "@graph": [
        {"@type": "WebSite", "@id": SITE + "/#website", "url": SITE + "/", "name": "0d4y.dev", "inLanguage": "en"},
        {"@type": "CollectionPage", "@id": SITE + "/#mirrors", "url": SITE + "/", "name": "Mirror directory",
         "isPartOf": {"@id": SITE + "/#website"}, "inLanguage": "en", "dateModified": updated,
         "mainEntity": {"@type": "ItemList", "numberOfItems": len(items), "itemListElement": items}}]}
    return '<script type="application/ld+json">' + json.dumps(graph, ensure_ascii=False).replace("</", "<\\/") + "</script>"


def rss(updated, mirrors):
    e = html.escape
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">', "<channel>",
           f"<title>{e(TITLE)}</title>", f"<link>{SITE}/</link>", f"<description>{e(BLURB)}</description>", "<language>en</language>",
           f"<lastBuildDate>{email.utils.format_datetime(utc(updated))}</lastBuildDate>",
           f'<atom:link href="{SITE}/feed.xml" rel="self" type="application/rss+xml"/>']
    for m in live(mirrors):
        out += ["<item>", f"<title>New mirror: {e(m['host'])}</title>", f"<link>https://{e(m['host'])}/</link>",
                f'<guid isPermaLink="false">mirror:{e(m["host"])}</guid>', f"<pubDate>{email.utils.format_datetime(utc(m['added']))}</pubDate>",
                f"<description>{e(m['name'])}: {e(m['description'])} Read-only copy of {e(m['upstream'])}.</description>", "</item>"]
    return "\n".join(out + ["</channel>", "</rss>"]) + "\n"


def jsonfeed(updated, mirrors):
    feed = {"version": "https://jsonfeed.org/version/1.1", "title": TITLE, "home_page_url": SITE + "/", "feed_url": SITE + "/feed.json",
            "description": BLURB, "language": "en",
            "items": [{"id": "mirror:" + m["host"], "url": f"https://{m['host']}/", "external_url": m["upstream"],
                       "title": f"New mirror: {m['host']}",
                       "content_text": f"{m['name']}: {m['description']} Read-only copy of {m['upstream']}.",
                       "date_published": m["added"] + "T00:00:00Z"} for m in live(mirrors)]}
    return json.dumps(feed, indent=2, ensure_ascii=False) + "\n"


def sitemap(updated):
    urls = "".join(f"<url><loc>{SITE}{p}</loc><lastmod>{updated}</lastmod></url>\n" for p in PAGES)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n")


def swap(text, name, body):
    start, end = f"<!--{name}:START-->", f"<!--{name}:END-->"
    a, b = text.index(start) + len(start), text.index(end)
    return text[:a] + body + text[b:]


def outputs():
    updated, mirrors = load()
    path = os.path.join(ROOT, "index.html")
    text = open(path, encoding="utf-8").read()
    pretty = datetime.datetime.strptime(updated, "%Y-%m-%d")
    text = swap(text, "MIRRORS", "\n" + "\n".join(row(n, m) for n, m in enumerate(mirrors)) + "\n")
    text = swap(text, "UPDATED", f'<time datetime="{updated}">{pretty.day} {pretty.strftime("%B %Y")}</time>')
    text = swap(text, "LD", "\n" + jsonld(updated, mirrors) + "\n")
    return {"index.html": text, "feed.xml": rss(updated, mirrors), "feed.json": jsonfeed(updated, mirrors), "sitemap.xml": sitemap(updated)}


def main():
    out = outputs()
    stale = []
    for name, body in out.items():
        path = os.path.join(ROOT, name)
        current = open(path, encoding="utf-8").read() if os.path.exists(path) else None
        if current != body:
            stale.append(name)
            if "--check" not in sys.argv:
                open(path, "w", encoding="utf-8", newline="\n").write(body)
    if "--check" in sys.argv:
        if stale:
            print("out of date: " + ", ".join(stale) + ". Run python scripts/render_landing.py")
            sys.exit(1)
        print("mirror directory, feeds and sitemap are up to date")
        return
    print(f"rendered {len(load()[1])} mirror(s); rewrote: {', '.join(stale) or 'nothing'}")


if __name__ == "__main__":
    main()
