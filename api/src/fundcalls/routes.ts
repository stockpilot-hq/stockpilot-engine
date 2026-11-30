// The weekly fund calls (buy, watch) and their track record, from public NAV history. Held funds are matched
// privately elsewhere; nothing here knows what anyone holds.
import type { FundCallRow } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { readList } from "../publish/read";

export async function loadFundCalls(
  ctx: Ctx,
): Promise<{ as_of: string | null; rows: FundCallRow[] }> {
  return readList<FundCallRow>(ctx, "fund_calls");
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  // GET /api/fund-calls gives { as_of, calls, track }: calls best rank first, track record by kind and quartile.
  app.get("/api/fund-calls", ctx.guard.person, async (c) => {
    const { as_of, rows } = await loadFundCalls(ctx);
    const calls = rows
      .filter((r) => r.kind === "call")
      .sort(
        (a, b) =>
          (a.call === b.call ? 0 : a.call === "buy" ? -1 : 1) || (a.rank ?? 0) - (b.rank ?? 0),
      );
    const track = rows.filter((r) => r.kind === "track");
    return c.json({ as_of, calls, track });
  });

  return app;
}
