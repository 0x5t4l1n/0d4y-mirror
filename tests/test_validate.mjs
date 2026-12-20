import test from "node:test";
import assert from "node:assert/strict";
import { checkRegistry, checkWrangler, mirrorHostFor, routeMatchesHost } from "../scripts/validate.mjs";

const good = { mirrors: [{ name: "a", upstream_host: "w4nn4d13.in", mirror_host: "w4nn4d13.0d4y.dev", description: "d", status: "active", added: "2026-12-20" }] };
const toml = '[observability]\nenabled = true\nworkers_dev = false\nSNAPSHOT_ORIGIN = "https://0d4y.dev/_snapshots"\nbinding = "SUPPRESSIONS"\nroutes = [{ pattern = "w4nn4d13.0d4y.dev/*" }, { pattern = "*-w4nn4d13.0d4y.dev/*" }]';

test("host mapping rule", () => {
  assert.equal(mirrorHostFor("w4nn4d13.in"), "w4nn4d13.0d4y.dev");
  assert.equal(mirrorHostFor("advisory.w4nn4d13.in"), "advisory-w4nn4d13.0d4y.dev");
  assert.equal(mirrorHostFor("evil.example"), null);
});

test("registry: valid passes; duplicates, wrong mapping and the app host fail", () => {
  assert.deepEqual(checkRegistry(good), []);
  const dup = { mirrors: [good.mirrors[0], { ...good.mirrors[0], name: "b" }] };
  assert.ok(checkRegistry(dup).some((e) => e.includes("duplicate mirror_host")));
  assert.ok(checkRegistry({ mirrors: [{ ...good.mirrors[0], mirror_host: "x.0d4y.dev" }] }).some((e) => e.includes("mirror_host must be")));
  assert.ok(checkRegistry({ mirrors: [{ ...good.mirrors[0], mirror_host: "app.0d4y.dev" }] }).some((e) => e.includes("can never be a mirror")));
});

test("wrangler: routes never match the app host and observability is required", () => {
  assert.deepEqual(checkWrangler(toml, good), []);
  assert.ok(checkWrangler(toml.replace("enabled = true", "enabled = false"), good).some((e) => e.includes("observability")));
  assert.ok(checkWrangler(toml + '\n{ pattern = "*.0d4y.dev/*" }', good).some((e) => e.includes("would match")));
  assert.equal(routeMatchesHost("*-w4nn4d13.0d4y.dev/*", "app.0d4y.dev"), false);
  assert.equal(routeMatchesHost("*-w4nn4d13.0d4y.dev/*", "advisory-w4nn4d13.0d4y.dev"), true);
  assert.equal(routeMatchesHost("*0d4y.dev/*", "app.0d4y.dev"), true);
});
