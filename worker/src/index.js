import registry from "../../config/mirrors.json" with { type: "json" };
import { ALLOWED_TYPES, contentTypeFor, enforceCanonical, errorPage, findMirror, ipHash, normalizePath, objectKeys, pathAllowed, queryVerdict, suppressionKeys } from "./lib.js";

/** Snapshot store: an R2 bucket if bound, otherwise the static copy published by this repo's Pages site (SNAPSHOT_ORIGIN). */
function store(env) {
  if (env.SNAPSHOTS) return env.SNAPSHOTS;
  const fetchKey = async (key, method) => {
    const res = await fetch(`${env.SNAPSHOT_ORIGIN}/${encodeURI(key)}`, { method, cf: { cacheTtl: 300, cacheEverything: true }, headers: { "user-agent": "0d4y-mirror-worker" } });
    return res.ok ? res : null;
  };
  return {
    async get(key) {
      const res = await fetchKey(key, "GET");
      if (!res) return null;
      const tag = res.headers.get("etag") || "";
      return { httpMetadata: { contentType: res.headers.get("content-type") }, etag: tag.replace(/^W\//, "").replace(/"/g, "") || null, httpEtag: tag || null,
        customMetadata: {}, body: res.body, text: () => res.text() };
    },
    async head(key) { return fetchKey(key, "HEAD"); },
  };
}

const CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

const baseHeaders = (requestId) => ({
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-request-id": requestId,
});

/** Core request handling. Returns { response, meta } so the caller can log one structured line per request. */
export async function handle(request, env, ctx) {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const meta = { mirror_host: host, upstream_host: null, path: url.pathname, cache_status: "NONE", content_hash: null, reason: null };
  const done = (response, reason) => { meta.reason = reason || meta.reason; return { response, meta, requestId }; };
  const h = baseHeaders(requestId);

  // The documentation site: docs.w4nn4d13.in is served from this repo's Pages site (DOCS_ORIGIN), read-only.
  if (env.DOCS_HOST && host === env.DOCS_HOST) {
    meta.upstream_host = host;
    if (request.method !== "GET" && request.method !== "HEAD") return done(errorPage(405, "Read-only", "This site only answers GET and HEAD requests."), "method");
    const dn = normalizePath(url.pathname);
    if (!dn.ok) return done(errorPage(400, "Bad request", "That path is not valid."), dn.reason);
    meta.path = dn.path;
    const res = await fetch(`${env.DOCS_ORIGIN}${encodeURI(dn.path)}`, { method: request.method, redirect: "manual", cf: { cacheTtl: 300, cacheEverything: true }, headers: { "user-agent": "0d4y-mirror-worker" } });
    if (res.status >= 300 && res.status < 400) {
      const loc = new URL(res.headers.get("location") || "/", env.DOCS_ORIGIN);
      return done(new Response(null, { status: 308, headers: { ...h, location: loc.pathname.replace(/^\/docs/, "") || "/" } }), "docs-redirect");
    }
    if (!res.ok) return done(errorPage(404, "Not found", "Nothing is published at this address."), "docs-missing");
    const type = contentTypeFor(dn.path, res.headers.get("content-type"));
    if (!ALLOWED_TYPES.test(type)) return done(errorPage(415, "Unsupported type", "This file type is not served."), "content-type");
    return done(new Response(res.body, { status: 200, headers: { ...h, "content-type": type, "cache-control": CACHE_CONTROL } }), "docs");
  }

  // Defence in depth: the routes never match the app host, and the registry never lists it.
  const mirror = host === "app.0d4y.dev" ? null : findMirror(registry, host);
  if (!mirror) return done(errorPage(404, "Not a mirror", "This host is not a configured mirror."), "unknown-host");
  meta.upstream_host = mirror.upstream_host;
  if (mirror.status !== "active") return done(errorPage(404, "Not available yet", "This mirror is planned and not live."), "planned");
  if (request.method !== "GET" && request.method !== "HEAD") {
    const r = errorPage(405, "Read-only mirror", "This mirror only answers GET and HEAD requests.");
    r.headers.set("allow", "GET, HEAD");
    return done(r, "method");
  }

  const norm = normalizePath(url.pathname);
  if (!norm.ok) return done(errorPage(400, "Bad request", "That path is not valid."), norm.reason);
  const path = norm.path;
  meta.path = path;
  const qv = queryVerdict(url);
  if (qv) return done(errorPage(400, "Bad request", "That query string is not accepted."), qv);

  if (path === "/robots.txt") {
    return done(new Response("User-agent: *\nAllow: /\n", { headers: { ...h, "content-type": "text/plain; charset=utf-8", "cache-control": CACHE_CONTROL } }), "robots");
  }
  if (!pathAllowed(registry, mirror, path)) return done(errorPage(404, "Not found", "Nothing is mirrored at this address."), "denied-path");

  // Takedowns are checked before any cache so a removal takes effect at once.
  if (env.SUPPRESSIONS) {
    for (const key of suppressionKeys(mirror.upstream_host, path)) {
      const hit = await env.SUPPRESSIONS.get(key);
      if (hit !== null) {
        let status = 410;
        try { const v = JSON.parse(hit); if (v.status === 404) status = 404; } catch { if (hit.trim() === "404") status = 404; }
        return done(errorPage(status, status === 410 ? "Removed" : "Not found", "This page was removed from the mirror after a removal request."), "suppressed");
      }
    }
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`https://${host}${path}`, { method: "GET" });
  if (cache && request.method === "GET") {
    const hit = await cache.match(cacheKey);
    if (hit) { meta.cache_status = "HIT"; meta.content_hash = hit.headers.get("x-content-hash"); return done(hit, "cache"); }
  }

  const { keys, dirIndex } = objectKeys(mirror.mirror_host, path);
  let obj = null;
  const snapshots = store(env);
  for (const key of keys) { obj = await snapshots.get(key); if (obj) break; }
  if (!obj && dirIndex && (await snapshots.head(dirIndex))) {
    return done(new Response(null, { status: 308, headers: { ...h, location: `${path}/`, "cache-control": CACHE_CONTROL } }), "dir-redirect");
  }
  if (!obj) return done(errorPage(404, "Not found", "Nothing is mirrored at this address."), "missing");

  const type = contentTypeFor(path, obj.httpMetadata?.contentType);
  if (!ALLOWED_TYPES.test(type)) return done(errorPage(415, "Unsupported type", "This file type is not served."), "content-type");
  const isHtml = /^text\/html/i.test(type);
  meta.content_hash = obj.customMetadata?.sha256 || obj.etag || null;

  const headers = { ...h, "content-type": type, "cache-control": CACHE_CONTROL, "x-mirror-of": `https://${mirror.upstream_host}${path}`, "x-content-hash": meta.content_hash || "" };
  let body;
  if (isHtml) {
    const canonical = `https://${mirror.upstream_host}${encodeURI(path)}`;
    body = enforceCanonical(await obj.text(), mirror.upstream_host, path);
    headers.link = `<${canonical}>; rel="canonical"`;
    headers.etag = `"${(obj.etag || "x").replace(/"/g, "")}-c"`;
  } else {
    body = obj.body;
    headers.etag = obj.httpEtag || `"${obj.etag}"`;
  }
  if (request.headers.get("if-none-match") === headers.etag) return done(new Response(null, { status: 304, headers }), "not-modified");

  const response = new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
  meta.cache_status = "MISS";
  if (cache && request.method === "GET" && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return done(response, "served");
}

export default {
  async fetch(request, env, ctx) {
    const t0 = Date.now();
    const { response, meta, requestId } = await handle(request, env, ctx);
    const day = new Date(t0).toISOString().slice(0, 10);
    // One structured line per request. No raw IP: only a salted hash that changes every day.
    console.log(JSON.stringify({
      timestamp: new Date(t0).toISOString(),
      request_id: requestId,
      mirror_host: meta.mirror_host,
      upstream_host: meta.upstream_host,
      path: meta.path,
      method: request.method,
      status: response.status,
      cache_status: meta.cache_status,
      content_hash: meta.content_hash,
      latency_ms: Date.now() - t0,
      reason: meta.reason,
      ip_hash: await ipHash(request.headers.get("cf-connecting-ip"), env.LOG_SALT, day),
      country: request.cf?.country ?? null,
    }));
    return response;
  },
};
