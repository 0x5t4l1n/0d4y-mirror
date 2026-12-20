---
description: How a page is removed from every mirror and how to request it.
---

# Removals and takedowns

Anyone can ask for a mirrored page to be removed using the form at <https://0d4y.dev/removal/> (it opens a mail to `support@0d4y.dev`).

## How a removal is applied

1. Add an entry to `config/suppressions.json`:

    ```json
    { "host": "blog.w4nn4d13.in", "path": "/old-post/", "status": 410, "reason": "owner request", "date": "2026-12-20" }
    ```

    A path ending in `/*` covers everything below it. `"path": "/*"` covers the whole host.

2. Push to `main`. The crawler skips suppressed paths, so they stay out of every later snapshot, and the entry is written to the KV takedown list the Worker checks first.
3. The Worker returns `410 Gone` (or `404` if `status` is 404) for that address, before any cache is used.

The upstream site is never edited. Removing something from the original site does not need a takedown here: the next crawl drops the page.
