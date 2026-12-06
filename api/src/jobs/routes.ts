// The model gate: a Job asks before spending a model call, and stores the answer after. Signed, no budget (#251).
import { ModelAnswerRequest, ModelClaimRequest } from "@stockpilot/contract";
import { Hono } from "hono";
import { type Ctx, rawBody } from "../app";
import { claimModel, storeAnswer } from "./models";

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export function modelRoutes(ctx: Ctx) {
  const app = new Hono();

  app.post("/api/model/claim", ctx.guard.ingest, async (c) => {
    const req = ModelClaimRequest.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    const r = await claimModel(ctx, {
      kind: req.data.kind,
      model: req.data.model,
      brief: req.data.brief_hash,
    });
    if (r.cached) return c.json({ cached: true, answer: r.answer });
    return c.json({ cached: false });
  });

  app.post("/api/model/answer", ctx.guard.ingest, async (c) => {
    const req = ModelAnswerRequest.safeParse(parse(rawBody(c)));
    if (!req.success) return c.json({ error: "bad body" }, 400);
    await storeAnswer(ctx, {
      kind: req.data.kind,
      model: req.data.model,
      brief: req.data.brief_hash,
      answer: req.data.answer,
    });
    return c.json({ ok: true });
  });

  return app;
}

export default function routes(ctx: Ctx) {
  return modelRoutes(ctx);
}
