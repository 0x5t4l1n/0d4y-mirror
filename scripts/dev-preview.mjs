#!/usr/bin/env node
// Local preview of the Worker: runs the real handler against ./dist/snapshots (a stand-in for R2) on http://127.0.0.1:8006/.
// Usage: node scripts/dev-preview.mjs [mirror_host] [port]. Takedown test: put key=value pairs in DENY, e.g. DENY="deny:w4nn4d13.in/about/=410".
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { handle } from "../worker/src/index.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const host = process.argv[2] || "w4nn4d13.0d4y.dev";
const port = Number(process.argv[3] || 8006);
const kv = Object.fromEntries((process.env.DENY || "").split(",").filter(Boolean).map((p) => p.split("=")).map(([k, v]) => [k, JSON.stringify({ status: Number(v) || 410 })]));
const MIME = { html: "text/html; charset=utf-8", css: "text/css", js: "text/javascript", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", webp: "image/webp", xml: "application/xml", txt: "text/plain", woff2: "font/woff2" };
const file = async (key) => { try { const p = join(ROOT, "dist/snapshots", key); const buf = await readFile(p); const ext = key.split(".").pop(); return { buf, type: MIME[ext] }; } catch { return null; } };
const wrap = async (key) => { const f = await file(key); if (!f) return null; return { httpMetadata: { contentType: f.type }, etag: "dev", httpEtag: '"dev"', customMetadata: {}, body: new Blob([f.buf]).stream(), text: async () => f.buf.toString("utf8") }; };
const env = { SNAPSHOTS: { get: wrap, head: async (k) => ((await file(k)) ? {} : null) }, SUPPRESSIONS: { get: async (k) => (k in kv ? kv[k] : null) } };

createServer(async (req, res) => {
  const r = new Request(`https://${host}${req.url}`, { method: req.method });
  const { response } = await handle(r, env, {});
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, "127.0.0.1", () => console.log(`Worker preview for ${host}: http://127.0.0.1:${port}/`));
