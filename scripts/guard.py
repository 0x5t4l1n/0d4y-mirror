#!/usr/bin/env python3
"""Pre-deploy isolation check. Exits 1 if anything could make this mirror touch app.0d4y.dev.

Checks:
  1. No file in the artifact directory (default _site) mentions app.0d4y.dev.
  2. No deploy config (workflows, CNAME, scripts other than this one, root files) mentions it.
  3. CNAME is exactly the mirror host w4nn4d13.0d4y.dev, nothing else.
  4. The workflow deploys one artifact to Pages and contains no wrangler/worker/DNS/zone commands.
Docs and tests may name the host to explain the rule; they are not deploy config.
"""
import os, re, sys

MIRROR_HOST = "w4nn4d13.0d4y.dev"
FORBIDDEN = re.compile(r"app\.0d4y\.dev", re.I)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG_ALLOW = {os.path.join("scripts", "guard.py"), os.path.join("docs", "HOSTING.md"), os.path.join("tests", "test_mirror.py")}
SKIP_DIRS = {".git", "_site", "__pycache__", "node_modules"}
DANGEROUS = re.compile(r"\b(wrangler|cloudflare/wrangler-action|api\.cloudflare\.com|dns_records|CLOUDFLARE_API_TOKEN|workers/scripts)\b", re.I)


def scan(base, label, skip_dirs=()):
    bad = []
    for d, dirs, names in os.walk(base):
        dirs[:] = [x for x in dirs if x not in skip_dirs]
        for n in names:
            p = os.path.join(d, n)
            rel = os.path.relpath(p, ROOT if label == "config" else base)
            if label == "config" and rel in CONFIG_ALLOW:
                continue
            try:
                text = open(p, "rb").read().decode("utf-8", "ignore")
            except OSError:
                continue
            if FORBIDDEN.search(text):
                bad.append(f"{label}: {rel} references app.0d4y.dev")
    return bad


def main():
    artifact = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "_site"))
    errors = []
    if not os.path.isdir(artifact):
        errors.append(f"artifact directory missing: {artifact}")
    else:
        errors += scan(artifact, "artifact")
        cname = os.path.join(artifact, "CNAME")
        if not os.path.exists(cname) or open(cname).read().strip() != MIRROR_HOST:
            errors.append(f"artifact CNAME must be exactly {MIRROR_HOST}")
    errors += scan(ROOT, "config", SKIP_DIRS)
    wf = os.path.join(ROOT, ".github", "workflows")
    for n in sorted(os.listdir(wf)) if os.path.isdir(wf) else []:
        if DANGEROUS.search(open(os.path.join(wf, n), encoding="utf-8").read()):
            errors.append(f"workflow {n} contains a Cloudflare/DNS/worker command; the mirror deploys only to GitHub Pages")
    if errors:
        print("ISOLATION CHECK FAILED", *errors, sep="\n  ")
        sys.exit(1)
    print("isolation check passed: nothing references app.0d4y.dev, CNAME is w4nn4d13.0d4y.dev, no DNS/worker commands")


if __name__ == "__main__":
    main()
