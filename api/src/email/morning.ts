// The morning email's own parts: the call line, what changed since yesterday, and the owner's At a glance.
import { callLine } from "../../../money/src/callline/callline";
import type { Ctx } from "../app";
import { loadCallInput } from "../today/callinput";
import type { EmailData } from "./render";

type CallRow = { symbol: string; verdict: string; made_on: string };

/** Calls that changed between a stock's last two call days, newest first, for stocks held or watched. The last call must
 * be no older than `since`. Plain words; no chance numbers. */
export function callChanges(rows: CallRow[], mine: ReadonlySet<string>, since: string): string[] {
  const by = new Map<string, CallRow[]>();
  for (const r of [...rows].sort((a, b) => b.made_on.localeCompare(a.made_on)))
    if (mine.has(r.symbol)) by.set(r.symbol, [...(by.get(r.symbol) ?? []), r]);
  const out: string[] = [];
  for (const [symbol, list] of [...by].sort(([a], [b]) => a.localeCompare(b))) {
    const [now, before] = list;
    if (now && before && now.made_on >= since && now.verdict !== before.verdict)
      out.push(`${symbol}: the call moved from ${before.verdict} to ${now.verdict}`);
  }
  return out;
}

/** The call line and the changes, or nothing when the calls cannot be read. */
export async function callParts(
  ctx: Ctx,
  day: string,
): Promise<{ callLine: string; changes: string[] }> {
  const input = await loadCallInput(ctx, day);
  const hidden = input.hidden;
  const mine = new Set([...input.held, ...input.watched].filter((s) => !hidden.has(s)));
  const since = new Date(Date.parse(day) - 2 * 86400_000).toISOString().slice(0, 10);
  const recent = (
    (await ctx.d1
      .prepare(
        "select symbol, verdict, made_on from calls where horizon_days = 63 and made_on >= ? order by made_on desc",
      )
      .bind(new Date(Date.parse(day) - 14 * 86400_000).toISOString().slice(0, 10))
      .all()) as { results: CallRow[] }
  ).results;
  const line = callLine({
    calls: input.calls.map((x) => ({
      symbol: x.symbol,
      verdict: x.verdict,
      chance: x.chance,
      madeOn: x.made_on,
    })),
    held: input.held,
    moneyLeft: input.moneyLeft,
    notNow: hidden,
  });
  return { callLine: line.en, changes: callChanges(recent, mine, since) };
}

/** Admin's At a glance in a few plain lines. */
export function glanceOf(o: {
  needs_you: { text: string }[];
  freshness: { state: string }[];
  runs: { status: string; kind: string }[];
}): NonNullable<EmailData["glance"]> {
  return {
    needs: o.needs_you.map((n) => n.text),
    running: o.runs.filter((r) => r.status === "running").map((r) => r.kind),
    fresh: o.freshness.filter((f) => f.state === "fresh").length,
    total: o.freshness.length,
  };
}

/** The father's call line and changes stay off until the owner turns this flag on. */
export const FATHER_FLAG = "email_father_call";
export async function flagOn(ctx: Ctx, key: string): Promise<boolean> {
  const r = (await ctx.d1.prepare("select enabled from flags where key = ?").bind(key).first()) as {
    enabled: number;
  } | null;
  return !!r?.enabled;
}
