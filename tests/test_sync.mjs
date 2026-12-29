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
  const relative = refsFrom("/a/b/", "text/html", Buffer.from('<link href="static/s.css?v=1"><script src="../x.js"></script><a href="#top"><a href="mailto:a@b.c"><a href="//cdn.example/y.js"><a href="https://z.example/"><img src=pic.png>'));
  assert.deepEqual([...relative].sort(), ["/a/b/pic.png", "/a/b/static/s.css", "/a/x.js"]);
  const mkdocs = refsFrom("/a/", "text/html", Buffer.from('<script id="__config" type="application/json">{"base": "..", "search": "../w/search.js"}</script>'));
  assert.deepEqual([...mkdocs].sort(), ["/search/search_index.json", "/w/search.js"]);
  const script = refsFrom("/_a/m.js", "text/javascript", Buffer.from('import(`./safe.js`);getJSON("data/repo.json");import("/b.js")'));
  assert.deepEqual([...script].sort(), ["/_a/safe.js", "/b.js", "/data/repo.json"]);
  assert.equal(fileFor("/"), "index.html");
  assert.equal(fileFor("/a/"), "a/index.html");
  assert.equal(localPath("w4nn4d13.in", "https://w4nn4d13.in/x/?q=1"), "/x/");
  assert.equal(localPath("w4nn4d13.in", "https://evil.example/x"), null);
});
