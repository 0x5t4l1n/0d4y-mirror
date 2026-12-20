// Pure helpers for the mirror Worker. No Cloudflare APIs here, so Node's test runner can import this file.

export const ALLOWED_TYPES = /^(text\/(html|css|plain|xml|javascript)|application\/(javascript|json|xml|rss\+xml|atom\+xml|manifest\+json|ld\+json|pdf|x-font-woff)|image\/(png|jpe?g|gif|webp|avif|svg\+xml|x-icon|vnd\.microsoft\.icon)|font\/(woff2?|ttf|otf))\b/i;

// Never served from any mirror, whatever the registry says: dotfiles (except .well-known), CMS admin, Cloudflare internals.
const HARD_BLOCK = /(^|\/)(\.(?!well-known(\/|$))[^/]*|wp-admin|wp-login\.php|xmlrpc\.php|phpmyadmin|cgi-bin|cdn-cgi)(\/|$)/i;

const EXT_TYPES = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", xml: "application/xml", txt: "text/plain; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  pdf: "application/pdf", webmanifest: "application/manifest+json" };

export function contentTypeFor(path, stored) {
  if (stored && !/octet-stream/i.test(stored)) return stored;
  const m = /\.([a-z0-9]+)$/i.exec(path);
  return (m && EXT_TYPES[m[1].toLowerCase()]) || "application/octet-stream";
}

/** Registry host lookup. Only hosts present in the registry are ever served. */
export function findMirror(registry, host) {
  return registry.mirrors.find((m) => m.mirror_host === host) || null;
}

/** Decode and validate a request path. Rejects traversal, control characters, backslashes and very long paths. */
export function normalizePath(rawPath) {
  let p;
  try { p = decodeURIComponent(rawPath); } catch { return { ok: false, reason: "bad-encoding" }; }
  if (p.length > 512 || /[\u0000-\u001f\\]/.test(p)) return { ok: false, reason: "bad-path" };
  if (!p.startsWith("/")) return { ok: false, reason: "bad-path" };
  if (p.split("/").some((s) => s === ".." || s === ".")) return { ok: false, reason: "traversal" };
  return { ok: true, path: p.replace(/\/{2,}/g, "/") };
}

/** Query strings are ignored by a static mirror, so a request with many or repeated parameters is only abuse. */
export function queryVerdict(url) {
  if (!url.search) return null;
  if (url.search.length > 200) return "query-too-long";
  const keys = [...url.searchParams.keys()];
  if (keys.length > 4) return "query-too-many-params";
  if (new Set(keys).size !== keys.length) return "query-repeated-param";
  return null;
}

function prefixMatch(path, prefix) {
  const d = prefix.toLowerCase().replace(/\/+$/, "");
  if (!d) return true; // "/" matches everything
  const p = path.toLowerCase();
  return p === d || p.startsWith(d + "/");
}

/** allow/deny rules: deny wins; a path must match one allow prefix. Private and auth paths are in the default deny list. */
export function pathAllowed(registry, mirror, path) {
  if (HARD_BLOCK.test(path)) return false;
  const deny = [...(registry.defaults?.deny || []), ...(mirror.deny || [])];
  if (deny.some((d) => prefixMatch(path, d))) return false;
  const allow = mirror.allow?.length ? mirror.allow : ["/"];
  return allow.some((a) => prefixMatch(path, a));
}

/** R2 keys to try, in order. A bare directory path is redirected to its trailing-slash form by the caller. */
export function objectKeys(mirrorHost, path) {
  if (path.endsWith("/")) return { keys: [`${mirrorHost}${path}index.html`], dirIndex: null };
  const last = path.split("/").pop();
  if (last.includes(".")) return { keys: [`${mirrorHost}${path}`], dirIndex: null };
  return { keys: [`${mirrorHost}${path}`, `${mirrorHost}${path}.html`], dirIndex: `${mirrorHost}${path}/index.html` };
}

/** Takedown keys, most specific first: exact path, then every parent prefix, then the whole host. */
export function suppressionKeys(upstreamHost, path) {
  const keys = new Set([`deny:${upstreamHost}${path}`]);
  if (path.length > 1) keys.add(`deny:${upstreamHost}${path.endsWith("/") ? path.slice(0, -1) : path + "/"}`);
  const segs = path.split("/").filter(Boolean);
  for (let i = segs.length - 1; i >= 1; i--) keys.add(`deny:${upstreamHost}/${segs.slice(0, i).join("/")}/*`);
  keys.add(`deny:${upstreamHost}/*`);
  return [...keys];
}

/** The mirrored page must declare the exact upstream address as its canonical URL, whatever the snapshot contains. */
export function enforceCanonical(html, upstreamHost, path) {
  const href = `https://${upstreamHost}${encodeURI(path)}`.replace(/"/g, "%22");
  const tag = `<link rel="canonical" href="${href}">`;
  let out = html.replace(/<link\b[^>]*\brel\s*=\s*["']?canonical["']?[^>]*>/gi, "");
  if (/<\/head>/i.test(out)) return out.replace(/<\/head>/i, tag + "</head>");
  if (/<head\b[^>]*>/i.test(out)) return out.replace(/<head\b[^>]*>/i, (m) => m + tag);
  return tag + out;
}

export function errorPage(status, title, text) {
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>` +
    `<body style="font:1.1rem/1.6 Georgia,serif;max-width:34rem;margin:15vh auto;padding:0 1.25rem;background:#0e1117;color:#efe6cf"><h1 style="font-size:1.6rem">${title}</h1><p>${text}</p>` +
    `<p><a style="color:#86d4c4" href="https://0d4y.dev/">0d4y.dev</a></p></body></html>`;
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

export async function ipHash(ip, salt, day) {
  if (!ip) return null;
  const data = new TextEncoder().encode(`${salt || ""}|${day}|${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
