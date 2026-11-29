// Reading what was published: a dataset's current run to the screens, and the engine's release
// files passed through with content-hashed names and year-long caching. The bundle holds no data.
import { type Context, Hono } from "hono";
import type { Ctx } from "../app";
import { type Datasets, defaultDatasets, lookup, servePane } from "../publish/lib";

export const DATA_BASE =
  "https://github.com/stockpilot-hq/stockpilot-engine/releases/download/data";
export const FILE_NAME = /^[a-z][a-z0-9_]*\.[0-9a-f]{12}\.json$/;

const gzipFile = (b64: string) =>
  new Response(
    Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)),
    {
      headers: {
        "content-type": "application/json",
        "content-encoding": "gzip",
        "cache-control": "public, max-age=31536000, immutable",
      },
    },
  );

export function dataRoutes(ctx: Ctx, opts: { datasets?: Datasets; fetch?: typeof fetch } = {}) {
  const all = opts.datasets ?? defaultDatasets;
  const app = new Hono();

  const read = async (c: Context) => {
    const ds = lookup(all, c.req.param("dataset") ?? "");
    if (!ds) return c.json({ error: "no such dataset" }, 404);
    const previous = c.req.query("run") === "previous";
    return servePane(
      ctx,
      c,
      ds,
      async (p) => {
        const runId = previous ? p?.previousRunId : p?.runId;
        const rows =
          runId && !p?.file
            ? (
                (await ctx.d1
                  .prepare(
                    "select body from dataset_rows where dataset = ? and run_id = ? order by seq",
                  )
                  .bind(ds.name, runId)
                  .all()) as { results: { body: string }[] }
              ).results.map((x) => JSON.parse(x.body) as unknown)
            : [];
        return {
          dataset: ds.name,
          run_id: runId ?? null,
          as_of: p?.asOf ?? null,
          published_at: p?.publishedAt ?? null,
          rows,
          file: p?.file ? `/data/${p.file}` : null,
          summary: p?.summary ?? {},
        };
      },
      previous ? "previous" : "",
    );
  };
  app.get("/api/data/:dataset", ctx.guard.person, read);
  // The same read for Jobs, which sign their calls instead of signing in (screen and market read the facts).
  app.get("/api/job-data/:dataset", ctx.guard.ingest, read);

  app.get("/data/:file", async (c) => {
    const name = c.req.param("file");
    if (!FILE_NAME.test(name)) return c.json({ error: "not found" }, 404);
    // The stock list lives in the database as one row (gzip), read once and then cached for a year by name.
    if (name.startsWith("stocklist.")) {
      const f = (await ctx.d1
        .prepare("select body from stocklist_files where name = ?")
        .bind(name)
        .first()) as { body: string } | null;
      if (!f) return c.json({ error: "not found" }, 404);
      return gzipFile(f.body);
    }
    // Every other file dataset (screen) is stored the same way, by name, in dataset_files.
    const stored = (await ctx.d1
      .prepare("select body from dataset_files where name = ?")
      .bind(name)
      .first()) as { body: string } | null;
    if (stored) return gzipFile(stored.body);
    const base = (ctx.env as Record<string, string | undefined>).DATA_BASE_URL ?? DATA_BASE;
    const up = await (opts.fetch ?? fetch)(`${base}/${name}`);
    if (!up.ok)
      return new Response(JSON.stringify({ error: "not found" }), {
        status: 404,
        headers: { "cache-control": "no-store", "content-type": "application/json" },
      });
    return new Response(up.body, {
      headers: {
        "content-type": "application/json",
        // The name carries the content's hash, so the file never changes under it.
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  });

  return app;
}

export default function routes(ctx: Ctx) {
  return dataRoutes(ctx);
}
