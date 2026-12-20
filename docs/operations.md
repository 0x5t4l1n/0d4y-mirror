---
description: Workflows, free-tier setup, secrets and local checks for the 0d4y.dev mirrors.
---

# Operations

## Workflows (`.github/workflows/`)

| Workflow | Runs | Does |
| --- | --- | --- |
| `ci.yml` | every push and pull request | Registry, routes, CNAME and isolation checks, tests, Worker bundle dry run. Deploys nothing. |
| `site.yml` | push to `main`, every 6 hours, on demand | Crawls active mirrors, builds the landing page, these docs and the status page, deploys GitHub Pages. |
| `deploy-worker.yml` | on demand | Deploys the single Worker `0d4y-mirror`. |

## Free tier only

- GitHub Pages and Actions on a public repository.
- Cloudflare Workers on the free plan, plus one KV namespace for takedowns.
- No R2 and nothing that needs a payment method. Snapshots are plain files in the Pages site.

## Secrets

`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are repository secrets, used only by `deploy-worker.yml`. The token can write Workers scripts, KV and
Workers routes for the `0d4y.dev` zone. Revoke it in the Cloudflare dashboard if it is no longer needed.

## Local checks

```
node scripts/validate.mjs
node --test tests/*.mjs
python -I -m unittest discover -s tests -p "test_landing.py"
node scripts/sync-mirrors.mjs --out dist
node scripts/dev-preview.mjs
```
