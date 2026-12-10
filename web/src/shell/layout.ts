// The rail draws four tabs, always in this order, then every other screen (each behind its banner) in a lower group.
// The D1 layout row (api/src/layout) may reorder or hide the lower group; the tabs are fixed. Unknown ids in the row are ignored.
import type { Pane } from "../areas";

export type LayoutRow = { rail: string[]; hidden?: string[] };
/** The four tabs: Watchlist, Ideas, Market & News, Holdings (the `today` pane). On a phone they are the bottom bar. */
export const TABS = ["watchlist", "ideas", "market", "today"] as const;
const isTab = (p: Pane) => (TABS as readonly string[]).includes(p.id);
/** Screens that exist as routes but never sit in the rail. Portfolio is hidden: holdings still feed Holdings (the `today` pane) and keep owned stocks out of Ideas. */
const NEVER_IN_RAIL = new Set([
  "signin",
  "more",
  "ping",
  "sync",
  "changes",
  "stock",
  "itr",
  "portfolio",
]);

export const splitRail = (items: Pane[]) => ({
  daily: items.filter(isTab),
  lower: items.filter((p) => !isTab(p)),
});

export function railItems(panes: Pane[], row: LayoutRow | null): Pane[] {
  const drawable = panes.filter((p) => !NEVER_IN_RAIL.has(p.id));
  const byId = new Map(drawable.map((p) => [p.id, p]));
  const tabs = TABS.flatMap((id) => byId.get(id) ?? []);
  const rest = drawable.filter((p) => !isTab(p));
  if (!row) return [...tabs, ...rest];
  const hidden = new Set(row.hidden ?? []);
  const left = new Map(rest.map((p) => [p.id, p]));
  const ordered = row.rail.flatMap((id) => {
    const p = left.get(id);
    left.delete(id);
    return p ? [p] : [];
  });
  return [...tabs, ...[...ordered, ...left.values()].filter((p) => !hidden.has(p.id))];
}

export async function fetchLayout(): Promise<LayoutRow | null> {
  try {
    const r = await fetch("/api/layout");
    if (!r.ok) return null;
    const j = (await r.json()) as { layout: LayoutRow | null };
    return j.layout && Array.isArray(j.layout.rail) ? j.layout : null;
  } catch {
    return null;
  }
}
