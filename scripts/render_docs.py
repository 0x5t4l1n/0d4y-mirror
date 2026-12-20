#!/usr/bin/env python3
"""Writes docs/mirror-list.md from config/mirrors.json so the documentation always lists every mirror URL.
Usage: python -I scripts/render_docs.py [--check]"""
import json, sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "docs" / "mirror-list.md"


def build() -> str:
    reg = json.loads((REPO / "config" / "mirrors.json").read_text(encoding="utf-8"))
    active = [m for m in reg["mirrors"] if m["status"] == "active"]
    planned = [m for m in reg["mirrors"] if m["status"] != "active"]
    lines = [
        "---",
        "description: Every active 0d4y.dev mirror with its mirror URL and the original site it copies.",
        "---",
        "",
        "# Mirror list",
        "",
        f"Generated from `config/mirrors.json` (updated {reg['updated']}). Each mirror is a read-only copy; the original site stays the source.",
        "",
        "| Mirror | Original | What it is |",
        "| --- | --- | --- |",
    ]
    for m in active:
        lines.append(f"| <https://{m['mirror_host']}/> | <https://{m['upstream_host']}/> | {m['description']} |")
    if planned:
        lines += ["", "## Planned", "", "Listed but not live yet:", ""]
        lines += [f"- `{m['mirror_host']}` for `{m['upstream_host']}`" for m in planned]
    lines += ["", f"{len(active)} active mirror{'s' if len(active) != 1 else ''}. Live state: <https://0d4y.dev/status/>.", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    text = build()
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print("docs/mirror-list.md is out of date: run python scripts/render_docs.py")
            sys.exit(1)
        print("mirror list is up to date")
    else:
        OUT.write_text(text, encoding="utf-8", newline="\n")
        print("wrote docs/mirror-list.md")
