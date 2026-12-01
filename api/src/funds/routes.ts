// The funds routes the Funds screen reads: a searchable list and one fund with its NAV history.
// The list is the `funds` dataset's list Part (no NAVs); a fund's NAV history is read only when that fund is asked for.
import { type FundSummary, fundNavs } from "@stockpilot/contract";
import { Hono } from "hono";
import type { Ctx } from "../app";
import { readDetail, readList } from "../publish/read";

const LIST_LIMIT = 50;

/** The current funds without their NAV history, or none before the first run. */
export async function loadFunds(ctx: Ctx): Promise<{ as_of: string | null; funds: FundSummary[] }> {
  const { as_of, rows } = await readList<FundSummary>(ctx, "funds");
  return { as_of, funds: rows };
}

/** Every word asked for must appear in the fund's name, house or category. */
export function matches(f: FundSummary, q: string): boolean {
  const hay = `${f.name} ${f.amc ?? ""} ${f.category ?? ""}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

export default function routes(ctx: Ctx) {
  const app = new Hono();

  // ?q= words, ?category= exact, ?limit= (default 50). Sorted by name; `total` counts all matches.
  app.get("/api/funds", ctx.guard.person, async (c) => {
    const { as_of, funds } = await loadFunds(ctx);
    const q = c.req.query("q") ?? "";
    const category = c.req.query("category");
    const asked = Number(c.req.query("limit"));
    const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 1000) : LIST_LIMIT;
    const hits = funds
      .filter((f) => (category ? f.category === category : true) && matches(f, q))
      .sort((a, b) => a.name.localeCompare(b.name));
    const categories = [...new Set(funds.map((f) => f.category).filter((x) => x))].sort();
    return c.json({ as_of, total: hits.length, categories, funds: hits.slice(0, limit) });
  });

  app.get("/api/funds/:id", ctx.guard.person, async (c) => {
    const id = c.req.param("id");
    const { as_of, funds } = await loadFunds(ctx);
    const fund = funds.find((f) => f.id === id);
    if (!fund) return c.json({ error: "no such fund" }, 404);
    const navs = await readDetail(ctx, "funds", id, "navs_json");
    return c.json({ as_of, fund: { ...fund, navs: fundNavs(navs ?? "[]") } });
  });

  return app;
}
