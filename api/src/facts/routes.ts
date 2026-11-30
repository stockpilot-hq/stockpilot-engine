// GET /api/facts/:symbol: one stock's facts (metrics, sector comparison, plain sentences in both languages and the
// raw figures table). Reads the current run of the public `facts` dataset; a stock with none answers facts: null.
import {
  type FactsResponse,
  type FactsRow,
  factFigures,
  factSentences,
  factSimilar,
} from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { readAsOf, readStocks } from "../publish/read";

export default function routes(ctx: Ctx) {
  const app = new Hono();

  app.get("/api/facts/:symbol", ctx.guard.person, async (c) => {
    const symbol = c.req.param("symbol").toUpperCase();
    const [asOf, found] = await Promise.all([
      readAsOf(ctx, "facts"),
      readStocks<FactsRow>(ctx, "facts", [symbol]),
    ]);
    const row = found[0];
    if (!row) return c.json({ as_of: asOf, facts: null } satisfies FactsResponse);
    const { sentences_json, figures_json, similar_json, ...rest } = row;
    const out: FactsResponse = {
      as_of: asOf,
      facts: {
        ...rest,
        sentences: factSentences(sentences_json),
        figures: factFigures(figures_json),
        similar: factSimilar(similar_json ?? "[]"),
      },
    };
    return c.json(out);
  });

  return app;
}
