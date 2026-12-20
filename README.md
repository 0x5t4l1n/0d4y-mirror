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
| `scripts/render_docs.py` | Regenerates `docs/mirror-list.md` (every mirror URL) from the registry. |
| `scripts/status.mjs` | Checks every mirror and its upstream and writes the status page. |
| `docs/`, `mkdocs.yml` | MkDocs Material documentation, published at `/docs/` and `docs.w4nn4d13.in`. |
| `scripts/render_landing.py` | Regenerates the mirror directory, feeds and sitemap of the landing page from the registry. |

```
node scripts/validate.mjs                      # guardrails
node --test tests/*.mjs                        # Worker, sync, validation tests
python -I -m unittest discover -s tests -p "test_landing.py"
node scripts/sync-mirrors.mjs --out dist       # crawl without publishing
node scripts/dev-preview.mjs                   # run the real Worker handler over dist on http://127.0.0.1:8006/
```

## Links

| What | URL |
| --- | --- |
| Landing page | <https://0d4y.dev/> |
| Policies | <https://0d4y.dev/policies/> |
| Removal requests | <https://0d4y.dev/removal/> |
| Status of every mirror | <https://0d4y.dev/status/> |
| Documentation | <https://docs.w4nn4d13.in/> |
| All mirror URLs | <https://docs.w4nn4d13.in/mirror-list/> |
| Feeds | <https://0d4y.dev/feed.xml>, <https://0d4y.dev/feed.json> |
| Contact | support@0d4y.dev |

Design, host mapping, setup and the takedown procedure: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
`app.0d4y.dev` is a separate project and is never touched by anything in this repository.
