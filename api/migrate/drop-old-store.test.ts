// v3.2 #306: the migration that drops the old store first moves every record that lived only in it into a kept table
// (the #294 inventory), then drops the computed tables. Run on a database the way production holds it: all earlier
// migrations applied, the old store filled.
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { migrationFiles } from "./discover";
import { applyPending } from "./run";

const DROP = "20261130230000_drop_old_store";

async function before() {
  const db = new SqliteD1();
  await applyPending(
    db,
    migrationFiles().filter((m) => m.name < DROP),
  );
  return db;
}
const stage = (db: SqliteD1, dataset: string, run: string, rows: unknown[]) =>
  db.batch(
    rows.map((r, i) =>
      db
        .prepare("insert into dataset_rows (dataset, run_id, seq, body) values (?, ?, ?, ?)")
        .bind(dataset, run, i, JSON.stringify(r)),
    ) as never,
  );
const tables = async (db: SqliteD1) =>
  new Set(
    (
      (await db.prepare("select name from sqlite_master where type = 'table'").all()) as {
        results: { name: string }[];
      }
    ).results.map((r) => r.name),
  );

describe("the old store is dropped after its records are kept", () => {
  it("trades staged by the Documents Job land in document_trades, by trade key, beside the ones already kept", async () => {
    const db = await before();
    const trade = (key: string, qty: number) => ({
      account: "primary",
      source: "contract-note",
      trade_key: key,
      source_ref: "doc-1",
      kind: "stock",
      symbol: "AAA",
      isin: null,
      side: "buy",
      trade_date: "2026-11-02",
      quantity: qty,
      price: 10.5,
    });
    await stage(db, "documents", "d1", [trade("k1", 5), trade("k2", 7)]);
    await db.batch([
      db.prepare(
        "insert into document_trades (trade_key, account, source, source_ref, kind, symbol, isin, side, trade_date, quantity, price) values ('k1','primary','kept','doc-0','stock','AAA',null,'buy','2026-11-02',99,1)",
      ),
    ] as never);
    await applyPending(db, migrationFiles());
    const kept = (await db
      .prepare("select trade_key, source, quantity from document_trades order by trade_key")
      .all()) as { results: unknown[] };
    expect(kept.results).toEqual([
      { trade_key: "k1", source: "kept", quantity: 99 }, // the kept row is never overwritten
      { trade_key: "k2", source: "contract-note", quantity: 7 },
    ]);
  });

  it("the fund calls the old store holds become dated records, and the two nights are both kept", async () => {
    const db = await before();
    const call = (id: string, as_of: string, kind = "call") => ({
      id,
      kind,
      name: `Fund ${id}`,
      category: "Large Cap",
      call: kind === "call" ? "buy" : null,
      rank: 2,
      of: 40,
      quartile: 1,
      chance: 0.6,
      cases: 80,
      periods: 5,
      avg_excess: 1.5,
      reasons: "",
      caveat: "past is not a promise",
      as_of,
    });
    await stage(db, "fund_calls", "n1", [
      call("f1", "2026-11-27"),
      call("track:x:1", "2026-11-27", "track"),
    ]);
    await stage(db, "fund_calls", "n2", [call("f1", "2026-11-28"), call("f2", "2026-11-28")]);
    await applyPending(db, migrationFiles());
    const kept = (await db
      .prepare('select id, as_of, "of", chance from fund_call_days order by as_of, id')
      .all()) as { results: unknown[] };
    expect(kept.results).toEqual([
      { id: "f1", as_of: "2026-11-27", of: 40, chance: 0.6 },
      { id: "f1", as_of: "2026-11-28", of: 40, chance: 0.6 },
      { id: "f2", as_of: "2026-11-28", of: 40, chance: 0.6 },
    ]); // the track-record rows are computed, not what was said on a day
  });

  it("the asks the one-time v2 copy staged through the door land in feedback, beside the ones already kept", async () => {
    const db = await before();
    const ask = (id: string, text: string) => ({
      id,
      text,
      understanding: "u",
      status: "received",
      ticket: null,
      stale_ticket: null,
      created_at: "2026-11-20T10:00:00+05:30",
      reviewed_at: null,
      updated_at: "2026-11-20T10:00:00+05:30",
    });
    await stage(db, "feedback", "f1", [ask("a1", "from v2"), ask("a2", "also v2")]);
    await db.batch([
      db.prepare(
        "insert into feedback (id, text, status, created_at, updated_at) values ('a1','typed here','received','2026-11-21T10:00:00+05:30','2026-11-21T10:00:00+05:30')",
      ),
    ] as never);
    await applyPending(db, migrationFiles());
    const kept = (await db.prepare("select id, text from feedback order by id").all()) as {
      results: unknown[];
    };
    expect(kept.results).toEqual([
      { id: "a1", text: "typed here" }, // a kept ask is never overwritten
      { id: "a2", text: "also v2" },
    ]);
  });

  it("a run summary joins the run record before the rows are dropped", async () => {
    const db = await before();
    await db.batch([
      db.prepare(
        "insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary) values ('calls_runs','r1',null,'2026-11-28','2026-11-28T23:00:00+05:30',1,null,'{\"rows\":1,\"held_back\":0}')",
      ),
    ] as never);
    await stage(db, "calls_runs", "r1", [
      { id: "2026-11-28", day: "2026-11-28", written: 40, held_back: 3 },
    ]);
    await applyPending(db, migrationFiles());
    const p = (await db
      .prepare("select summary from pointers where dataset = 'calls_runs'")
      .first()) as {
      summary: string;
    };
    expect(JSON.parse(p.summary)).toMatchObject({
      rows: 1,
      written: 40,
      held_back: 3,
      day: "2026-11-28",
    });
  });

  it("drops the old store and the computed tables with no DELETE, and keeps Parts, the run record and every kept table", async () => {
    const db = await before();
    const sql = migrationFiles().find((m) => m.name === DROP)?.sql ?? "";
    expect(sql).not.toMatch(/\bdelete\s+from\b/i);
    await applyPending(db, migrationFiles());
    const have = await tables(db);
    for (const gone of [
      "dataset_rows",
      "held_rows",
      "runs",
      "list_rows",
      "universe",
      "facts",
      "funds",
      "flags",
    ])
      expect(have.has(gone), gone).toBe(false);
    for (const kept of [
      "parts",
      "pointers",
      "dataset_files",
      "stock_history",
      "calls",
      "document_trades",
      "fund_call_days",
    ])
      expect(have.has(kept), kept).toBe(true);
  });
});
