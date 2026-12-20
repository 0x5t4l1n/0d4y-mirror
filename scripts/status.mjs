#!/usr/bin/env node
// Checks every active mirror and its upstream, then writes status/index.html and status/status.json.
// Usage: node scripts/status.mjs --out site/status
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export async function probe(url, { timeoutMs = 15000, fetchImpl = fetch } = {}) {
  const started = Date.now();
  try {
    const res = await fetchImpl(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "0d4y-status-check" } });
    await res.arrayBuffer();
    return { ok: res.status >= 200 && res.status < 400, status: res.status, ms: Date.now() - started };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - started, error: String(e.name || e).slice(0, 40) };
  }
}

export function verdict(mirror, upstream) {
  if (mirror.ok && upstream.ok) return "Up";
  if (mirror.ok) return "Mirror up, upstream down";
  return "Down";
}

export async function collect(registry, opts = {}) {
  const active = registry.mirrors.filter((m) => m.status === "active");
  const rows = [];
  let i = 0;
  const worker = async () => {
    while (i < active.length) {
      const m = active[i++];
      const [mirror, upstream] = await Promise.all([probe(`https://${m.mirror_host}/`, opts), probe(`https://${m.upstream_host}/`, opts)]);
      rows.push({ name: m.name, mirror_host: m.mirror_host, upstream_host: m.upstream_host, mirror, upstream, verdict: verdict(mirror, upstream) });
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  rows.sort((a, b) => active.findIndex((m) => m.name === a.name) - active.findIndex((m) => m.name === b.name));
  return rows;
}

export function render(rows, checkedAt) {
  const up = rows.filter((r) => r.verdict === "Up").length;
  const down = rows.filter((r) => r.verdict === "Down").length;
  const headline = down === 0 ? (up === rows.length ? "All mirrors are up" : "Mirrors are up, some upstreams are down") : `${down} mirror${down === 1 ? " is" : "s are"} down`;
  const body = rows.map((r) => `<tr><th scope="row"><a href="https://${esc(r.mirror_host)}/">${esc(r.mirror_host)}</a></th>
<td class="${r.verdict === "Down" ? "bad" : r.verdict === "Up" ? "good" : "warn"}">${esc(r.verdict)}</td>
<td>${r.mirror.status || "no answer"} in ${r.mirror.ms} ms</td>
<td><a href="https://${esc(r.upstream_host)}/">${esc(r.upstream_host)}</a>: ${r.upstream.status || "no answer"}</td></tr>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Status: 0d4y.dev mirrors</title>
<meta name="description" content="Live check of every 0d4y.dev mirror and its upstream site.">
<link rel="canonical" href="https://0d4y.dev/status/">
<style>
:root{color-scheme:dark}
body{margin:0;background:#0e1117;color:#efe6cf;font:1.05rem/1.6 Georgia,"Times New Roman",serif}
main{max-width:62rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
a{color:#86d4c4}
a:focus-visible{outline:2px solid #86d4c4;outline-offset:3px}
h1{font-size:2rem;margin:.25rem 0 .5rem}
.meta{color:#d9c9a3;margin:0 0 1.75rem}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;min-width:42rem}
th,td{text-align:left;padding:.55rem .75rem;border-bottom:1px solid rgba(217,201,163,.25);vertical-align:top}
thead th{color:#d9c9a3;font-weight:600}
.good{color:#86d4c4}.warn{color:#e6c97a}.bad{color:#f19a8e}
footer{margin-top:2rem;color:#d9c9a3}
</style>
</head>
<body>
<main>
<p><a href="https://0d4y.dev/">0d4y.dev</a></p>
<h1>${esc(headline)}</h1>
<p class="meta">Checked ${esc(checkedAt)} by GitHub Actions. This is a point-in-time check, not a continuous monitor. ${up} of ${rows.length} fully up.</p>
<div class="wrap">
<table>
<thead><tr><th scope="col">Mirror</th><th scope="col">State</th><th scope="col">Mirror answer</th><th scope="col">Upstream</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
</div>
<footer>Machine readable: <a href="status.json">status.json</a>. How the mirrors work: <a href="https://docs.w4nn4d13.in/">documentation</a>.</footer>
</main>
</body>
</html>
`;
}

async function main() {
  const args = process.argv.slice(2);
  const out = args[args.indexOf("--out") + 1] || "status";
  const registry = JSON.parse(await readFile(join(ROOT, "config", "mirrors.json"), "utf8"));
  const rows = await collect(registry);
  const checkedAt = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "index.html"), render(rows, checkedAt));
  await writeFile(join(out, "status.json"), JSON.stringify({ checked_at: checkedAt, mirrors: rows }, null, 2) + "\n");
  console.log(`status: ${rows.filter((r) => r.verdict === "Up").length}/${rows.length} up, ${rows.filter((r) => r.verdict === "Down").length} down`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
