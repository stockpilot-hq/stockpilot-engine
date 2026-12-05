// Prints the app's download size from the built site (web/dist): what a first visit fetches for the shell (the entry script,
// styles and fonts) and the whole build, raw and gzipped. Run after `pnpm --filter @stockpilot/web build`. Reports; never fails on size.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const dist = new URL("../../web/dist/", import.meta.url).pathname;

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const f = join(dir, n);
    return statSync(f).isDirectory() ? files(f) : [f];
  });
}
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const kind = (f) =>
  ({ ".js": "scripts", ".css": "styles", ".woff2": "fonts" })[extname(f)] ?? "other";

const rows = files(dist).map((f) => {
  const body = readFileSync(f);
  return { name: relative(dist, f), kind: kind(f), raw: body.length, gz: gzipSync(body).length };
});
const total = (list) => ({
  raw: list.reduce((a, r) => a + r.raw, 0),
  gz: list.reduce((a, r) => a + r.gz, 0),
});

// The shell is what every open loads: the files index.html names, plus the fonts (fetched on first use).
const html = readFileSync(join(dist, "index.html"), "utf8");
const named = new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)].map((m) => m[1]));
const shell = rows.filter((r) => named.has(r.name) || r.kind === "fonts");

console.log("App download size (web/dist)");
for (const k of ["scripts", "styles", "fonts", "other"]) {
  const t = total(rows.filter((r) => r.kind === k));
  console.log(`  ${k.padEnd(8)} ${kb(t.raw).padStart(10)} raw  ${kb(t.gz).padStart(10)} gzip`);
}
const s = total(shell);
const all = total(rows);
console.log(`  first open (entry script, styles, fonts): ${kb(s.raw)} raw, ${kb(s.gz)} gzip`);
console.log(`  whole build: ${kb(all.raw)} raw, ${kb(all.gz)} gzip, ${rows.length} files`);
