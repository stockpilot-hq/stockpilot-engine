// Rows read, measured locally. Cloudflare bills D1 by rows read (brief D11), but the local SQLite adapter reports
// `rows_read: 0`. This wrapper estimates it from SQLite's own query plan, statement by statement:
//   SCAN <table>                    reads every row of the table;
//   SEARCH <table> USING ... (a=?)  reads the rows that share the equal-matched key prefix (the table's average group),
//                                   or one row when the whole key is matched;
//   a range on the key              reads about as many rows as it returns;
//   a range on the key column right after the matched prefix (symbol=? and exchange=? and date>?) reads the range only;
//   a LIMIT with no sort step       stops after that many rows (D1 reads no more than it hands back), so a search
//                                   costs at most the limit.
// A statement never counts less than the rows it returned. The estimate is a guide for the budget test, not D1's bill.
import { SqliteD1 } from "../../../adapters/src/core";

type Row = Record<string, unknown>;
const SELECT = /^\s*(select|with)\b/i;
const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class MeasuredD1 extends SqliteD1 {
  /** Rows read by each select, in order. */
  log: { sql: string; rows: number }[] = [];
  get rowsRead(): number {
    return this.log.reduce((n, s) => n + s.rows, 0);
  }
  reset() {
    this.log = [];
    this.done = 0;
    this.deepest = 0;
  }

  // Sequential round trips. Every call to the database (a statement's all/first/run/raw, a batch, an exec) is one
  // trip. A trip that starts after another one finished is one deeper; trips started together (Promise.all) share a
  // depth. `trips` is the deepest chain a request made: what it waits for, one trip after another.
  private done = 0;
  private deepest = 0;
  get trips(): number {
    return this.deepest;
  }
  private async trip<T>(f: () => Promise<T>): Promise<T> {
    const depth = this.done + 1;
    this.deepest = Math.max(this.deepest, depth);
    try {
      return await f();
    } finally {
      this.done = Math.max(this.done, depth);
    }
  }
  override async batch(statements: Parameters<SqliteD1["batch"]>[0]) {
    return this.trip(() => super.batch(statements));
  }
  override async exec(sql: string) {
    return this.trip(() => super.exec(sql));
  }

  /** A real table or view. A subquery's alias is not: the plan lists the tables inside it on their own lines. */
  private isTable(name: string): boolean {
    return (
      ident.test(name) &&
      this.raw
        .prepare("select 1 from sqlite_master where name = ? and type in ('table','view')")
        .get(name) !== undefined
    );
  }
  private tableRows(table: string): number {
    if (!this.isTable(table)) return 0;
    return (this.raw.prepare(`select count(*) as n from "${table}"`).get() as { n: number }).n;
  }
  private groupSize(table: string, cols: string[]): number {
    if (!this.isTable(table) || cols.some((c) => !ident.test(c))) return 0;
    const key = cols.map((c) => `"${c}"`).join(" || '|' || ");
    const r = this.raw
      .prepare(`select count(*) as n, count(distinct ${key}) as d from "${table}"`)
      .get() as { n: number; d: number };
    return r.d === 0 ? 0 : Math.ceil(r.n / r.d);
  }
  private keyCols(table: string, using: string): string[] {
    // the columns of a named index, or of the primary key
    if (/PRIMARY KEY/.test(using))
      return (this.raw.prepare(`pragma table_info("${table}")`).all() as Row[])
        .filter((c) => Number(c.pk) > 0)
        .map((c) => String(c.name));
    const name = /INDEX (\S+)/.exec(using)?.[1];
    return name
      ? (this.raw.prepare(`pragma index_info("${name}")`).all() as Row[]).map((c) => String(c.name))
      : [];
  }

  /** Estimated rows one select reads, given what it returned. */
  estimate(sql: string, binds: unknown[], returned: number): number {
    let plan: Row[];
    try {
      plan = this.raw.prepare(`explain query plan ${sql}`).all(...(binds as never[])) as Row[];
    } catch {
      return returned;
    }
    // The plan names a table by its alias; map `from t a` / `join t as a` back to the table.
    const alias = new Map<string, string>();
    for (const m of sql.matchAll(/\b(?:from|join)\s+"?(\w+)"?(?:\s+(?:as\s+)?"?(\w+)"?)?/gi)) {
      const [, table, a] = m as unknown as [string, string, string?];
      alias.set(table, table);
      if (a && !/^(where|join|left|inner|on|group|order|limit|union|cross|natural|using)$/i.test(a))
        alias.set(a, table);
    }
    const real = (n: string) => alias.get(n) ?? n;
    // A LIMIT is honoured only when the plan has no sort of its own: then rows come off the index in order and stop.
    const sorted = plan.some((p) => /TEMP B-TREE/.test(String(p.detail)));
    const lim = /\blimit\s+(\d+|\?)\s*$/i.exec(sql.trim())?.[1];
    const limit = sorted
      ? undefined
      : lim === "?"
        ? Number(binds.at(-1))
        : lim !== undefined
          ? Number(lim)
          : undefined;
    let total = 0;
    for (const p of plan) {
      const d = String(p.detail).replace(/ LEFT-JOIN$/, ""); // the plan marks the inner side of a left join
      const scan = /^SCAN (\S+)/.exec(d);
      if (scan) {
        total += this.tableRows(real(scan[1] as string));
        continue;
      }
      const search = /^SEARCH (\S+) USING (.*?)(?: \((.*)\))?$/.exec(d);
      if (!search) continue;
      const [, alias0, using, terms = ""] = search as unknown as [string, string, string, string?];
      const table = real(alias0);
      if (!this.isTable(table)) continue;
      const eq = [...terms.matchAll(/(\w+)=\?/g)].map((m) => m[1] as string);
      const range = /[<>]/.test(terms);
      if (range && eq.length === 0) continue; // about as many as returned
      const key = this.keyCols(table, using).filter((c) => c !== "rowid");
      const rangeCols = [...terms.matchAll(/(\w+)\s*[<>]/g)].map((m) => m[1] as string);
      const next = key[eq.length];
      if (range && next !== undefined && rangeCols.includes(next)) continue; // only the rows in the range
      if (/INTEGER PRIMARY KEY/.test(using) || (key.length > 0 && eq.length >= key.length)) {
        total += 1;
        continue;
      }
      const group = this.groupSize(table, eq);
      total += limit !== undefined && Number.isFinite(limit) ? Math.min(group, limit) : group;
    }
    return Math.max(returned, total);
  }

  // biome-ignore lint/suspicious/noExplicitAny: the wrapper forwards whatever the real statement takes
  prepare(sql: string): any {
    const stmt = super.prepare(sql);
    const select = SELECT.test(sql);
    const seen = (binds: unknown[], returned: number) => {
      if (select) this.log.push({ sql, rows: this.estimate(sql, binds, returned) });
    };
    const wrap = (target: typeof stmt, binds: unknown[]) =>
      new Proxy(target, {
        get: (t, k, r) => {
          const v = Reflect.get(t, k, r);
          if (k === "bind")
            return (...a: unknown[]) =>
              wrap(
                (v as (...x: unknown[]) => typeof stmt).apply(t, a),
                a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x)),
              );
          if (k === "all")
            return (...x: unknown[]) =>
              this.trip(async () => {
                const out = await (v as (...y: unknown[]) => Promise<{ results: unknown[] }>).apply(
                  t,
                  x,
                );
                seen(binds, out.results.length);
                return out;
              });
          if (k === "first")
            return (...x: unknown[]) =>
              this.trip(async () => {
                const out = await (v as (...y: unknown[]) => Promise<unknown>).apply(t, x);
                seen(binds, out ? 1 : 0);
                return out;
              });
          if (k === "raw")
            return (...x: unknown[]) =>
              this.trip(async () => {
                const out = await (v as (...y: unknown[]) => Promise<unknown[]>).apply(t, x);
                seen(binds, out.length);
                return out;
              });
          if (k === "run")
            return (...x: unknown[]) =>
              this.trip(() => (v as (...y: unknown[]) => Promise<unknown>).apply(t, x));
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
    return wrap(stmt, []);
  }
}
