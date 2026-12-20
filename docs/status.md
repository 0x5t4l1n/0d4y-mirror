---
description: Where to see the live state of every mirror and how the status page is produced.
---

# Status

The live status page is <https://0d4y.dev/status/>. It is rebuilt on every `site.yml` run (every 6 hours and on each push).

For every active mirror it shows whether the mirror answered, how long it took, and whether the upstream site answered. A mirror that answers while its
upstream is down is still served from the last good snapshot.

The page is a point-in-time check made by GitHub Actions, not a continuous monitor.
