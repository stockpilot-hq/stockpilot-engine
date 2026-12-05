// Upload door for the owner's statements (v3.3 #368). The page sends a file in pieces (POST /api/documents); the
// last piece to arrive starts the `documents` workflow with the upload id. The Job reads the pieces through the
// signed door (upload-chunk), ends the upload (upload-finish: status set, pieces deleted) and the page polls
// GET /api/documents/:id. No Python on the Worker: the Worker only stores text and starts a workflow.
import {
  UPLOAD_EXTENSIONS,
  UPLOAD_MAX_BYTES,
  UploadChunkRequest,
  UploadFinish,
  UploadPost,
  type UploadStatus,
} from "@stockpilot/contract";
import { Hono } from "hono";
import { type GithubBot, githubFromEnv } from "../../../adapters/src/github";
import { type Ctx, istText, rawBody } from "../app";
import { ENGINE_REPO } from "../schedule/dispatch";

export const DOCUMENTS_WORKFLOW = "run.yml"; // the one workflow every Job starts from (ADR 0026 B2)

type StatusRow = { id: string; state: string; message: string | null; counts_json: string | null };
const statusOf = (r: StatusRow): UploadStatus =>
  ({
    id: r.id,
    state: r.state,
    message: r.message,
    counts: r.counts_json ? JSON.parse(r.counts_json) : null,
  }) as UploadStatus;
const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};
/** Bytes a base64 text stands for. */
const bytesOf = (text: string) =>
  Math.floor((text.length * 3) / 4) - (text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0);

export function documentsRoutes(ctx: Ctx, opts: { github?: GithubBot } = {}) {
  const app = new Hono();
  const github = () => opts.github ?? githubFromEnv(ctx.env as Record<string, string | undefined>);
  const one = async <T>(sql: string, ...binds: unknown[]) =>
    (await ctx.d1
      .prepare(sql)
      .bind(...binds)
      .first()) as T | null;

  app.post("/api/documents", ctx.guard.person, async (c) => {
    const req = UploadPost.safeParse(parse(await c.req.text()));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const p = req.data;
    const ext = p.name.split(".").pop()?.toLowerCase() ?? "";
    if (
      !(UPLOAD_EXTENSIONS as readonly string[]).includes(ext) ||
      p.seq >= p.total ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(p.data)
    )
      return c.json({ error: "bad file" }, 400);
    const person =
      (c as unknown as { get(k: string): string | undefined }).get("person") ?? "owner";
    await ctx.d1
      .prepare(
        "insert or replace into uploads (id, seq, name, chunk, bytes, person, created_at) values (?,?,?,?,?,?,?)",
      )
      .bind(p.id, p.seq, p.name, p.data, bytesOf(p.data), person, istText(ctx.now()))
      .run();
    const got = await one<{ n: number; b: number }>(
      "select count(*) as n, coalesce(sum(bytes),0) as b from uploads where id = ?",
      p.id,
    );
    if ((got?.b ?? 0) > UPLOAD_MAX_BYTES) {
      await ctx.d1.prepare("delete from uploads where id = ?").bind(p.id).run();
      return c.json({ error: "file too big" }, 400);
    }
    const waiting: UploadStatus = { id: p.id, state: "waiting", message: null, counts: null };
    if ((got?.n ?? 0) < p.total) return c.json(waiting);
    // Every piece is here: the insert that wins starts the Job; a piece sent again does not.
    const mine = await ctx.d1
      .prepare("insert or ignore into upload_status (id, state) values (?, 'reading')")
      .bind(p.id)
      .run();
    if ((mine.meta?.changes ?? 0) > 0) {
      const bot = github();
      if (!bot) {
        await ctx.d1.prepare("delete from upload_status where id = ?").bind(p.id).run();
        return c.json({ error: "the dispatcher has no bot key yet" }, 503);
      }
      try {
        await bot.dispatchWorkflow({
          repo: ENGINE_REPO,
          workflow: DOCUMENTS_WORKFLOW,
          ref: "main",
          inputs: { jobs: "documents", subject: p.id },
        });
      } catch {
        await ctx.d1.prepare("delete from upload_status where id = ?").bind(p.id).run();
        return c.json({ error: "GitHub refused to start the reading. Send the file again." }, 502);
      }
    }
    const row = await one<StatusRow>("select * from upload_status where id = ?", p.id);
    return c.json(row ? statusOf(row) : waiting);
  });

  app.get("/api/documents/:id", ctx.guard.person, async (c) => {
    const row = await one<StatusRow>("select * from upload_status where id = ?", c.req.param("id"));
    return row ? c.json(statusOf(row)) : c.json({ error: "no such upload" }, 404);
  });

  app.post("/api/ingest/upload-chunk", ctx.guard.ingest, async (c) => {
    const req = UploadChunkRequest.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const total = await one<{ n: number }>(
      "select count(*) as n from uploads where id = ?",
      req.data.id,
    );
    const row = await one<{ chunk: string }>(
      "select chunk from uploads where id = ? and seq = ?",
      req.data.id,
      req.data.seq,
    );
    return c.json({ total: total?.n ?? 0, data: row?.chunk ?? null });
  });

  app.post("/api/ingest/upload-finish", ctx.guard.ingest, async (c) => {
    const req = UploadFinish.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const f = req.data;
    await ctx.d1.batch([
      ctx.d1
        .prepare(
          "insert or replace into upload_status (id, state, message, counts_json) values (?,?,?,?)",
        )
        .bind(f.id, f.state, f.message, f.counts ? JSON.stringify(f.counts) : null),
      ctx.d1.prepare("delete from uploads where id = ?").bind(f.id),
    ]);
    return c.json({ ok: true });
  });

  return app;
}

export default (ctx: Ctx) => documentsRoutes(ctx);
