---
description: The host naming rule, the mirror registry and how to add a mirror.
---

# Mirror hosts and the registry

`config/mirrors.json` is the only list of mirrors. The landing page, feeds, sitemap, Worker and crawler all read it.

## Host rule

| Upstream | Mirror |
| --- | --- |
| `w4nn4d13.in` | `w4nn4d13.0d4y.dev` |
| `<name>.w4nn4d13.in` | `<name>-w4nn4d13.0d4y.dev` |

The name is flat (one label) because the free Cloudflare certificate covers one level under `0d4y.dev`. `scripts/validate.mjs` fails CI if an
entry breaks the rule, repeats a host, or points at anything outside `w4nn4d13.in`.

## Add a mirror

1. Add an entry to `config/mirrors.json`:

    ```json
    {
      "name": "blog",
      "upstream_host": "blog.w4nn4d13.in",
      "mirror_host": "blog-w4nn4d13.0d4y.dev",
      "description": "One sentence about the site.",
      "status": "active",
      "added": "2026-12-20",
      "sync": { "schedule": "0 */6 * * *", "sitemap": "/sitemap.xml" },
      "allow": ["/"],
      "deny": []
    }
    ```

2. Run `python scripts/render_landing.py`, then commit and push to `main`.
3. Make sure a proxied `AAAA` record `blog-w4nn4d13` with value `100::` exists in the `0d4y.dev` DNS zone. Without it the hostname does not reach the Worker.

A push to `main` redeploys the Worker (the registry is bundled into it) and rebuilds the site, which crawls the new site and publishes it. The scheduled run (every 6 hours) keeps every mirror fresh.

`status` can be `planned`: the site is listed without a link and the Worker answers 404 until you switch it to `active`.
