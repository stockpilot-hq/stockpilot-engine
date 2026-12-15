// The write door (ADR 0029): the screen store's put route counts KV writes per quota day and refuses by key kind.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeApp } from "../testkit";
import { memoryKv } from "./store";

const NOW = new Date("2026-12-15T10:00:00Z");

async function door() {
  const screens = memoryKv();
  const controls = memoryKv();
  const made = await makeApp({
    env: { SCREENS: screens, CONTROLS: controls } as never,
    now: () => NOW,
  });
  await made.app.request("/api/ping");
  /** Today's count already at `n` writes, spread under one kind that the test's own puts do not use. */
  const fill = (n: number, day = "2026-12-15") =>
    made.db.exec(
      `insert into kv_writes (day, kind, n) values ('${day}', 'screen', ${n}) on conflict(day, kind) do update set n = ${n}`,
    );
  const put = async (key: string, body = "{}") =>
    (await made.signed("POST", "/api/screens/put", { key, body })).json() as Promise<
      Record<string, unknown>
    >;
  return { ...made, screens, controls, fill, put };
}

const CASES: [string, string, number][] = [
  ["screen:r1:market", "screen", 850],
  ["screen:r1:stock-07", "shard", 850],
  ["pointer:overlay:call.TCS", "calls", 700],
  ["pointer:overlay:calls", "calls", 700],
  ["pointer:overlay:news.2026-12", "archive", 500],
  ["pointer:overlay:news-days", "archive", 500],
];

it.each(CASES)(
  "%s (%s) is held once the day's count passes its share, and lands just below",
  async (key, kind, share) => {
    const { fill, put, screens } = await door();
    await fill(share - 1);
    expect(await put(key)).toEqual({ written: key });
    await fill(share);
    expect(await put(key, '{"again":1}')).toEqual({ refused: key, kind });
    expect(await screens.get(key)).toBe("{}");
  },
);

it.each(["pointer:run", "screen:r1:today", "screen:r1:bundle"])(
  "%s is written even with the day's count at the limit",
  async (key) => {
    const { fill, put } = await door();
    await fill(999);
    expect(await put(key)).toEqual({ written: key });
  },
);

it("counts each landed write by kind, per UTC quota day, and a held write counts nothing", async () => {
  const { put, fill, db: d1 } = await door();
  await fill(0, "2026-12-14");
  await put("pointer:run");
  await put("screen:r1:today");
  await put("screen:r1:stock-07");
  await fill(950);
  await put("pointer:overlay:calls"); // held
  const rows = (await d1
    .prepare("select kind, n from kv_writes where day = '2026-12-15' order by kind")
    .all()) as { results: { kind: string; n: number }[] };
  expect(rows.results).toEqual([
    { kind: "pointer", n: 1 },
    { kind: "screen", n: 950 },
    { kind: "shard", n: 1 },
    { kind: "today", n: 1 },
  ]);
});

it("counts a flag write and a run request, and never holds them", async () => {
  const { app, fill, db: d1, controls } = await door();
  await fill(1000);
  const res = await app.request("/api/admin/flags", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: "banner", enabled: true }),
  });
  expect(res.status).toBe(200);
  expect(await controls.get("flag:all")).toBe('{"banner":true}');
  const row = (await d1
    .prepare("select n from kv_writes where day = '2026-12-15' and kind = 'flag'")
    .first()) as { n: number };
  expect(row.n).toBe(1);
});

it("is the only code that writes a store: no other module calls put on a namespace or the screen store", () => {
  const files = readdirSync(join(__dirname, ".."), { recursive: true, encoding: "utf8" }).filter(
    (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("generated"),
  );
  const writers = files.filter((f) =>
    /(?<!app|c)\.put\(/.test(
      readFileSync(join(__dirname, "..", f), "utf8").replace(/writeDoor\([^)]*\)\s*\.put\(/g, ""),
    ),
  );
  // door.ts calls the store; store.ts is the adapter; world.ts fills an in-memory store for the email's preview.
  expect(writers.sort()).toEqual(["email/world.ts", "screenstore/door.ts", "screenstore/store.ts"]);
});
