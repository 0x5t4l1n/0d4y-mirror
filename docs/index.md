---
description: Overview of the 0d4y.dev read-only mirrors and where to find the landing page, status page and source.
---

# 0d4y.dev mirrors

0d4y.dev hosts read-only copies of the sites that run on `w4nn4d13.in`. Every copy points back to the original with a canonical link, so the
upstream site stays the source and search engines are told so.

| What | Where |
| --- | --- |
| Landing page and mirror list | <https://0d4y.dev/> |
| Policies and removal requests | <https://0d4y.dev/policies/> and <https://0d4y.dev/removal/> |
| Status of every mirror | <https://0d4y.dev/status/> |
| This documentation | <https://docs.w4nn4d13.in/> (also at <https://0d4y.dev/docs/>) |
| RSS and JSON feeds | <https://0d4y.dev/feed.xml> and <https://0d4y.dev/feed.json> |
| Source, workflows and registry | <https://github.com/0x5t4l1n/0d4y-mirror> |

## In one paragraph

A scheduled GitHub Actions run crawls each upstream site, writes the pages and a hashed manifest into this repository's GitHub Pages site, and a
Cloudflare Worker answers each mirror hostname from those files. One repository, one Pages site, nothing that costs money.

## Where to go next

- New to the layout: [How it works](ARCHITECTURE.md)
- Every mirror URL: [Mirror list](mirror-list.md)
- Adding a site: [Mirror hosts and the registry](mirrors.md)
- Safety limits: [Guardrails](guardrails.md)
- Asking for a page to be removed: [Removals and takedowns](takedowns.md)
