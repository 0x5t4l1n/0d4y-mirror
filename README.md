# 0d4y-mirror

Automated, read-only mirror of https://w4nn4d13.in, published at https://w4nn4d13.0d4y.dev.

- `index.html`: static landing/notice page with the mirror badge
- `assets/mirror-badge.*`: the reusable badge (HTML, CSS, JS)
- `scripts/mirror_sync.py`: crawls the upstream sitemap, rebuilds `_site/`, writes `mirror-manifest.json`
- `scripts/guard.py`: pre-deploy isolation check
- `.github/workflows/sync-mirror.yml`: schedule, dispatch and push triggers; deploys to GitHub Pages
- `mirror-manifest.schema.json`, `mirror-manifest.example.json`: manifest format
- `docs/HOSTING.md`: hosting, routing, isolation and SEO notes

Local run: `python scripts/mirror_sync.py --out _site --previous ""`, then `python scripts/guard.py _site` and `python -m unittest discover -s tests`.
