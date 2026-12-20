# Architecture

One repository, two serving paths, one registry.

```
                       config/mirrors.json  (the registry)
                      /                    \
  GitHub Pages (landing/)                Cloudflare Worker (worker/)
  0d4y.dev, /policies/, /removal/        w4nn4d13.0d4y.dev, <sub>-w4nn4d13.0d4y.dev
  static, no mirrored content            read-only snapshots from R2, takedown list in KV
```

## Host mapping

| Upstream | Mirror |
| --- | --- |
| `https://w4nn4d13.in/` | `https://w4nn4d13.0d4y.dev/` |
| `https://<sub>.w4nn4d13.in/` | `https://<sub>-w4nn4d13.0d4y.dev/` |

The nested form `<sub>.w4nn4d13.0d4y.dev` is **not used**. Cloudflare's free Universal certificate covers one label under
`0d4y.dev`, so a two-label name would show a certificate error. The flat form is covered, and the Worker route
`*-w4nn4d13.0d4y.dev/*` catches every such host. Switching to the nested form needs Advanced Certificate Manager (paid) and a change to
`mirrorHostFor()` in `scripts/validate.mjs`.

## Adding a mirror

1. Add an entry to `config/mirrors.json` with `status: "planned"`. CI checks the host rule, uniqueness and routes.
2. In the `0d4y.dev` DNS zone add `AAAA <mirror label> 100::` **proxied** (a Worker route only sees proxied hostnames).
3. Set `status: "active"`, run `python scripts/render_landing.py`, merge. The landing page lists it, the Worker serves it, the sync job fills R2.

## Request path (Worker)

host in registry and `active` -> GET/HEAD only -> path decoded and checked (no traversal, no control characters, 512 max) -> query limits ->
allow/deny rules and hard blocks (dotfiles, CMS admin, `/cdn-cgi`) -> **takedown list (KV)** -> edge cache -> R2 snapshot -> HTML gets the exact
upstream `<link rel="canonical">` and a `Link` header -> content-type allow-list -> one JSON log line.

Takedowns are checked before the cache, so a removal is immediate. Keys: `deny:<upstream_host><path>`, `deny:<upstream_host><prefix>/*`,
`deny:<upstream_host>/*`. Value: `{"status":410}` (or 404). Upstream sites are never edited.

## Sync job

`scripts/sync-mirrors.mjs` reads the registry, crawls the sitemap (fallback: the home page) with timeouts, three tries and exponential backoff,
stays on the upstream host, skips denied and suppressed paths, caps pages and file sizes, strips the upstream analytics beacon, decodes obfuscated
e-mail addresses, injects the mirror badge and the canonical link, hashes every file (SHA-256), writes `mirror-manifest.json` and publishes only
changed objects. It refuses to publish an empty mirror, or one with more than 10% of its pages missing.

## Logs

- Workers Logs (`[observability]` in `wrangler.toml`): one JSON line per request with `timestamp, mirror_host, upstream_host, path, method, status,
  cache_status, content_hash, latency_ms, request_id, reason, ip_hash, country`. The IP is never stored, only a daily-salted hash (`LOG_SALT` secret).
- R2 `logs/YYYY-MM-DD/<mirror_host>.jsonl`: one summary line per sync run (pages, files, warnings, errors, changed counts, duration).

## One-time setup

```
npx wrangler r2 bucket create 0d4y-mirror-snapshots
npx wrangler kv namespace create SUPPRESSIONS      # put the id into worker/wrangler.toml
npx wrangler secret put LOG_SALT                   # inside worker/
```

Repository secrets: `CLOUDFLARE_API_TOKEN` (R2 edit, Workers KV edit, Workers Scripts edit, Workers Routes edit on the `0d4y.dev` zone),
`CLOUDFLARE_ACCOUNT_ID`. Variables: `R2_BUCKET`, `KV_NAMESPACE_ID`.

Cut-over for `w4nn4d13.0d4y.dev`: replace its GitHub Pages CNAME with a proxied `AAAA 100::`, deploy the Worker, run the sync job once, then remove the
old Pages site for that host.

## Isolation

`app.0d4y.dev` is not a mirror target and nothing here can route to it: `scripts/validate.mjs` fails if a Worker route could match it, if the
registry lists it, if any file mentions it outside the guard files, or if a workflow touches DNS, zones or any Worker other than `0d4y-mirror`.
The deploy workflow's token should be scoped to this Worker, this bucket and this KV namespace.
