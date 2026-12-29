#!/usr/bin/env node
// Crawl each active mirror's upstream site into dist/snapshots/<mirror_host>/..., write one mirror-manifest.json and one
// daily log line per host, and (with --publish) upload only what changed to R2, push the takedown list to KV and append the
// log line to R2 under logs/YYYY-MM-DD/<mirror_host>.jsonl. Node 20+, no dependencies.
//
//   node scripts/sync-mirrors.mjs [--host <mirror_host>]... [--out dist] [--publish] [--force] [--previous-dir <dir>]
//
// --publish needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (R2 edit + Workers KV edit), R2_BUCKET and KV_NAMESPACE_ID.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile, appendFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { enforceCanonical, pathAllowed, suppressionKeys, ALLOWED_TYPES } from "../worker/src/lib.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const UA = "0d4y-mirror-sync/2.0 (+https://0d4y.dev/policies/)";
const ASSET_EXT = "(?:css|js|mjs|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|xml|txt|webmanifest|pdf)";
const SKIP_PATHS = new Set(["/robots.txt"]);
const SKIP_RE = /^\/(sitemap[^/]*\.xml)$/;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchRetry(url, { timeout = 15000, retries = 3, maxBytes = 5242880, expectHost } = {}) {
  let last;
  for (let n = 0; n < retries; n++) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeout);
      const res = await fetch(url, { signal: ctl.signal, headers: { "user-agent": UA, "accept-encoding": "identity" }, redirect: "follow" });
      clearTimeout(timer);
      if (expectHost && new URL(res.url).hostname !== expectHost) return { status: 0, error: `redirected off host to ${new URL(res.url).hostname}` };
      if (res.status === 429 || res.status >= 500) { last = new Error(`HTTP ${res.status}`); }
      else {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > maxBytes) return { status: 0, error: `larger than ${maxBytes} bytes` };
        return { status: res.status, data: buf, type: res.headers.get("content-type") || "" };
      }
    } catch (e) { last = e; }
    await sleep(500 * 2 ** n + Math.random() * 250); // exponential backoff with jitter
  }
  return { status: 0, error: String(last) };
}

export function localPath(upstreamHost, url) {
  const u = new URL(url, `https://${upstreamHost}/`);
  if (u.hostname !== upstreamHost) return null;
  try { return decodeURIComponent(u.pathname) || "/"; } catch { return null; }
}

export function refsFrom(path, type, data) {
  const text = data.toString("utf8");
  const out = new Set();
  if (/html/i.test(type) || path.endsWith("/")) {
    const add = (ref) => {
      const u = ref.trim().split(/[?#]/)[0];
      if (u && !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u) && URL.canParse(u, `https://x${encodeURI(path)}`)) out.add(new URL(u, `https://x${encodeURI(path)}`).pathname);
    };
    for (const m of text.matchAll(/\s(?:href|src|data-src|poster)=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) add(m[1] ?? m[2] ?? m[3]);
    for (const m of text.matchAll(/\ssrcset=["']([^"']+)/g)) for (const p of m[1].split(",")) add(p.trim().split(/\s+/)[0]);
    // MkDocs names its search worker and index only in this JSON block.
    const mkdocs = text.match(/<script id="__config"[^>]*>([^<]*)</);
    if (mkdocs) try { const c = JSON.parse(mkdocs[1]); add(c.search); add(`${c.base}/search/search_index.json`); } catch { /* not the expected shape: nothing to add */ }
    for (const m of text.matchAll(new RegExp(`["'](/_[A-Za-z0-9_./-]+\\.${ASSET_EXT})["']`, "g"))) out.add(m[1]);
  } else if (path.endsWith(".css")) {
    for (const m of text.matchAll(/url\(\s*["']?([^)"']+)/g)) { const u = m[1]; if (!/^(data:|https?:|\/\/|#)/.test(u)) out.add(new URL(u.split("?")[0].split("#")[0], `https://x${path}`).pathname); }
  } else if (/\.m?js$/.test(path)) {
    for (const m of text.matchAll(new RegExp(`(["'\`])(\\.{0,2}/[A-Za-z0-9_./-]+\\.${ASSET_EXT})\\1`, "g"))) out.add(m[2].startsWith("/") ? m[2] : new URL(m[2], `https://x${path}`).pathname);
    // fetch("data/repo.json") is relative to the page, and the pages that do this sit at the root.
    for (const m of text.matchAll(/(["'`])([A-Za-z0-9_-][A-Za-z0-9_./-]*\.json)\1/g)) out.add(`/${m[2]}`);
  }
  const decoded = [...out].map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  return new Set(decoded.filter((p) => p.startsWith("/") && !p.startsWith("//") && !p.startsWith("/cdn-cgi/") && !SKIP_PATHS.has(p) && !SKIP_RE.test(p)));
}

const cfDecode = (hex) => { const k = parseInt(hex.slice(0, 2), 16); let s = ""; for (let i = 2; i < hex.length; i += 2) s += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ k); return s; };
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Remove what only works behind the upstream's own Cloudflare proxy: the analytics beacon, and e-mail obfuscation (decoded as Cloudflare's script does). */
export function cleanCloudflare(html) {
  html = html.replace(/<script[^>]*static\.cloudflareinsights\.com[^>]*><\/script>/gi, "").replace(/<script[^>]*\/cdn-cgi\/scripts\/[^>]*><\/script>/gi, "");
  html = html.replace(/<a[^>]*class="__cf_email__"[^>]*data-cfemail="([0-9a-f]+)"[^>]*>[\s\S]*?<\/a>/gi, (_, h) => esc(cfDecode(h)));
  html = html.replace(/<a[^>]*data-cfemail="([0-9a-f]+)"[^>]*class="__cf_email__"[^>]*>[\s\S]*?<\/a>/gi, (_, h) => esc(cfDecode(h)));
  html = html.replace(/<span[^>]*class="__cf_email__"[^>]*data-cfemail="([0-9a-f]+)"[^>]*>[\s\S]*?<\/span>/gi, (_, h) => esc(cfDecode(h)));
  return html.replace(/href="\/cdn-cgi\/l\/email-protection#([0-9a-f]+)"/gi, (_, h) => `href="mailto:${cfDecode(h)}"`);
}

export function injectBadge(html, badgeHtml) {
  if (html.includes("mirror-badge")) return html;
  const css = '<link rel="stylesheet" href="/__mirror/mirror-badge.css">', js = '<script src="/__mirror/mirror-badge.js" defer></script>';
  html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, css + "</head>") : css + html;
  html = /<body[^>]*>/i.test(html) ? html.replace(/(<body[^>]*>)/i, (m) => m + badgeHtml) : badgeHtml + html;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, js + "</body>") : html + js;
}

async function sitemapPaths(mirror, opts) {
  const base = `https://${mirror.upstream_host}`;
  const loc = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  const first = await fetchRetry(base + (mirror.sync?.sitemap || "/sitemap.xml"), { ...opts, expectHost: mirror.upstream_host });
  if (first.status !== 200) return { paths: [], note: `sitemap returned ${first.status || first.error}` };
  const xml = first.data.toString("utf8");
  let urls = [];
  if (/<sitemapindex/i.test(xml)) {
    for (const child of loc(xml)) {
      const r = await fetchRetry(child, { ...opts, expectHost: mirror.upstream_host });
      if (r.status === 200) urls.push(...loc(r.data.toString("utf8")));
    }
  } else urls = loc(xml);
  return { paths: [...new Set(urls.map((u) => localPath(mirror.upstream_host, u)).filter(Boolean))] };
}

export function fileFor(path) { return path.endsWith("/") ? path.slice(1) + "index.html" : path.slice(1); }

export async function syncMirror(mirror, registry, suppressed, { out, previous, badgeFiles, trigger }) {
  const started = Date.now();
  const d = registry.defaults || {};
  const opts = { timeout: d.fetch_timeout_ms, retries: d.retries, maxBytes: d.max_file_bytes };
  const suppressedKeys = new Set(suppressed.filter((s) => s.host === mirror.upstream_host).map((s) => `deny:${s.host}${s.path}`));
  const isSuppressed = (p) => suppressionKeys(mirror.upstream_host, p).some((k) => suppressedKeys.has(k));
  const ok = (p) => pathAllowed(registry, mirror, p) && !isSuppressed(p) && !SKIP_PATHS.has(p) && !SKIP_RE.test(p);
  const warnings = [];
  let denied = 0, suppressedCount = 0;

  const { paths, note } = await sitemapPaths(mirror, opts);
  if (note) warnings.push(note);
  // Only these count as failed pages below: a dead link on a page is the upstream's mistake, not a failed crawl.
  const listed = new Set(["/", ...paths]);
  let todo = listed;
  const seen = new Set(), files = new Map(), pageProblems = [];
  const maxPages = mirror.max_pages || d.max_pages || 800;
  let pages = 0;
  while (todo.size) {
    const batch = [...todo].filter((p) => !seen.has(p)).sort();
    todo = new Set();
    for (const p of batch) seen.add(p);
    const results = [];
    for (let i = 0; i < batch.length; i += 8) results.push(...await Promise.all(batch.slice(i, i + 8).map(async (p) => {
      if (isSuppressed(p)) { suppressedCount++; return null; }
      if (!ok(p)) { denied++; return null; }
      if (files.size >= maxPages * 4 || (p.endsWith("/") && pages >= maxPages)) { warnings.push(`limit reached, skipped ${p}`); return null; }
      return [p, await fetchRetry(`https://${mirror.upstream_host}${encodeURI(p)}`, { ...opts, expectHost: mirror.upstream_host })];
    })));
    for (const r of results) {
      if (!r) continue;
      const [p, res] = r;
      if (res.status !== 200) { (listed.has(p) ? pageProblems : warnings).push(`${res.status || res.error} ${p}`); continue; }
      if (!ALLOWED_TYPES.test(res.type || "application/octet-stream")) { warnings.push(`skipped type ${res.type} ${p}`); continue; }
      const isHtml = /html/i.test(res.type);
      if (isHtml) pages++;
      files.set(fileFor(p), { data: res.data, isHtml, path: p, type: res.type });
      for (const ref of refsFrom(p, res.type, res.data)) if (!seen.has(ref)) todo.add(ref);
    }
  }
  // "/docs" and "/docs/" can both be linked. A file and a folder cannot share a name, and hosts redirect the first to the second.
  for (const rel of [...files.keys()]) if ([...files.keys()].some((other) => other.startsWith(`${rel}/`))) files.delete(rel);
  if (!pages) throw new Error(`${mirror.upstream_host}: no pages fetched, refusing to publish an empty mirror`);
  const wanted = paths.filter((p) => p.endsWith("/") || /\.html?$/.test(p)).length || 1;
  if (pageProblems.length > Math.max(3, wanted * 0.1)) throw new Error(`${mirror.upstream_host}: ${pageProblems.length} pages failed (${pageProblems.slice(0, 5).join(", ")}), refusing to publish`);
  warnings.push(...pageProblems);

  const dir = join(out, "snapshots", mirror.mirror_host);
  await rm(dir, { recursive: true, force: true });
  const badge = badgeFiles.html.replaceAll("{{UPSTREAM_HOST}}", mirror.upstream_host).replaceAll("{{UPSTREAM_URL}}", `https://${mirror.upstream_host}/`);
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const final = new Map();
  for (const [rel, f] of files) {
    let data = f.data, type = f.type;
    if (f.isHtml) {
      let h = cleanCloudflare(data.toString("utf8"));
      h = enforceCanonical(h, mirror.upstream_host, f.path);
      h = injectBadge(h, badge.replace("<!--SYNC:STATUS-->", `IN SYNC | ${now.replace("T", " ").slice(0, -4)} UTC`));
      data = Buffer.from(h); type = "text/html; charset=utf-8";
    }
    final.set(rel, { data, type });
  }
  final.set("__mirror/mirror-badge.css", { data: badgeFiles.css, type: "text/css; charset=utf-8" });
  final.set("__mirror/mirror-badge.js", { data: badgeFiles.js, type: "text/javascript; charset=utf-8" });

  const hashes = Object.fromEntries([...final].map(([k, v]) => [k, sha(v.data)]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const contentSha = sha(Object.entries(hashes).map(([k, v]) => `${k} ${v}`).join("\n"));
  const prevFiles = previous?.files || {};
  const added = Object.keys(hashes).filter((k) => !(k in prevFiles));
  const removed = Object.keys(prevFiles).filter((k) => !(k in hashes));
  const modified = Object.keys(hashes).filter((k) => k in prevFiles && prevFiles[k] !== hashes[k]);
  const manifest = {
    schema_version: 2,
    mirror: { host: mirror.mirror_host, url: `https://${mirror.mirror_host}/` },
    upstream: { host: mirror.upstream_host, url: `https://${mirror.upstream_host}/`, canonical: `https://${mirror.upstream_host}/`, sitemap: `https://${mirror.upstream_host}${mirror.sync?.sitemap || "/sitemap.xml"}` },
    synced_at: now,
    trigger,
    mirror_commit: process.env.GITHUB_SHA || null,
    build_run: process.env.MIRROR_RUN_URL || null,
    content_sha256: contentSha,
    stats: { pages, files: final.size + 1, warnings: warnings.length, denied_paths: denied, suppressed_paths: suppressedCount },
    changed_paths: { added: added.slice(0, 500), modified: modified.slice(0, 500), removed: removed.slice(0, 500), counts: { added: added.length, modified: modified.length, removed: removed.length } },
    warnings: warnings.slice(0, 100),
    files: hashes,
  };
  final.set("mirror-manifest.json", { data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n"), type: "application/json" });
  for (const [rel, f] of final) { const dest = join(dir, rel); await mkdir(dirname(dest), { recursive: true }); await writeFile(dest, f.data); }

  const summary = { timestamp: now, mirror_host: mirror.mirror_host, upstream_host: mirror.upstream_host, trigger, pages, files: final.size, warnings: warnings.length,
    errors: pageProblems.length, suppressed_paths: suppressedCount, content_sha256: contentSha, changed: manifest.changed_paths.counts, duration_ms: Date.now() - started };
  const logDir = join(out, "logs", now.slice(0, 10));
  await mkdir(logDir, { recursive: true });
  await appendFile(join(logDir, `${mirror.mirror_host}.jsonl`), JSON.stringify(summary) + "\n");
  return { manifest, final, added, modified, removed, summary, changed: added.length + modified.length + removed.length > 0 };
}

// ---- publishing (Cloudflare REST API; only keys under <mirror_host>/ of a registered mirror, plus logs/ and KV deny: keys) ----
function cfApi(path, init = {}) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}`;
  return fetch(base + path, { ...init, headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, ...(init.headers || {}) } });
}
const objPath = (bucket, key) => `/r2/buckets/${bucket}/objects/${encodeURIComponent(key)}`;

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await fn(queue.shift()); }));
}

export async function publish(mirror, result, suppressed, outDir) {
  const bucket = process.env.R2_BUCKET || "0d4y-mirror-snapshots";
  for (const need of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) if (!process.env[need]) throw new Error(`--publish needs ${need}`);
  const prefix = mirror.mirror_host + "/";
  const upload = [...result.added, ...result.modified, "mirror-manifest.json"];
  await pool(upload, 8, async (rel) => {
    const f = result.final.get(rel);
    const res = await cfApi(objPath(bucket, prefix + rel), { method: "PUT", headers: { "content-type": f.type }, body: f.data });
    if (!res.ok) throw new Error(`R2 upload ${prefix + rel} failed: ${res.status}`);
  });
  await pool(result.removed, 8, async (rel) => { await cfApi(objPath(bucket, prefix + rel), { method: "DELETE" }); });

  // Daily log: append this run's line to logs/YYYY-MM-DD/<host>.jsonl
  const day = result.summary.timestamp.slice(0, 10), logKey = `logs/${day}/${mirror.mirror_host}.jsonl`;
  const existing = await cfApi(objPath(bucket, logKey));
  const line = JSON.stringify(result.summary) + "\n";
  await cfApi(objPath(bucket, logKey), { method: "PUT", headers: { "content-type": "application/x-ndjson" }, body: (existing.ok ? await existing.text() : "") + line });

  if (process.env.KV_NAMESPACE_ID) {
    const pairs = suppressed.map((s) => ({ key: `deny:${s.host}${s.path}`, value: JSON.stringify({ status: s.status || 410, reason: s.reason || "" }) }));
    if (pairs.length) await cfApi(`/storage/kv/namespaces/${process.env.KV_NAMESPACE_ID}/bulk`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(pairs) });
  }
  return { uploaded: upload.length, deleted: result.removed.length };
}

async function loadPrevious(mirror, previousDir) {
  try {
    if (previousDir) return JSON.parse(await readFile(join(previousDir, mirror.mirror_host, "mirror-manifest.json"), "utf8"));
    const r = await fetch(`https://${mirror.mirror_host}/mirror-manifest.json`, { headers: { "user-agent": UA } });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

async function main() {
  const args = process.argv.slice(2);
  const val = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
  const out = resolve(val("--out")[0] || join(ROOT, "dist"));
  const hosts = val("--host");
  const registry = JSON.parse(await readFile(join(ROOT, "config", "mirrors.json"), "utf8"));
  const suppressed = JSON.parse(await readFile(join(ROOT, "config", "suppressions.json"), "utf8")).suppressions;
  const badgeFiles = { html: await readFile(join(ROOT, "worker/badge/mirror-badge.html"), "utf8"), css: await readFile(join(ROOT, "worker/badge/mirror-badge.css")), js: await readFile(join(ROOT, "worker/badge/mirror-badge.js")) };
  const targets = registry.mirrors.filter((m) => m.status === "active" && (!hosts.length || hosts.includes(m.mirror_host)));
  if (!targets.length) { console.log("no active mirrors selected"); return; }
  let anyChanged = false, failed = false;
  for (const mirror of targets) {
    try {
      const previous = await loadPrevious(mirror, val("--previous-dir")[0]);
      const result = await syncMirror(mirror, registry, suppressed, { out, previous, badgeFiles, trigger: process.env.MIRROR_TRIGGER || "manual" });
      const force = args.includes("--force");
      console.log(`${mirror.mirror_host}: pages=${result.summary.pages} files=${result.summary.files} warnings=${result.summary.warnings} changed=${result.changed}`);
      anyChanged ||= result.changed;
      const age = previous?.synced_at ? (Date.now() - Date.parse(previous.synced_at)) / 36e5 : Infinity;
      if (args.includes("--publish") && (result.changed || force || age >= 24)) console.log(`${mirror.mirror_host}: published`, await publish(mirror, result, suppressed, out));
    } catch (e) { failed = true; console.error(`::error::${mirror.mirror_host}: ${e.message}`); }
  }
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${anyChanged}\n`);
  if (failed) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
