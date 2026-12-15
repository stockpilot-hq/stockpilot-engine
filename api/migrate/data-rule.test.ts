// The data rule (ADR 0011): owner data and records are kept. No migration drops, renames or empties one of their tables.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { OWNER_TABLES, RECORD_TABLES } from "@stockpilot/contract";
import { describe, expect, it } from "vitest";
import { SqliteD1 } from "../../adapters/src/core";
import { areaNames, migrationFiles, repoRoot } from "./discover";
import { applyPending, splitStatements } from "./run";

const KEPT: readonly string[] = [...OWNER_TABLES, ...RECORD_TABLES];

/** The kept table a statement drops, renames or empties, if any. */
function harmsKeptTable(statement: string): string | undefined {
  const s = statement
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/["`[\]]/g, "");
  return KEPT.find((t) => {
    const name = `(?:main\\.)?${t}\\b`;
    return [
      new RegExp(`\\bdrop table (?:if exists )?${name}`),
      new RegExp(`\\bdelete from ${name}`),
      new RegExp(`\\btruncate (?:table )?${name}`),
      new RegExp(`\\balter table ${name} rename to\\b`),
      new RegExp(`\\balter table \\w+ rename to ${name}`),
    ].some((re) => re.test(s));
  });
}

describe("data rule: owner and record tables survive every migration", () => {
  it("the check sees a drop, a delete, a truncate and a rename", () => {
    for (const sql of [
      "drop table watchlist",
      "DROP TABLE IF EXISTS postmortems",
      "delete from trades where 1",
      "alter table holdings rename to holdings_old",
      "alter table holdings_tmp rename to holdings",
    ])
      expect(harmsKeptTable(sql), sql).toBeDefined();
    expect(harmsKeptTable("drop table parts")).toBeUndefined();
    expect(harmsKeptTable("alter table postmortems add column x text")).toBeUndefined();
  });
  it("no migration harms one", () => {
    const harmed = migrationFiles().flatMap((m) =>
      splitStatements(m.sql)
        .map((q) => ({ file: m.name, table: harmsKeptTable(q) }))
        .filter((x) => x.table),
    );
    expect(harmed).toEqual([]);
  });
  it("the ADR names every owner and record table", () => {
    const adr = readFileSync(join(repoRoot, "docs/adr/0011-five-kinds-of-data.md"), "utf8");
    expect(KEPT.filter((t) => !adr.includes(`\`${t}\``))).toEqual([]);
  });
  it("every listed table exists once all migrations have run", async () => {
    const db = new SqliteD1();
    await applyPending(db, migrationFiles());
    const rows = (await db.prepare("select name from sqlite_master where type = 'table'").all())
      .results as { name: string }[];
    const have = new Set(rows.map((r) => r.name));
    expect(KEPT.filter((t) => !have.has(t))).toEqual([]);
  });
});

describe("stock key: owner and record tables join screens by ISIN (ADR 0014, 0024)", () => {
  it("every kept table that names a stock by symbol carries an isin column", async () => {
    const db = new SqliteD1();
    await applyPending(db, migrationFiles());
    const missing: string[] = [];
    for (const t of KEPT) {
      const cols = (await db.prepare(`pragma table_info(${t})`).all()).results as {
        name: string;
      }[];
      const names = cols.map((c) => c.name);
      // A watchlist `id` and a mark's `row_key` name a stock without a symbol column.
      const namesStock =
        names.includes("symbol") ||
        names.includes("new_symbol") ||
        ["watchlist", "mark_seen"].includes(t);
      if (namesStock && !names.includes("isin")) missing.push(t);
    }
    expect(missing).toEqual([]);
  });
});

describe("dead tables", () => {
  it("the D1 calls tables are gone once all migrations have run: the history holds them (ADR 0024)", async () => {
    const db = new SqliteD1();
    await applyPending(db, migrationFiles());
    const rows = (await db.prepare("select name from sqlite_master where type = 'table'").all())
      .results as { name: string }[];
    expect(rows.map((r) => r.name)).not.toContain("calls");
    expect(rows.map((r) => r.name)).not.toContain("call_scores");
  });
  it("preview_seed (no route or Job reads it) is gone once all migrations have run", async () => {
    const db = new SqliteD1();
    await applyPending(db, migrationFiles());
    const rows = (await db.prepare("select name from sqlite_master where type = 'table'").all())
      .results as { name: string }[];
    expect(rows.map((r) => r.name)).not.toContain("preview_seed");
  });
  it("the tables no code reads or writes are gone; the ones code still uses stay", async () => {
    const db = new SqliteD1();
    await applyPending(db, migrationFiles());
    const rows = (await db.prepare("select name from sqlite_master where type = 'table'").all())
      .results as { name: string }[];
    const names = rows.map((r) => r.name);
    for (const gone of ["trade_tags", "nightly_notes", "smallcase_orders", "archived_days"])
      expect(names, gone).not.toContain(gone);
    // Read or written by a route: auth links by sign-in, what's-new seen by the what's-new route. fund_call_days holds
    // nights of fund calls copied in at the old store's drop, so it stays.
    for (const kept of ["auth_links", "whatsnew_seen", "fund_call_days", "long_term_marks"])
      expect(names, kept).toContain(kept);
  });
});

describe("migrations live under the area that owns the data", () => {
  it("no area folder holds only migrations", () => {
    const only = areaNames().filter(
      (a) => !readdirSync(join(repoRoot, "api/src", a)).some((f) => f !== "migrations"),
    );
    expect(only).toEqual([]);
  });
  it("migration names are unique, so the order does not depend on the folder", () => {
    const names = migrationFiles().map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
