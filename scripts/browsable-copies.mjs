#!/usr/bin/env node
// Writes a copy of every snapshot that can be opened under https://0d4y.dev/copies/<mirror_host>/.
// The snapshots keep the addresses of the original ("/style.css"), which only work at the root of a mirror host. Here those addresses
// get the folder in front. The snapshots themselves are left alone: their checksums cover the bytes as crawled.
//   node scripts/browsable-copies.mjs --in site/_snapshots --out site/copies
import { cp, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Puts `base` in front of root addresses that point at one of `names`, the files and folders at the top of the snapshot. */
export function rebase(text, type, base, names) {
  const list = names.map(escape).join("|");
  const known = new RegExp(`(["'\`(=]|srcset="[^"]*,\\s*)/(${list})(?=[/"'\`?#)\\s>]|$)`, "g");
  const out = text.replace(known, `$1${base}/$2`);
  if (type !== "html") return out;
  return out.replace(/(\s(?:href|action)=["'])\/(?=["'#?])/g, `$1${base}/`);
}

export async function convert(from, to, base) {
  await cp(from, to, { recursive: true });
  const names = await readdir(from);
  for (const entry of await readdir(to, { recursive: true, withFileTypes: true })) {
    const type = entry.name.split(".").pop();
    if (!entry.isFile() || !["html", "css", "js"].includes(type)) continue;
    const file = join(entry.parentPath, entry.name);
    await writeFile(file, rebase(await readFile(file, "utf8"), type, base, names));
  }
}

async function main() {
  const args = process.argv.slice(2);
  const value = (flag) => args[args.indexOf(flag) + 1];
  const hosts = await readdir(value("--in"));
  await Promise.all(hosts.map((host) => convert(join(value("--in"), host), join(value("--out"), host), `/copies/${host}`)));
  console.log(`browsable copies: ${hosts.length}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
