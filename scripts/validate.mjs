#!/usr/bin/env node
// CI guardrails for the whole repository. Exits 1 and lists every problem found.
//  - config/mirrors.json: unique hosts, the host-mapping rule, https upstreams, valid status, no app.0d4y.dev anywhere
//  - landing/CNAME is exactly 0d4y.dev
//  - worker/wrangler.toml: observability on, bindings declared, every route is a mirror host, no route can match app.0d4y.dev
//  - no file mentions app.0d4y.dev except the guard files that refuse it
//  - no workflow touches DNS, zones or any Worker other than this one
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = "app.0d4y.dev";
const ALLOW_APP = new Set(["scripts/validate.mjs", "scripts/check_landing.py", "tests/test_landing.py", "worker/wrangler.toml", "scripts/render_landing.py", "worker/src/index.js", "tests/test_worker.mjs", "tests/test_validate.mjs", "docs/ARCHITECTURE.md", "README.md"]);
const errors = [];
const err = (m) => errors.push(m);

export function mirrorHostFor(upstreamHost) {
  if (upstreamHost === "w4nn4d13.in") return "w4nn4d13.0d4y.dev";
  const m = /^([a-z0-9-]+)\.w4nn4d13\.in$/.exec(upstreamHost);
  return m ? `${m[1]}-w4nn4d13.0d4y.dev` : null;
}

/** Can a Workers route pattern (only * wildcards) match this hostname? */
export function routeMatchesHost(pattern, host) {
  const hostPart = pattern.split("/")[0];
  const re = new RegExp("^" + hostPart.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
  return re.test(host);
}

export function checkRegistry(reg) {
  const out = [];
  const seenMirror = new Set(), seenUp = new Set(), names = new Set();
  if (!Array.isArray(reg.mirrors) || !reg.mirrors.length) out.push("registry has no mirrors");
  for (const m of reg.mirrors || []) {
    const id = m.mirror_host || m.name || "?";
    for (const k of ["name", "upstream_host", "mirror_host", "description", "status", "added"]) if (!m[k]) out.push(`${id}: missing ${k}`);
    if (seenMirror.has(m.mirror_host)) out.push(`duplicate mirror_host ${m.mirror_host}`);
    if (seenUp.has(m.upstream_host)) out.push(`duplicate upstream_host ${m.upstream_host}`);
    if (names.has(m.name)) out.push(`duplicate name ${m.name}`);
    seenMirror.add(m.mirror_host); seenUp.add(m.upstream_host); names.add(m.name);
    if (m.mirror_host === APP || m.upstream_host === APP || /(^|\.)app\.0d4y\.dev$/.test(m.mirror_host || "")) out.push(`${id}: ${APP} can never be a mirror`);
    if (mirrorHostFor(m.upstream_host) !== m.mirror_host) out.push(`${id}: mirror_host must be ${mirrorHostFor(m.upstream_host)} for upstream ${m.upstream_host}`);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(m.upstream_host || "")) out.push(`${id}: bad upstream_host`);
    if (!["active", "planned"].includes(m.status)) out.push(`${id}: status must be active or planned`);
    for (const a of [...(m.allow || []), ...(m.deny || [])]) if (!String(a).startsWith("/")) out.push(`${id}: allow/deny entries must start with /: ${a}`);
  }
  return out;
}

export function checkWrangler(toml, registry) {
  const out = [];
  if (!/\[observability\][^[]*enabled\s*=\s*true/s.test(toml)) out.push("wrangler.toml: [observability] enabled = true is required (Workers Logs)");
  if (!/SNAPSHOT_ORIGIN\s*=\s*"https:\/\/0d4y\.dev\/_snapshots"/.test(toml) && !/binding\s*=\s*"SNAPSHOTS"/.test(toml)) out.push("wrangler.toml: needs SNAPSHOT_ORIGIN = https://0d4y.dev/_snapshots (or an R2 binding SNAPSHOTS)");
  if (!/binding\s*=\s*"SUPPRESSIONS"/.test(toml)) out.push("wrangler.toml: KV binding SUPPRESSIONS is missing");
  if (!/workers_dev\s*=\s*false/.test(toml)) out.push("wrangler.toml: workers_dev must be false");
  const routes = [...toml.matchAll(/pattern\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
  if (!routes.length) out.push("wrangler.toml: no routes");
  for (const r of routes) {
    if (routeMatchesHost(r, APP)) out.push(`wrangler.toml: route ${r} would match ${APP}`);
    if (!/^(\*-)?w4nn4d13\.0d4y\.dev\/\*$/.test(r)) out.push(`wrangler.toml: route ${r} is not a mirror route (allowed: w4nn4d13.0d4y.dev/* and *-w4nn4d13.0d4y.dev/*)`);
  }
  for (const m of registry.mirrors || []) {
    if (m.status === "active" && !routes.some((r) => routeMatchesHost(r, m.mirror_host))) out.push(`wrangler.toml: no route covers active mirror ${m.mirror_host}`);
  }
  return out;
}

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", "dist", ".wrangler-out", "__pycache__"].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

async function main() {
  const reg = JSON.parse(await readFile(join(ROOT, "config/mirrors.json"), "utf8"));
  errors.push(...checkRegistry(reg));
  JSON.parse(await readFile(join(ROOT, "config/suppressions.json"), "utf8"));
  const cname = (await readFile(join(ROOT, "landing/CNAME"), "utf8")).trim();
  if (cname !== "0d4y.dev") err(`landing/CNAME must be exactly 0d4y.dev, found ${cname}`);
  errors.push(...checkWrangler(await readFile(join(ROOT, "worker/wrangler.toml"), "utf8"), reg));
  for await (const file of walk(ROOT)) {
    const rel = relative(ROOT, file).replaceAll("\\", "/");
    if (/\.(png|jpg|ico|woff2?)$/i.test(rel)) continue;
    const text = await readFile(file, "utf8").catch(() => "");
    if (text.includes(APP) && !ALLOW_APP.has(rel)) err(`${rel} mentions ${APP}`);
    if (rel.startsWith(".github/workflows/")) {
      if (/dns_records|\/zones\/|workers\/scripts|wrangler\s+(delete|rollback)|cf\s+dns|flarectl/i.test(text)) err(`${rel} touches DNS, zones or other Workers`);
      for (const m of text.matchAll(/wrangler[^\n]*deploy[^\n]*/g)) if (/--name\s+(?!0d4y-mirror\b)/.test(m[0])) err(`${rel}: deploys a Worker other than 0d4y-mirror`);
    }
  }
  if (errors.length) { console.error("VALIDATION FAILED\n  " + errors.join("\n  ")); process.exit(1); }
  console.log("validation passed");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
