// Test helper: a fetch that answers as the Worker does for stored screens (ADR 0020): the run pointer, each given screen at that run's
// address, the owner-data call when an owner is given, and each given overlay at its pointer. Anything else is a 404, so a pane that asks
// for another route fails its test (an overlay not given reads as not written yet).
type Loose = Record<string, unknown>;
const FAST_HEAD = ["as_of", "close", "prev_close", "delivery_pct"];
const FAST_CALL = ["as_of", "verdict", "chance"];
const without = (o: Loose, keys: string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** The screens (or the routes to them, by path) as a run stores them (ADR 0029): a stock shard given with its stocks' whole head and call is served with the slow part only, and the
 *  every-stock bundle is made from the fast part, unless the test gives its own `bundle`. One price, call and chance for the pane and every list row. */
export function stored(screens: Record<string, unknown>): Record<string, unknown> {
  const prefix = (name: string) => /^(.*\/)?stock-\d+$/.exec(name)?.[1] ?? "";
  if (Object.keys(screens).some((k) => /(^|\/)bundle$/.test(k))) return screens;
  let where: string | null = null;
  const out: Record<string, unknown> = {};
  const lines: Record<string, unknown> = {};
  let asOf: unknown = null;
  for (const [name, screen] of Object.entries(screens)) {
    if (!/(^|\/)stock-\d+$/.test(name)) {
      out[name] = screen;
      continue;
    }
    where = prefix(name);
    const sc = screen as { body: { stocks: Record<string, Loose> } };
    const stocks: Record<string, Loose> = {};
    for (const [symbol, e] of Object.entries(sc.body.stocks)) {
      const { head, call, calls: _calls, ...rest } = e as Loose & { head?: Loose; call?: Loose };
      stocks[symbol] = {
        ...rest,
        ...(head ? { head: without(head, FAST_HEAD) } : {}),
        ...(call ? { call: without(call, FAST_CALL) } : {}),
      };
      if (head || call) {
        asOf = head?.as_of ?? call?.as_of;
        lines[symbol] = {
          close: head?.close ?? 0,
          prev_close: head?.prev_close ?? null,
          delivery_pct: head?.delivery_pct ?? null,
          price_on: head?.as_of ?? call?.as_of,
          verdict: call?.verdict ?? null,
          chance: call?.chance ?? null,
          call_on: call ? call.as_of : null,
        };
      }
    }
    out[name] = { ...sc, body: { ...sc.body, stocks } };
  }
  const bundle = {
    key: "bundle",
    as_of: asOf,
    hash: "0".repeat(8),
    body: { version: 1, stocks: lines },
  };
  return where === null ? out : { ...out, [`${where}bundle`]: bundle };
}

export const screenAnswers =
  (given: Record<string, unknown>, owner?: unknown, overlays: Record<string, unknown> = {}) =>
  async (url: string) => {
    const screens = stored(given);
    const path = String(url);
    if (path === "/api/pointer/run") return Response.json({ run: "r1" });
    const overlay = /^\/api\/pointer\/overlay\/(.+)$/.exec(path)?.[1];
    if (overlay !== undefined && overlay in overlays) return Response.json(overlays[overlay]);
    // Today, Watchlist and the marks are read narrowed to the owner (`/api/my/screen/:name`); the stub answers the screen it was given as it is.
    const name = /^\/api\/(?:screen\/r1|my\/screen)\/(.+)$/.exec(path)?.[1];
    if (name !== undefined && name in screens) return Response.json(screens[name]);
    if (path === "/api/owner-data" && owner !== undefined) return Response.json(owner);
    if (path.includes("/api/flags")) return Response.json({ flags: {} });
    return Response.json({ error: "not found" }, { status: 404 });
  };
