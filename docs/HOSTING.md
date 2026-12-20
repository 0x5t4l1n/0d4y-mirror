# Hosting, routing and isolation notes

## Where it runs

| Item | Value |
|---|---|
| Source of truth | https://w4nn4d13.in (public, crawled through its sitemap) |
| Mirror repository | `0x5t4l1n/0d4y-mirror` |
| Host | GitHub Pages, Actions source, one artifact per deploy |
| Domain | `0d4y.dev` (apex only), written to `CNAME` in every artifact |
| DNS | Four A records for the apex pointing to GitHub Pages (185.199.108.153, .109.153, .110.153, .111.153), DNS only (not proxied) |
| TLS | Certificate issued by GitHub for `0d4y.dev`, HTTPS enforced |

Static hosting other than GitHub Pages (Cloudflare Pages, Netlify) works too: publish `_site/` as is. The only
host-specific file is `CNAME`.

## Isolation of the app subdomain

The mirror and the application subdomain of the same zone are separate deployments. This repository never
touches the application subdomain:

1. **DNS.** The workflow has no Cloudflare credentials and no DNS, Worker or `wrangler` step. `scripts/guard.py`
   fails the build if any workflow contains one.
2. **Deploy target.** The only deploy action is `actions/deploy-pages` for this repository. The artifact `CNAME` must be
   exactly the apex host or the guard fails.
3. **Content.** The guard scans the whole artifact and every config file (workflows, scripts, root files). Any
   occurrence of the application hostname fails the workflow before the upload step. This file, the guard and the tests
   are the only places allowed to name it, because they explain the rule.
4. **Triggers.** The workflow runs on this repository's own events (cron, `repository_dispatch`, manual, pushes to
   `scripts/`, `assets/`, `tests/`, `index.html` and the workflow file). Nothing in the application's repository can trigger it
   except an explicit dispatch you add yourself.

## SEO and `rel="canonical"`

- Every mirrored page keeps the upstream `<link rel="canonical">`, which points at `https://w4nn4d13.in/...`. Search
  engines therefore treat the original as the primary copy and the mirror as a duplicate, which is the intent.
- The landing page (`/`) also declares `https://w4nn4d13.in/` as canonical.
- `sitemap.xml` on the mirror lists only `/`. Mirrored URLs are not listed, because they canonicalise elsewhere.
- Upstream `sitemap-*.xml` and `robots.txt` are not copied (they describe upstream URLs). The mirror writes its own.
- The mirrored home page lives at `/home/` so the landing notice can keep `/`.

## Sync

`scripts/mirror_sync.py` reads `https://w4nn4d13.in/sitemap-index.xml`, downloads every page and the local assets they
reference (CSS, JS, images, fonts, feeds), injects the mirror badge, and writes `mirror-manifest.json`.
It compares the new `content_sha256` with the manifest currently published at `https://0d4y.dev/mirror-manifest.json`.
The site is deployed when content changed, when forced, or when the published manifest is older than 24 hours, so the
"last synced" time never goes stale for more than a day. The badge shows `STALE` when the manifest is older than 48 hours.

Triggers: every 6 hours, `repository_dispatch` of type `upstream-updated`, manual run (optional "force"), and pushes that
change the mirror's own files.

### Optional: sync on every upstream push

The upstream repository is private, so this repository cannot read it. To get near-instant syncs, add a step to the
upstream's deploy workflow that notifies the mirror, using a fine-grained token that has only "Contents: read and write"
on `0x5t4l1n/0d4y-mirror` (the dispatch API needs write access):

```yaml
- name: Notify mirror
  run: |
    curl -sS -X POST -H "Authorization: Bearer $MIRROR_DISPATCH_TOKEN" -H "Accept: application/vnd.github+json" \
      https://api.github.com/repos/0x5t4l1n/0d4y-mirror/dispatches \
      -d "{\"event_type\":\"upstream-updated\",\"client_payload\":{\"repo\":\"$GITHUB_REPOSITORY\",\"sha\":\"$GITHUB_SHA\"}}"
  env:
    MIRROR_DISPATCH_TOKEN: ${{ secrets.MIRROR_DISPATCH_TOKEN }}
```

Without it the 6-hour schedule applies.

## Dynamic data

Client-side scripts are copied unchanged. Anything the upstream pages fetch at runtime (for example from the GitHub API)
keeps working from the mirror and is not duplicated as static data. The mirror makes no server-side requests of its own
other than the sitemap crawl.
