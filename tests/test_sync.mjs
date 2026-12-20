import test from "node:test";
import assert from "node:assert/strict";
import { cleanCloudflare, injectBadge, refsFrom, fileFor, localPath } from "../scripts/sync-mirrors.mjs";

test("beacon and e-mail obfuscation are handled", () => {
  const html = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script><a class="__cf_email__" data-cfemail="1b7a7b5b7a7b35787476">[email&#160;protected]</a>';
  const out = cleanCloudflare(html);
  assert.ok(!out.includes("cloudflareinsights"));
  assert.ok(!out.includes("cfemail"));
});

test("badge is injected once, with assets under /__mirror/", () => {
  const html = injectBadge("<html><head></head><body><p>x</p></body></html>", '<div class="mirror-badge"></div>');
  assert.equal((html.match(/mirror-badge"/g) || []).length, 1);
  assert.ok(html.includes('/__mirror/mirror-badge.css') && html.includes('/__mirror/mirror-badge.js'));
  assert.equal(injectBadge(html, "<div class=\"mirror-badge\"></div>"), html);
});

test("asset references and paths", () => {
  const refs = refsFrom("/p/", "text/html", Buffer.from('<img src="/img/a.png"><a href="/cdn-cgi/x"><link href="/_astro/a.css">'));
  assert.deepEqual([...refs].sort(), ["/_astro/a.css", "/img/a.png"]);
  assert.equal(fileFor("/"), "index.html");
  assert.equal(fileFor("/a/"), "a/index.html");
  assert.equal(localPath("w4nn4d13.in", "https://w4nn4d13.in/x/?q=1"), "/x/");
  assert.equal(localPath("w4nn4d13.in", "https://evil.example/x"), null);
});
