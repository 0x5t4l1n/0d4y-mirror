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
  const body = rows.map((r) => `<tr><th scope="row"><a href="${r.mirror.ok ? `https://${esc(r.mirror_host)}/` : `/copies/${esc(r.mirror_host)}/`}">${esc(r.mirror_host)}</a></th>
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
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style>
@font-face{font-family:"Dela Gothic One";src:url(/fonts/dela-gothic-one-latin.woff2) format("woff2");font-display:swap}
@font-face{font-family:Onest;src:url(/fonts/onest-latin.woff2) format("woff2");font-weight:100 900;font-display:swap}
*{box-sizing:border-box}
body{margin:0;background:#f2ede3;color:#101114;font:1.0625rem/1.6 Onest,system-ui,sans-serif}
header,footer{padding:0 clamp(18px,4vw,72px);background:#101114;color:#f2ede3}
header{display:flex;flex-wrap:wrap;align-items:center;gap:0 28px;min-height:68px;font-weight:550}
footer{padding-block:48px}
main{padding:72px clamp(18px,4vw,72px) 96px}
a{color:inherit;text-underline-offset:.2em}
header a,footer a{display:inline-flex;align-items:center;min-height:44px;text-decoration:none}
footer a{text-decoration:underline}
a:hover{text-decoration:underline;text-decoration-thickness:3px}
a:focus-visible,.wrap:focus-visible{outline:3px solid currentColor;outline-offset:4px}
.brand{margin-right:auto;font:1.3rem/1 "Dela Gothic One","Arial Black",sans-serif}
h1{margin:0 0 28px;font:400 clamp(2.5rem,8vw,7.4rem)/1.05 "Dela Gothic One","Arial Black",sans-serif;letter-spacing:-.02em}
.meta{max-width:46ch;margin:0 0 48px;font-size:1.3rem;line-height:1.35;font-weight:550}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;min-width:46rem}
th,td{padding:14px 12px;border-top:2px solid #101114;text-align:left;vertical-align:top}
tbody tr:last-child>*{border-bottom:2px solid #101114}
tbody tr:hover{background:#e9b44c}
.good,.warn,.bad{font-weight:650}
.bad{color:#b32d06}tr:hover .bad{color:#101114}
</style>
</head>
<body>
<header><a class="brand" href="/">0d4y.dev</a><a href="/tools/">Tools</a><a href="/mirror/">Mirror</a><a href="/policies/">Policies</a></header>
<main>
<h1>${esc(headline)}</h1>
<p class="meta">Checked ${esc(checkedAt)} by GitHub Actions. This is a point-in-time check, not a continuous monitor. ${up} of ${rows.length} fully up.${down ? " The names of the mirrors that are down open the stored copies." : ""}</p>
<div class="wrap" tabindex="0" role="region" aria-label="Mirror status table">
<table>
<thead><tr><th scope="col">Mirror</th><th scope="col">State</th><th scope="col">Mirror answer</th><th scope="col">Upstream</th></tr></thead>
<tbody>
${body}
</tbody>
</table>
</div>
</main>
<footer>Machine readable: <a href="status.json">status.json</a>. How the mirrors work: <a href="/docs/">documentation</a>.</footer>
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
