import test from "node:test";
import assert from "node:assert/strict";
import { handle } from "../worker/src/index.js";
import { enforceCanonical, normalizePath, pathAllowed, queryVerdict, suppressionKeys, objectKeys } from "../worker/src/lib.js";
import registry from "../config/mirrors.json" with { type: "json" };

const enc = new TextEncoder();
function obj(body, type, etag = "abc123") {
  const bytes = typeof body === "string" ? enc.encode(body) : body;
  return { httpMetadata: { contentType: type }, etag, httpEtag: `"${etag}"`, customMetadata: {}, body: new Blob([bytes]).stream(), text: async () => new TextDecoder().decode(bytes) };
}
function env(files = {}, kv = {}) {
  return {
    SNAPSHOTS: { get: async (k) => (files[k] ? obj(...files[k]) : null), head: async (k) => (files[k] ? {} : null) },
    SUPPRESSIONS: { get: async (k) => (k in kv ? kv[k] : null) },
  };
}
const H = "w4nn4d13.0d4y.dev";
const req = (path, init) => new Request(`https://${H}${path}`, init);
const files = {
  [`${H}/index.html`]: ['<!doctype html><html><head><title>Home</title><link rel="canonical" href="https://wrong.example/"></head><body>hi</body></html>', "text/html; charset=utf-8"],
  [`${H}/posts/a/index.html`]: ["<html><head></head><body>post</body></html>", "text/html"],
  [`${H}/_astro/app.css`]: ["body{}", "text/css"],
  [`${H}/evil.exe`]: ["MZ", "application/x-msdownload"],
};

test("serves HTML with the exact upstream canonical, replacing any other", async () => {
  const { response } = await handle(req("/"), env(files), {});
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<link rel="canonical" href="https:\/\/w4nn4d13\.in\/">/);
  assert.equal((html.match(/rel="canonical"/g) || []).length, 1);
  assert.match(response.headers.get("link"), /<https:\/\/w4nn4d13\.in\/>; rel="canonical"/);
});

test("canonical keeps the exact path", async () => {
  const { response } = await handle(req("/posts/a/"), env(files), {});
  assert.match(await response.text(), /href="https:\/\/w4nn4d13\.in\/posts\/a\/"/);
});

test("directory path without slash redirects; css is streamed untouched", async () => {
  const redirect = (await handle(req("/posts/a"), env(files), {})).response;
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get("location"), "/posts/a/");
  const css = (await handle(req("/_astro/app.css"), env(files), {})).response;
  assert.equal(css.status, 200);
  assert.equal(css.headers.get("content-type"), "text/css");
  assert.equal(await css.text(), "body{}");
});

test("read-only: only GET and HEAD", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const { response } = await handle(req("/", { method, body: "x" }), env(files), {});
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
  }
  const head = (await handle(req("/", { method: "HEAD" }), env(files), {})).response;
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("takedown list returns 410 (exact, prefix and whole-host) and wins over the snapshot", async () => {
  const hit = (key, value = '{"status":410}') => handle(req("/posts/a/"), env(files, { [key]: value }), {});
  assert.equal((await hit("deny:w4nn4d13.in/posts/a/")).response.status, 410);
  assert.equal((await hit("deny:w4nn4d13.in/posts/*")).response.status, 410);
  assert.equal((await hit("deny:w4nn4d13.in/*")).response.status, 410);
  assert.equal((await hit("deny:w4nn4d13.in/posts/a/", '{"status":404}')).response.status, 404);
  assert.equal((await handle(req("/"), env(files, { "deny:w4nn4d13.in/posts/a/": "{}" }), {})).response.status, 200);
});

test("blocks private and auth paths, dotfiles, traversal and bad encodings", async () => {
  for (const p of ["/admin", "/admin/x", "/api/v1", "/login", "/wp-admin/", "/.git/config", "/.env", "/cdn-cgi/trace", "/a/%2e%2e/b", "/%00", "/a%5Cb"]) {
    const { response } = await handle(req(p), env({ ...files, [`${H}/.env`]: ["SECRET=1", "text/plain"] }), {});
    assert.ok([400, 404].includes(response.status), `${p} -> ${response.status}`);
  }
  assert.equal(pathAllowed(registry, registry.mirrors[0], "/.well-known/security.txt"), true);
});

test("rejects query loops and long queries", async () => {
  for (const q of ["?a=1&a=2", "?a=1&b=2&c=3&d=4&e=5", "?x=" + "y".repeat(250)]) assert.equal((await handle(req("/" + q), env(files), {})).response.status, 400);
  assert.equal((await handle(req("/?utm=1"), env(files), {})).response.status, 200);
});

test("non-allowlisted content types are not served", async () => {
  assert.equal((await handle(req("/evil.exe"), env(files), {})).response.status, 415);
});

test("unknown host, planned mirror and the app host never serve anything", async () => {
  registry.mirrors.push({ name: "later", upstream_host: "later.w4nn4d13.in", mirror_host: "later-w4nn4d13.0d4y.dev", status: "planned", allow: ["/"], deny: [] });
  for (const host of ["other.0d4y.dev", "later-w4nn4d13.0d4y.dev", "app.0d4y.dev"]) {
    const { response, meta } = await handle(new Request(`https://${host}/`), env({ [`${host}/index.html`]: ["x", "text/html"] }), {});
    assert.equal(response.status, 404, host);
    assert.ok(["unknown-host", "planned"].includes(meta.reason));
  }
  registry.mirrors.pop();
});

test("conditional requests get 304", async () => {
  const first = (await handle(req("/_astro/app.css"), env(files), {})).response;
  const etag = first.headers.get("etag");
  const second = (await handle(req("/_astro/app.css", { headers: { "if-none-match": etag } }), env(files), {})).response;
  assert.equal(second.status, 304);
});

test("log metadata names the mirror, upstream, path and a hash", async () => {
  const { meta } = await handle(req("/_astro/app.css"), env(files), {});
  assert.deepEqual([meta.mirror_host, meta.upstream_host, meta.path], [H, "w4nn4d13.in", "/_astro/app.css"]);
  assert.equal(meta.content_hash, "abc123");
});

test("helpers", () => {
  assert.equal(enforceCanonical("<p>x</p>", "w4nn4d13.in", "/a b/").includes("%20"), true);
  assert.deepEqual(normalizePath("/a//b"), { ok: true, path: "/a/b" });
  assert.equal(queryVerdict(new URL("https://x/?a=1")), null);
  assert.ok(suppressionKeys("h", "/a/b/c").includes("deny:h/a/*"));
  assert.deepEqual(objectKeys("m", "/x/").keys, ["m/x/index.html"]);
});

test("without R2 the Worker reads snapshots from SNAPSHOT_ORIGIN (the repo's Pages site)", async () => {
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push(`${init.method} ${url}`);
    if (String(url).endsWith("/w4nn4d13.0d4y.dev/index.html")) return new Response("<html><head></head><body>ok</body></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8", etag: '"p1"' } });
    if (String(url).endsWith("/w4nn4d13.0d4y.dev/about/index.html")) return new Response("", { status: 200 });
    if (String(url).endsWith("/w4nn4d13.0d4y.dev/blob")) return new Response("body{}", { status: 200, headers: { "content-type": "application/octet-stream" } });
    return new Response("nope", { status: 404 });
  };
  try {
    const e = { SNAPSHOT_ORIGIN: "https://0d4y.dev/_snapshots", SUPPRESSIONS: { get: async () => null } };
    const home = (await handle(req("/"), e, {})).response;
    assert.equal(home.status, 200);
    assert.match(await home.text(), /rel="canonical" href="https:\/\/w4nn4d13\.in\/"/);
    assert.equal((await handle(req("/about"), e, {})).response.status, 308);
    assert.equal((await handle(req("/missing/"), e, {})).response.status, 404);
    assert.ok(seen[0].startsWith("GET https://0d4y.dev/_snapshots/w4nn4d13.0d4y.dev/index.html"));
  } finally { globalThis.fetch = realFetch; }
});

test("the docs host is served read-only from DOCS_ORIGIN and never from the registry", async () => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    if (String(url) === "https://0d4y.dev/docs/") return new Response("<html>docs</html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    if (String(url) === "https://0d4y.dev/docs/guardrails") return new Response(null, { status: 301, headers: { location: "https://0d4y.dev/docs/guardrails/" } });
    return new Response("no", { status: 404 });
  };
  try {
    const e = { DOCS_HOST: "docs.w4nn4d13.in", DOCS_ORIGIN: "https://0d4y.dev/docs" };
    const ok = (await handle(new Request("https://docs.w4nn4d13.in/"), e, {})).response;
    assert.equal(ok.status, 200);
    const red = (await handle(new Request("https://docs.w4nn4d13.in/guardrails"), e, {})).response;
    assert.equal(red.status, 308);
    assert.equal(red.headers.get("location"), "/guardrails/");
    assert.equal((await handle(new Request("https://docs.w4nn4d13.in/", { method: "POST" }), e, {})).response.status, 405);
    assert.equal((await handle(new Request("https://docs.w4nn4d13.in/nope/"), e, {})).response.status, 404);
    assert.equal((await handle(new Request("https://docs.w4nn4d13.in/"), {}, {})).response.status, 404);
  } finally { globalThis.fetch = realFetch; }
});
