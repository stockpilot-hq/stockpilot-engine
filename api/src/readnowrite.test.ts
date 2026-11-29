// A read never writes (brief D5): no GET route writes a row. Every GET route the app registers is called once over
// the seeded database, signed as every guard wants, and the rows its statements changed are recorded. A route that
// writes today is named in WRITES_TODAY with the slice that removes it; the test fails if a listed route stops writing
// (take it off the list) and if an unlisted route starts.
import { expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { sign } from "./app";
import { seedFull } from "./previewseed/full";
import { seedScreens } from "./previewseed/screens";
import { HEALTH, KEY, makeApp } from "./testkit";

const NOW = () => new Date("2026-11-28T06:00:00Z");
/** Tables that bookkeep the writes themselves; a flush of the counter is not a route's own write. */
const BOOKKEEPING = new Set(["write_count", "_migrations"]);
const SAMPLE: Record<string, string> = {
  symbol: "ARTX",
  dataset: "facts",
  kind: "news",
  id: "x",
  key: "x",
};

/** GET routes that write a row today, with the reason and who removes it. */
const WRITES_TODAY: Record<string, string> = {};

function recordWrites(db: SqliteD1) {
  const writes: { table: string; rows: number }[] = [];
  const prepare = db.raw.prepare.bind(db.raw);
  db.raw.prepare = ((sql: string) => {
    const st = prepare(sql);
    const m =
      /^\s*(?:insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update(?:\s+or\s+\w+)?|delete\s+from)\s+"?(\w+)"?/i.exec(
        sql,
      );
    if (!m) return st;
    const run = st.run.bind(st);
    st.run = ((...a: never[]) => {
      const r = run(...a);
      if (Number(r.changes) > 0 && !BOOKKEEPING.has(m[1] as string))
        writes.push({ table: m[1] as string, rows: Number(r.changes) });
      return r;
    }) as typeof st.run;
    return st;
  }) as typeof db.raw.prepare;
  return writes;
}

/** Routes that only write when a query asks for something: call them with one (a bare call hides the write). */
const QUERY: Record<string, string> = { "/api/quotes": "?symbols=ARTX" };

const fill = (path: string) =>
  path
    .replace(/\/:(\w+)(\{[^}]*\})?\??/g, (_m, name: string) => `/${SAMPLE[name] ?? "x"}`)
    .replace(/\/\*$/, "");

it("no GET route writes a row", async () => {
  const db = new SqliteD1();
  const t = await makeApp({ now: NOW, db });
  await t.app.request("/api/ping");
  await seedScreens(db as never, { now: NOW, large: true });
  seedFull(db, { stocks: 400 });
  const writes = recordWrites(db);
  const headers = { "x-signature": await sign(KEY, ""), "x-health-secret": HEALTH };

  const gets = [
    ...new Set(
      t.app.routes
        .filter((r) => r.method === "GET" && !r.path.includes("*"))
        .map((r) => fill(r.path)),
    ),
  ].sort();
  expect(gets.length).toBeGreaterThan(40); // the walk found the app's routes

  const wrote = new Map<string, string>();
  for (const path of gets) {
    const before = writes.length;
    try {
      await Promise.race([
        t.app.request(path + (QUERY[path] ?? ""), { headers }),
        new Promise((_r, rej) => setTimeout(() => rej(new Error("slow")), 5000)),
      ]);
    } catch {
      // an answer of any kind is fine here: only writes matter
    }
    const mine = writes.slice(before);
    if (mine.length) wrote.set(path, mine.map((w) => `${w.table}×${w.rows}`).join(", "));
  }

  const unexpected = [...wrote].filter(([p]) => !(p in WRITES_TODAY));
  expect(unexpected, `GET routes that write: ${JSON.stringify(unexpected)}`).toEqual([]);
  const fixed = Object.keys(WRITES_TODAY).filter((p) => !wrote.has(p));
  expect(fixed, `listed in WRITES_TODAY but no longer write: remove them`).toEqual([]);
}, 120_000);
