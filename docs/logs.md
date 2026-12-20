---
description: The structured request logs and sync run logs, and what they contain.
---

# Logs

## Per request (Workers Logs)

One JSON line per request, no raw IP address:

```json
{"timestamp":"…","request_id":"…","mirror_host":"w4nn4d13.0d4y.dev","upstream_host":"w4nn4d13.in",
 "path":"/about/","method":"GET","status":200,"cache_status":"MISS","content_hash":"…","latency_ms":12,
 "reason":"served","ip_hash":"…","country":"IN"}
```

`ip_hash` is a short SHA-256 of the address, the day and a secret salt, so it cannot be reversed and changes daily.

## Per sync run

Each run writes `dist/logs/YYYY-MM-DD/<mirror_host>.jsonl` with the page and file counts, warnings, errors, whether anything changed and the duration.
The workflow keeps these as the `sync-logs` artifact for 30 days. Each mirror also publishes `mirror-manifest.json` with a SHA-256 for every file.
