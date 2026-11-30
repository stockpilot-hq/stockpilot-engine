// Full-size seed (brief D11): about 8,000 stocks in the universe and the facts, the size production has, so the row
// budget test and `SEED=full pnpm dev:local` see what a screen costs at real scale. Invented names only; run after
// `seedScreens`, which it extends in place (the same runs, more rows). Published as Parts, the way the Jobs publish.
import type { SqliteD1 } from "../../../adapters/src/core";
import { stockParts } from "./parts";

export const FULL_STOCKS = 8000;

type D1 = Pick<SqliteD1, "raw">;
type StockRow = { symbol: string } & Record<string, unknown>;

/** A short made-up symbol that cannot be a real one: `ZZ` plus a base-26 counter. */
export const fullSymbol = (i: number) => {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `ZZ${s.padStart(3, "A")}`;
};

/** Every row of a per-stock dataset's current run, read straight from its parts. */
function heldRows(r: D1["raw"], dataset: string, run: string): StockRow[] {
  const parts = r
    .prepare("select part, body from parts where dataset = ? and run_id = ? and part <> 'meta'")
    .all(dataset, run) as { part: string; body: string }[];
  return parts.flatMap((p) => (JSON.parse(p.body) as { rows: StockRow[] }).rows);
}

/** Replace a dataset's parts with the layout of these rows (more rows mean more slices). */
function republish(r: D1["raw"], dataset: string, run: string, rows: StockRow[], asOf: string) {
  r.prepare("delete from parts where dataset = ? and run_id = ?").run(dataset, run);
  const put = r.prepare("insert into parts (dataset, run_id, part, body) values (?,?,?,?)");
  for (const p of stockParts(rows, asOf)) put.run(dataset, run, p.part, JSON.stringify(p.body));
}

export function seedFull(d1: D1, opts: { stocks?: number } = {}): { stocks: number } {
  const target = opts.stocks ?? FULL_STOCKS;
  const r = d1.raw;
  const have = (
    r.prepare("select rows from pointers where dataset = 'universe'").get() as
      | { rows: number }
      | undefined
  )?.rows;
  if (have === undefined) throw new Error("seedFull runs after seedScreens");
  const asOf = (
    r.prepare("select as_of from pointers where dataset = 'universe'").get() as { as_of: string }
  ).as_of.slice(0, 10);
  const extra = Math.max(0, target - have);
  r.exec("begin");
  try {
    const universe = heldRows(r, "universe", "demo-universe");
    const facts = heldRows(r, "facts", "demo-facts");
    // Facts are also still read from the old store by the facts routes (#303); its rows follow until then.
    const f = r.prepare(
      "insert into dataset_rows (dataset, run_id, seq, body) values ('facts','demo-facts',?,?)",
    );
    for (let i = 0; i < extra; i++) {
      const symbol = fullSymbol(i);
      const name = `Invented Company ${symbol}`;
      universe.push({
        id: `NSE:${symbol}`,
        symbol,
        exchange: "NSE",
        segment: "NSE",
        name,
        isin: `DEMO${String(have + i).padStart(8, "0")}`,
        aliases: `${name.toLowerCase()}|${symbol.toLowerCase()}`,
        status: "listed",
      });
      const fact = {
        id: `NSE:${symbol}`,
        symbol,
        exchange: "NSE",
        name,
        sector: "Energy",
        as_of: asOf,
        pe: 10 + (i % 30),
        pe_sector: 18,
        pb: 1 + (i % 7) / 10,
        market_cap_cr: 500 + i,
      };
      facts.push(fact);
      f.run(have + i, JSON.stringify(fact));
    }
    republish(r, "universe", "demo-universe", universe, asOf);
    republish(r, "facts", "demo-facts", facts, asOf);
    r.prepare("update pointers set rows = rows + ? where dataset in ('universe','facts')").run(
      extra,
    );
    r.exec("commit");
  } catch (e) {
    r.exec("rollback");
    throw e;
  }
  return { stocks: have + extra };
}
