---
description: The limits the Worker and crawler enforce: paths, methods, queries, file types, canonical links and takedowns.
---

# Guardrails

Enforced by the Worker (every request) and the crawler (every run).

| Guard | Behaviour |
| --- | --- |
| Unknown or planned host | 404. Only hosts in the registry with `status: active` are served. |
| Methods | `GET` and `HEAD` only, 405 for everything else. |
| Paths | Decoded and checked. Traversal, control characters and paths over 512 characters get 400. |
| Private and auth paths | `/admin`, `/api`, `/login`, `/logout`, `/account`, `/auth`, `/oauth`, `/private`, `/wp-admin`, `/.git`, `/.env`, `/cdn-cgi` and every dotfile return 404, and the crawler never fetches them. |
| Query loops | More than 4 parameters, a repeated parameter, or a query over 200 characters gets 400. |
| File types | Allow-list (HTML, CSS, JS, JSON, XML, text, common images, fonts, PDF). Anything else gets 415. |
| Canonical link | Every HTML page is served with `<link rel="canonical" href="https://<upstream-host><path>">` and a matching `Link` header. Any canonical in the snapshot is replaced. |
| Takedowns | Checked before the cache. See [Removals and takedowns](takedowns.md). |
| Crawler | Timeouts, 3 tries with exponential backoff and jitter, a page cap, a file size cap, same-host only. It refuses to publish an empty mirror or one that lost more than 10% of its pages. |
| Other projects | Other hosts under 0d4y.dev are never mirror targets. CI fails if a Worker route, registry entry or workflow could touch anything but the mirror hosts. |
