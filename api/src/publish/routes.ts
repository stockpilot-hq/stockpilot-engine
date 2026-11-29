// The publishing door (decisions §2): rows arrive tagged with a run id and their provenance, are
// staged, and become what screens read only when the run finishes and its checks pass, by moving the
// dataset's pointer in one write. A failed run leaves the last good run served.
import {
  D1_DAILY_WRITES,
  type Dataset,
  DOOR_WRITE_SHARE,
  PartsRequest,
  PublishFinishRequest,
  PublishRowsRequest,
  ROWS_LIMIT,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, istDay, istText, rawBody } from "../app";
import { type Datasets, defaultDatasets, forget, lookup } from "./lib";
import { PartError, writeParts } from "./parts";

const IDENT = /^[a-z][a-z0-9_]*$/;
const HELD_KEPT = 200;
const CHUNK = 20;
const FILE_MAX = 3_000_000; // base64 characters of one gzip file (a row in D1 holds up to 2 MB)

type RunRow = {
  status: string;
  as_of: string;
  accepted: number;
  held: number;
  refused: number;
  base_run_id: string | null;
};

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

/** First reason a row fails: its schema, then the dataset's own row check. */
function holdReason(
  ds: Dataset,
  row: Record<string, unknown>,
): { ok: true; row: Record<string, unknown> } | { ok: false; reason: string } {
  const p = ds.row.safeParse(row);
  if (!p.success) {
    const i = p.error.issues[0];
    return { ok: false, reason: `${i?.path.join(".") || "row"}: ${i?.message ?? "invalid"}` };
  }
  const data = p.data as Record<string, unknown>;
  const reason = ds.rowCheck?.(data) ?? null;
  return reason ? { ok: false, reason } : { ok: true, row: data };
}

export function publishRoutes(ctx: Ctx, all: Datasets = defaultDatasets) {
  const app = new Hono();
  const door = (name: string) => {
    const ds = lookup(all, name);
    return ds && IDENT.test(ds.table) ? ds : undefined;
  };
  const doorUsedToday = async (day: string) => {
    const r = (await ctx.d1
      .prepare("select coalesce(sum(writes), 0) as n from write_budget where day = ?")
      .bind(day)
      .first()) as { n: number } | null;
    return r?.n ?? 0;
  };
  const run = async (dataset: string, runId: string) =>
    (await ctx.d1
      .prepare(
        "select status, as_of, accepted, held, refused, base_run_id from runs where dataset = ? and run_id = ?",
      )
      .bind(dataset, runId)
      .first()) as RunRow | null;

  app.post("/api/publish/rows", ctx.guard.ingest, async (c) => {
    const req = PublishRowsRequest.safeParse(parse(rawBody(c)));
    if (!req.success) {
      const i = req.error.issues[0];
      return c.json(
        { error: `bad body: ${i?.path.join(".") || "body"} ${i?.message ?? ""}`.trim() },
        400,
      );
    }
    const b = req.data;
    const ds = door(b.dataset);
    if (!ds) return c.json({ error: "dataset not allowed" }, 403);
    if (ds.delivery === "file")
      return c.json({ error: "this dataset publishes one file per run, not rows" }, 422);

    const day = istDay(ctx.now());
    const existing = await run(ds.name, b.run_id);
    if (existing && existing.status !== "running")
      return c.json({ error: "run already finished" }, 409);
    const base = (existing?.accepted ?? 0) + (existing?.held ?? 0) + (existing?.refused ?? 0);
    const limit = ds.rowsLimit ?? ROWS_LIMIT;
    if ((existing?.accepted ?? 0) + b.rows.length > limit)
      return c.json({ error: `over ${limit} rows: publish one file per run instead` }, 413);

    // Row checks hold a row back with its reason; the run goes on.
    const good: { seq: number; row: Record<string, unknown> }[] = [];
    const held: { seq: number; reason: string; row: unknown }[] = [];
    b.rows.forEach((r, i) => {
      const v = holdReason(ds, r);
      if (v.ok) good.push({ seq: base + i, row: v.row });
      else held.push({ seq: base + i, reason: v.reason, row: r });
    });

    const dayUsed =
      (
        (await ctx.d1
          .prepare("select writes from write_budget where day = ? and dataset = ?")
          .bind(day, ds.name)
          .first()) as { writes: number } | null
      )?.writes ?? 0;
    const room = Math.max(0, ds.writeBudget - dayUsed);
    const doorRoom = Math.max(
      0,
      Math.floor(D1_DAILY_WRITES * DOOR_WRITE_SHARE) - (await doorUsedToday(day)),
    );
    const keptHeld = held.slice(0, HELD_KEPT);
    // Rows identical to the same seq of the run being served are not written again: the run holds only what changed,
    // and `finish` carries the rest forward. Once a row has been held back the run stages everything (a held row's seq
    // must not take an old row's place).
    const baseId =
      existing?.base_run_id ??
      (
        (await ctx.d1
          .prepare("select run_id from pointers where dataset = ?")
          .bind(ds.name)
          .first()) as { run_id: string } | null
      )?.run_id ??
      null;
    const sameBefore = new Set<number>();
    if (baseId && held.length === 0 && (existing?.held ?? 0) === 0)
      for (let i = 0; i < good.length; i += CHUNK) {
        const part = good.slice(i, i + CHUNK);
        const have = (await ctx.d1
          .prepare(
            `select seq, body from dataset_rows where dataset = ? and run_id = ? and seq in (${part.map(() => "?").join(",")})`,
          )
          .bind(ds.name, baseId, ...part.map((r) => r.seq))
          .all()) as { results: { seq: number; body: string }[] };
        const bodies = new Map(have.results.map((x) => [x.seq, x.body]));
        for (const r of part)
          if (bodies.get(r.seq) === JSON.stringify(r.row)) sameBefore.add(r.seq);
      }
    // The budget counts rows that are written; rows identical to the served run cost nothing and always go through.
    let budgetLeft = Math.max(0, Math.min(room, doorRoom) - keptHeld.length);
    const take: typeof good = [];
    for (const r of good) {
      if (sameBefore.has(r.seq)) take.push(r);
      else if (budgetLeft > 0) {
        take.push(r);
        budgetLeft--;
      }
    }
    const refused = good.length - take.length;
    const staged = take.filter((r) => !sameBefore.has(r.seq));

    const statements = [
      ctx.d1
        .prepare(
          "insert into runs (dataset, run_id, status, source, fetched_at, as_of, started_at, base_run_id) values (?, ?, 'running', ?, ?, ?, ?, ?) on conflict(dataset, run_id) do nothing",
        )
        .bind(ds.name, b.run_id, b.source, b.fetched_at, b.as_of, istText(ctx.now()), baseId),
    ];
    for (let i = 0; i < staged.length; i += CHUNK) {
      const part = staged.slice(i, i + CHUNK);
      statements.push(
        ctx.d1
          .prepare(
            `insert or replace into dataset_rows (dataset, run_id, seq, body) values ${part.map(() => "(?, ?, ?, ?)").join(", ")}`,
          )
          .bind(...part.flatMap((r) => [ds.name, b.run_id, r.seq, JSON.stringify(r.row)])),
      );
    }
    for (const h of keptHeld)
      statements.push(
        ctx.d1
          .prepare(
            "insert or replace into held_rows (dataset, run_id, seq, reason, body) values (?, ?, ?, ?, ?)",
          )
          .bind(ds.name, b.run_id, h.seq, h.reason, JSON.stringify(h.row).slice(0, 2000)),
      );
    statements.push(
      ctx.d1
        .prepare(
          "update runs set accepted = accepted + ?, held = held + ?, refused = refused + ? where dataset = ? and run_id = ?",
        )
        .bind(take.length, held.length, refused, ds.name, b.run_id),
    );
    const spent = staged.length + keptHeld.length;
    if (spent > 0)
      statements.push(
        ctx.d1
          .prepare(
            "insert into write_budget (day, dataset, writes) values (?, ?, ?) on conflict(day, dataset) do update set writes = writes + excluded.writes",
          )
          .bind(day, ds.name, spent),
      );
    await ctx.d1.batch(statements);

    if (refused > 0 && take.length === 0)
      return c.json({ error: "daily write budget reached", held_back: held.length }, 429);
    return c.json({ accepted: take.length, held_back: held.length + refused });
  });

  // For a `delivery: file` dataset's Job: the run's file as one gzip (base64), stored under its content-hashed name before
  // the run finishes and served at /data/<name>. The name must carry the hash of the uncompressed JSON; the newest two
  // files of the dataset are kept.
  app.post("/api/publish/file", ctx.guard.ingest, async (c) => {
    const b = parse(rawBody(c)) as
      | { dataset?: string; name?: string; sha256?: string; run_id?: string; gz_b64?: string }
      | undefined;
    if (!b?.dataset || !b.name || !b.sha256 || !b.run_id || !b.gz_b64 || b.gz_b64.length > FILE_MAX)
      return c.json({ error: "bad body" }, 400);
    const ds = door(b.dataset);
    if (!ds) return c.json({ error: "dataset not allowed" }, 403);
    if (ds.delivery !== "file")
      return c.json({ error: "this dataset publishes rows, not a file" }, 422);
    if (b.name !== `${ds.name}.${b.sha256.slice(0, 12)}.json`)
      return c.json({ error: "the file's name does not carry its hash" }, 400);
    let text: string;
    try {
      const gz = Uint8Array.from(atob(b.gz_b64), (ch) => ch.charCodeAt(0));
      text = await new Response(
        new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip")),
      ).text();
    } catch {
      return c.json({ error: "bad file" }, 400);
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    const hex = [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("");
    if (hex !== b.sha256) return c.json({ error: "the hash does not match the file" }, 400);
    if (parse(text) === undefined) return c.json({ error: "bad file" }, 400);
    await ctx.d1.batch([
      ctx.d1
        .prepare(
          "insert into dataset_files (name, dataset, run_id, body, stored_at) values (?, ?, ?, ?, ?) on conflict(name) do update set run_id = excluded.run_id, body = excluded.body, stored_at = excluded.stored_at",
        )
        .bind(b.name, ds.name, b.run_id, b.gz_b64, istText(ctx.now())),
      ctx.d1
        .prepare(
          "delete from dataset_files where dataset = ? and name not in (select name from dataset_files where dataset = ? order by stored_at desc, name limit 2)",
        )
        .bind(ds.name, ds.name),
    ]);
    return c.json({ stored: b.name });
  });

  app.post("/api/publish/finish", ctx.guard.ingest, async (c) => {
    const req = PublishFinishRequest.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const b = req.data;
    const ds = door(b.dataset);
    if (!ds) return c.json({ error: "dataset not allowed" }, 403);
    const isFile = ds.delivery === "file";
    if (isFile !== Boolean(b.file))
      return c.json(
        {
          error: isFile
            ? "this dataset publishes one file per run"
            : "this dataset publishes rows, not a file",
        },
        422,
      );

    let r = await run(ds.name, b.run_id);
    if (isFile && !r) {
      if (!b.source || !b.fetched_at || !b.as_of)
        return c.json({ error: "bad body: a file run needs source, fetched_at and as_of" }, 400);
      await ctx.d1
        .prepare(
          "insert into runs (dataset, run_id, status, source, fetched_at, as_of, started_at) values (?, ?, 'running', ?, ?, ?, ?)",
        )
        .bind(ds.name, b.run_id, b.source, b.fetched_at, b.as_of, istText(ctx.now()))
        .run();
      r = await run(ds.name, b.run_id);
    }
    if (!r) return c.json({ error: "no such run" }, 404);
    if (r.status !== "running") return c.json({ error: "run already finished" }, 409);

    // The run's verdict: a reason fails it and leaves the last good run served.
    const held = isFile ? (b.held_back ?? 0) : r.held;
    const rowCount = isFile ? (b.file?.rows ?? 0) : r.accepted;
    let reason: string | null = null;
    // Rows that arrived identical to the served run were not staged (see /rows). Work out what the run really holds.
    let carry: "none" | "all" | "some" = "none";
    let baseRows = 0;
    if (!isFile) {
      const staged = (
        (await ctx.d1
          .prepare("select count(*) as n from dataset_rows where dataset = ? and run_id = ?")
          .bind(ds.name, b.run_id)
          .first()) as { n: number }
      ).n;
      if (staged < r.accepted) {
        const served = (await ctx.d1
          .prepare("select run_id, rows from pointers where dataset = ?")
          .bind(ds.name)
          .first()) as { run_id: string; rows: number } | null;
        baseRows = served?.rows ?? 0;
        if (!r.base_run_id || served?.run_id !== r.base_run_id)
          reason = "the served run changed while this run was being sent; run it again";
        else if (r.held > HELD_KEPT)
          reason = "too many rows were held back to carry the unchanged rows forward; run it again";
        else if (staged === 0 && r.held === 0 && r.refused === 0 && r.accepted === baseRows)
          carry = "all";
        else carry = "some";
      }
    }
    if (reason) {
      // fall through to the failure path below
    } else if (b.file && b.file.name !== `${ds.name}.${b.file.sha256.slice(0, 12)}.json`)
      reason = "the file's name does not carry its hash";
    else if (r.refused > 0) reason = `${r.refused} rows were refused by the write budget`;
    else if (rowCount === 0) reason = "the run holds no rows";
    else if (held + rowCount > 0 && held / (held + rowCount) > (ds.heldBackLimit ?? 0.2))
      reason = `${held} of ${held + rowCount} rows were held back, over the limit`;
    if (!reason && carry === "some") {
      await ctx.d1
        .prepare(
          `insert into dataset_rows (dataset, run_id, seq, body)
           select dataset, ?, seq, body from dataset_rows where dataset = ? and run_id = ? and seq < ?
             and seq not in (select seq from dataset_rows where dataset = ? and run_id = ?)
             and seq not in (select seq from held_rows where dataset = ? and run_id = ?)`,
        )
        .bind(
          b.run_id,
          ds.name,
          r.base_run_id,
          r.accepted + r.held + r.refused,
          ds.name,
          b.run_id,
          ds.name,
          b.run_id,
        )
        .run();
      const have = (
        (await ctx.d1
          .prepare("select count(*) as n from dataset_rows where dataset = ? and run_id = ?")
          .bind(ds.name, b.run_id)
          .first()) as { n: number }
      ).n;
      if (have !== r.accepted)
        reason = "the unchanged rows could not be carried forward whole; run it again";
    }
    if (!reason && ds.runCheck) {
      const rows = isFile
        ? undefined
        : (
            (await ctx.d1
              .prepare(
                "select body from dataset_rows where dataset = ? and run_id = ? order by seq",
              )
              .bind(ds.name, carry === "all" ? r.base_run_id : b.run_id)
              .all()) as {
              results: { body: string }[];
            }
          ).results.map((x) => JSON.parse(x.body) as Record<string, unknown>);
      reason = ds.runCheck({ rowCount, rows, summary: b.summary ?? {} });
    }

    const serving = async () => {
      const p = (await ctx.d1
        .prepare("select run_id, as_of from pointers where dataset = ?")
        .bind(ds.name)
        .first()) as { run_id: string; as_of: string } | null;
      return p ? { run_id: p.run_id, as_of: p.as_of } : null;
    };
    const now = istText(ctx.now());
    if (reason) {
      await ctx.d1.batch([
        ctx.d1
          .prepare(
            "update runs set status = 'failed', error = ?, finished_at = ? where dataset = ? and run_id = ?",
          )
          .bind(reason, now, ds.name, b.run_id),
        ctx.d1
          .prepare("delete from dataset_rows where dataset = ? and run_id = ?")
          .bind(ds.name, b.run_id),
      ]);
      return c.json({ published: false, run_id: b.run_id, reason, serving: await serving() }, 422);
    }

    if (carry === "all") {
      // Nothing changed: the served rows stay where they are, only the pointer's dates and summary move. No row is rewritten
      // and no old run needs deleting. `carried` tells panes (and their ETag) that the answer moved while the run id did not.
      const summary = JSON.stringify({
        rows: rowCount,
        held_back: held,
        ...(b.summary ?? {}),
        carried: b.run_id,
      });
      await ctx.d1.batch([
        ctx.d1
          .prepare(
            "update pointers set as_of = ?, published_at = ?, summary = ? where dataset = ? and run_id = ?",
          )
          .bind(r.as_of, now, summary, ds.name, r.base_run_id),
        ctx.d1
          .prepare(
            "update runs set status = 'published', finished_at = ? where dataset = ? and run_id = ?",
          )
          .bind(now, ds.name, b.run_id),
      ]);
      forget(ctx, ds.name);
      return c.json({ published: true, run_id: b.run_id, reason: null, serving: await serving() });
    }

    const summary = JSON.stringify({ rows: rowCount, held_back: held, ...(b.summary ?? {}) });
    await ctx.d1.batch([
      // The one write that moves what screens read.
      ctx.d1
        .prepare(
          `insert into pointers (dataset, run_id, previous_run_id, as_of, published_at, rows, file, summary)
           values (?, ?, null, ?, ?, ?, ?, ?)
           on conflict(dataset) do update set previous_run_id = pointers.run_id, run_id = excluded.run_id,
             as_of = excluded.as_of, published_at = excluded.published_at, rows = excluded.rows,
             file = excluded.file, summary = excluded.summary`,
        )
        .bind(ds.name, b.run_id, r.as_of, now, rowCount, b.file?.name ?? null, summary),
      ctx.d1
        .prepare(
          "update runs set status = 'published', finished_at = ? where dataset = ? and run_id = ?",
        )
        .bind(now, ds.name, b.run_id),
      // Keep the current and the previous run (for change marks); older rows go.
      ctx.d1
        .prepare(
          "delete from dataset_rows where dataset = ? and run_id not in (select run_id from pointers where dataset = ? union select previous_run_id from pointers where dataset = ? and previous_run_id is not null)",
        )
        .bind(ds.name, ds.name, ds.name),
    ]);
    forget(ctx, ds.name);
    return c.json({ published: true, run_id: b.run_id, reason: null, serving: await serving() });
  });

  // For Admin: each dataset's current run and the rows held back with their reasons.
  app.get("/api/publish/runs", ctx.guard.person, async (c) => {
    const pointers = (await ctx.d1.prepare("select * from pointers order by dataset").all()) as {
      results: unknown[];
    };
    const recent = (await ctx.d1
      .prepare("select * from runs order by started_at desc limit 50")
      .all()) as { results: unknown[] };
    return c.json({ pointers: pointers.results, runs: recent.results });
  });
  app.get("/api/publish/held/:dataset", ctx.guard.person, async (c) => {
    const rows = (await ctx.d1
      .prepare(
        "select run_id, seq, reason, body from held_rows where dataset = ? order by run_id desc, seq limit 200",
      )
      .bind(c.req.param("dataset"))
      .all()) as { results: unknown[] };
    return c.json({ held: rows.results });
  });

  // Shared daily data as parts (brief D4): one batch of parts, with its row count declared (D13).
  app.post("/api/publish/parts", ctx.guard.ingest, async (c) => {
    const req = PartsRequest.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    try {
      return c.json(await writeParts(ctx, req.data));
    } catch (e) {
      if (e instanceof PartError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  return app;
}

export default function routes(ctx: Ctx) {
  return publishRoutes(ctx);
}
