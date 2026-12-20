import test from "node:test";
import assert from "node:assert/strict";
import { collect, render, verdict, probe } from "../scripts/status.mjs";

test("verdict separates mirror and upstream failures", () => {
  assert.equal(verdict({ ok: true }, { ok: true }), "Up");
  assert.equal(verdict({ ok: true }, { ok: false }), "Mirror up, upstream down");
  assert.equal(verdict({ ok: false }, { ok: true }), "Down");
});

test("probe reports a failed fetch instead of throwing", async () => {
  const r = await probe("https://x.invalid/", { fetchImpl: async () => { throw new Error("boom"); } });
  assert.equal(r.ok, false);
  assert.equal(r.status, 0);
});

test("collect skips planned mirrors and render escapes and labels every row", async () => {
  const registry = { mirrors: [
    { name: "a", mirror_host: "a-w4nn4d13.0d4y.dev", upstream_host: "a.w4nn4d13.in", status: "active" },
    { name: "b", mirror_host: "b-w4nn4d13.0d4y.dev", upstream_host: "b.w4nn4d13.in", status: "planned" },
  ] };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => new Response("x", { status: String(u).includes("0d4y.dev") ? 200 : 503 });
  try {
    const rows = await collect(registry);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].verdict, "Mirror up, upstream down");
    const html = render(rows, "2026-12-20T00:00:00Z");
    assert.match(html, /<h1>Mirrors are up, some upstreams are down<\/h1>/);
    assert.match(html, /rel="canonical" href="https:\/\/0d4y\.dev\/status\/"/);
    assert.doesNotMatch(html, /app\.0d4y\.dev/);
  } finally { globalThis.fetch = realFetch; }
});
