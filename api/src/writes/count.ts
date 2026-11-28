// The one wrapper every D1 write goes through. Cloudflare allows 100,000 written rows a day for the whole account;
// this counts the rows the database itself reports written (`meta.rows_written`, indexes included), per IST day,
// and answers "how much of today is spent" for the guard, /api/health and Admin.
//
// Counting must not double the writes it counts: rows are added to a total held in memory and flushed to
// `write_count` as one upsert when 25 rows or 20 seconds have gathered (and when the day turns). An isolate that is
// evicted loses at most that tail, so the count can read a little low, never high.
import { D1_DAILY_WRITES, NON_URGENT_WRITE_LIMIT } from "@stockpilot/contract";
import type { D1Like } from "../app";

const IST_MS = 5.5 * 3600 * 1000;
const day = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const istStamp = (d: Date) => `${new Date(d.getTime() + IST_MS).toISOString().slice(0, 19)}+05:30`;

export type WriteStatus = {
  day: string;
  used: number;
  limit: number;
  guard_at: number;
  state: "ok" | "guarding" | "full";
};

export type WriteCounter = {
  /** Rows written today (flushed total plus what this isolate still holds). */
  used(): Promise<number>;
  status(): Promise<WriteStatus>;
  /** True when non-urgent writes must be refused: today's count is past the guard line. */
  guarding(): Promise<boolean>;
  flush(): Promise<void>;
  /** Add rows by hand (a write the wrapper cannot see, e.g. `exec`). */
  add(rows: number): Promise<void>;
};

type Meta = { meta?: { rows_written?: number; changes?: number } } | undefined | null;
const written = (r: Meta): number => {
  const w = r?.meta?.rows_written;
  return typeof w === "number" && w > 0 ? w : 0;
};

type Inner = {
  bind(...v: unknown[]): Inner;
  run(): Promise<unknown>;
  all(): Promise<unknown>;
  first(c?: string): Promise<unknown>;
  raw(...a: unknown[]): Promise<unknown>;
};

export type Options = { now?: () => Date; flushRows?: number; flushMs?: number };

type Counted = ReturnType<typeof wrap>;
const wrapped = new WeakMap<object, Counted>();

/** The counted view of a database. The same wrapper comes back for the same database, so the Worker's app and its queue consumer share one count. */
export function countedD1(d1: D1Like, opts: Options = {}) {
  if (d1 && (d1 as { counter?: WriteCounter }).counter && (d1 as { counted?: boolean }).counted)
    return d1 as Counted;
  let w = wrapped.get(d1);
  if (!w) {
    w = wrap(d1, opts);
    wrapped.set(d1, w);
  } else if (opts.now) w.setNow(opts.now);
  return w;
}

function wrap(d1: D1Like, opts: Options) {
  let now = opts.now ?? (() => new Date());
  const flushRows = opts.flushRows ?? 25;
  const flushMs = opts.flushMs ?? 20_000;
  let pending = 0;
  let pendingDay = day(now());
  let lastFlush = now().getTime();
  let flushing: Promise<void> | undefined;

  const flush = async (): Promise<void> => {
    await flushing;
    if (pending <= 0) return;
    const n = pending;
    const d = pendingDay;
    pending = 0;
    lastFlush = now().getTime();
    const p = (async () => {
      try {
        // the upsert itself writes one row: counted with the rest
        await d1
          .prepare(
            "insert into write_count (day, rows, updated_at) values (?, ?, ?) on conflict(day) do update set rows = rows + excluded.rows, updated_at = excluded.updated_at",
          )
          .bind(d, n + 1, istStamp(now()))
          .run();
      } catch {
        // the table is not there yet (first boot) or the database refuses writes: keep the rows for the next flush
        if (day(now()) === d) pending += n;
      }
    })();
    flushing = p;
    await p;
    if (flushing === p) flushing = undefined;
  };

  const add = async (rows: number): Promise<void> => {
    if (rows <= 0) return;
    const today = day(now());
    if (today !== pendingDay) {
      await flush();
      pendingDay = today;
    }
    pending += rows;
    if (pending >= flushRows || now().getTime() - lastFlush >= flushMs) await flush();
  };

  const used = async (): Promise<number> => {
    const today = day(now());
    let stored = 0;
    try {
      const r = (await d1
        .prepare("select rows from write_count where day = ?")
        .bind(today)
        .first()) as { rows: number } | null;
      stored = r?.rows ?? 0;
    } catch {
      stored = 0;
    }
    return stored + (pendingDay === today ? pending : 0);
  };
  const status = async (): Promise<WriteStatus> => {
    const n = await used();
    return {
      day: day(now()),
      used: n,
      limit: D1_DAILY_WRITES,
      guard_at: NON_URGENT_WRITE_LIMIT,
      state: n >= D1_DAILY_WRITES ? "full" : n >= NON_URGENT_WRITE_LIMIT ? "guarding" : "ok",
    };
  };
  const counter: WriteCounter = {
    used,
    status,
    guarding: async () => (await used()) >= NON_URGENT_WRITE_LIMIT,
    flush,
    add,
  };

  class Stmt {
    constructor(readonly inner: Inner) {}
    bind(...v: unknown[]) {
      return new Stmt(this.inner.bind(...v));
    }
    async run() {
      const r = await this.inner.run();
      await add(written(r as Meta));
      return r;
    }
    async all() {
      const r = await this.inner.all();
      await add(written(r as Meta));
      return r;
    }
    first(c?: string) {
      return this.inner.first(c);
    }
    raw(...a: unknown[]) {
      return this.inner.raw(...a);
    }
  }
  const unwrap = (s: unknown) => (s instanceof Stmt ? s.inner : s);

  return {
    counted: true as const,
    counter,
    inner: d1 as D1Like,
    setNow(f: () => Date) {
      now = f;
    },
    prepare(sql: string) {
      return new Stmt(d1.prepare(sql));
    },
    async batch(statements: unknown[]) {
      if (statements.length === 0) return [];
      const out = (await d1.batch(statements.map(unwrap))) as Meta[];
      await add(out.reduce((n: number, r) => n + written(r), 0));
      return out;
    },
    exec(sql: string) {
      return d1.exec(sql);
    },
  };
}
