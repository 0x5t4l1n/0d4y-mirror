import test from "node:test";
import assert from "node:assert/strict";
import { rebase } from "../scripts/browsable-copies.mjs";

const names = ["_astro", "posts", "favicon.png", "mirror-manifest.json"];
const run = (text, type = "html") => rebase(text, type, "/copies/h", names);

test("root addresses of known files and folders get the folder in front", () => {
  assert.equal(run('<link href="/_astro/a.css"><a href="/posts/">'), '<link href="/copies/h/_astro/a.css"><a href="/copies/h/posts/">');
  assert.equal(run("src:url(/_astro/a.woff2)", "css"), "src:url(/copies/h/_astro/a.woff2)");
  assert.equal(run("fetch('/mirror-manifest.json', {})", "js"), "fetch('/copies/h/mirror-manifest.json', {})");
});

test("links to the home page stay inside the copy", () => {
  assert.equal(run('<a href="/"><a href="/#top">'), '<a href="/copies/h/"><a href="/copies/h/#top">');
});

test("other addresses are left alone", () => {
  for (const text of ['<a href="https://w4nn4d13.in/posts/">', '<a href="//cdn.example/posts/">', "<code>\"/tmp/x\"</code>", '<a href="/postscript">', '<a href="posts/">']) assert.equal(run(text), text);
});
