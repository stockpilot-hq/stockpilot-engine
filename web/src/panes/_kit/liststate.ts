// List state: rows in, the visible, ordered and selected rows out, with the stepping keys and the address's stock as decisions.
// No markup and no hooks; the list page keeps the choices (chip, search, selection) and draws what this returns.
import type { StockView } from "./types";

export type ChipDef = { id: string; label: string; test: (s: StockView) => boolean };

/** The group a row sits in; the page adds its own label and class. */
export type GroupRef = { id: string };

export type ListInput = {
  rows: StockView[];
  /** Rows the owner has put away (snoozed, never show). */
  hidden: (s: StockView) => boolean;
  chips: ChipDef[];
  chip: string;
  q: string;
  groupOf: (s: StockView) => GroupRef;
  groupOrder: string[];
  /** The rows are already in the order to show inside each group: do not re-sort them by chance. */
  keepOrder: boolean;
  isOpen: (groupId: string) => boolean;
  /** The id of the row the owner chose, if any. */
  sel: string;
};

export function listState(i: ListInput) {
  const def = i.chips.find((c) => c.id === i.chip);
  const q = i.q.toLowerCase();
  const visible = i.rows.filter(
    (s) =>
      !i.hidden(s) &&
      (s.name + s.symbol).toLowerCase().includes(q) &&
      (!def || i.chip === "all" || def.test(s)),
  );
  const ordered = [...visible].sort(
    (a, b) =>
      i.groupOrder.indexOf(i.groupOf(a).id) - i.groupOrder.indexOf(i.groupOf(b).id) ||
      (i.keepOrder ? 0 : (b.strength ?? -1) - (a.strength ?? -1)),
  );
  // The rows on screen: a folded group has none, so neither the pane nor the arrow keys land on it.
  const shown = ordered.filter((s) => i.isOpen(i.groupOf(s).id));
  const current = shown.find((s) => s.id === i.sel) ?? shown[0];
  return { visible, ordered, shown, current };
}

/** The keys that step the selected row: arrows, and j / k as in a mail client. */
const STEP: Record<string, 1 | -1 | undefined> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };

/** The id the key moves the selection to (the ends hold), or undefined when the key does not step or there is nothing to step to. */
export function stepTarget(shown: StockView[], curId: string | undefined, key: string) {
  const dir = STEP[key];
  if (!dir) return undefined;
  const i = shown.findIndex((x) => x.id === curId);
  return shown[Math.max(0, Math.min(shown.length - 1, i + dir))]?.id;
}

export type UrlStep =
  | { kind: "none" }
  | { kind: "clear" }
  | { kind: "select"; id: string; group: string; symbol: string; full: boolean }
  | { kind: "outside"; symbol: string; full: boolean };

/** What the page does about the stock the address names (search and stock links set it): select it if listed, show it beside the list if
 *  not, or let go when the address names none. `applied` is the symbol already acted on; `outside` the one shown beside the list. */
export function urlSync(i: {
  urlSym: string;
  ordered: StockView[];
  groupOf: (s: StockView) => GroupRef;
  applied: string;
  outside: string;
  narrow: boolean;
}): UrlStep {
  if (!i.urlSym) return { kind: "clear" };
  const hit = i.ordered.find((s) => s.symbol === i.urlSym);
  if (hit) {
    if (i.applied === i.urlSym && !i.outside) return { kind: "none" };
    return {
      kind: "select",
      id: hit.id,
      group: i.groupOf(hit).id,
      symbol: i.urlSym,
      full: i.narrow,
    };
  }
  if (i.ordered.length > 0) return { kind: "outside", symbol: i.urlSym, full: i.narrow };
  return { kind: "none" };
}
