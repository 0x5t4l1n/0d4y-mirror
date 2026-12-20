# 0d4y-mirror

Source for **0d4y.dev**: the landing page (GitHub Pages) and the read-only mirrors of selected sites (Cloudflare Worker, free tier).

| Path | What it is |
| --- | --- |
| `landing/` | Static site for `0d4y.dev`, `/policies/`, `/removal/`, feeds and SEO files. Served by GitHub Pages. |
| `config/mirrors.json` | The registry: upstream host, mirror host, status, allow/deny rules, sync settings. |
| `config/suppressions.json` | Takedowns (410) decided after a removal request. |
| `worker/` | Cloudflare Worker `0d4y-mirror` (routing, snapshot serving, canonical enforcement, logs). |
| `scripts/sync-mirrors.mjs` | Crawl, hash, write manifests and write the snapshots that the Pages site publishes. |
| `scripts/validate.mjs` | CI guardrails (registry, routes, CNAME, isolation). |
| `scripts/render_landing.py` | Regenerates the mirror directory, feeds and sitemap of the landing page from the registry. |

```
node scripts/validate.mjs                      # guardrails
node --test tests/*.mjs                        # Worker, sync, validation tests
python -I -m unittest discover -s tests -p "test_landing.py"
node scripts/sync-mirrors.mjs --out dist       # crawl without publishing
node scripts/dev-preview.mjs                   # run the real Worker handler over dist on http://127.0.0.1:8006/
```

Design, host mapping, setup and the takedown procedure: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
`app.0d4y.dev` is a separate project and is never touched by anything in this repository.
