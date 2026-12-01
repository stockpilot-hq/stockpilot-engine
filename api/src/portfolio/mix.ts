// What we own against the target mix, from rows already read (no query here). Funds are priced by matching the held
// name or scheme code to the funds Part; RSUs by the latest US close times the stored rate; the statement of holdings
// outside India counts as foreign unless the same shares already came in as RSUs. A holding with no price is counted
// as unpriced and left out of the shares, never valued at zero.
import type { OverviewResponse } from "@stockpilot/contract";
import { compare } from "../../../money/src/budget/allocation";
import type { Row } from "./store";

export type MixInput = {
  /** The newest snapshot rows (every source), as read. */
  held: Row[];
  outside: Row[];
  funds: Row[];
  /** Latest USD/INR, null with none stored. */
  usdInr: number | null;
  /** Latest US close by RSU symbol. */
  usClose: Map<string, number>;
  /** Last close by stock symbol. */
  closeOf: (symbol: string) => number | null;
  target: Record<string, number> | null;
};

export function mixOf(i: MixInput): NonNullable<OverviewResponse["mix"]> {
  const byKey = new Map<string, { kind: string; symbol: string; quantity: number }>();
  for (const r of i.held) {
    const key = `${r.kind}|${r.symbol}`;
    const at = byKey.get(key);
    if (at) at.quantity += r.quantity;
    else byKey.set(key, { kind: r.kind, symbol: r.symbol, quantity: r.quantity });
  }
  const positions = [];
  for (const h of byKey.values()) {
    if (h.kind === "stock")
      positions.push({
        symbol: h.symbol,
        kind: "equity",
        category: null,
        quantity: h.quantity,
        price: i.closeOf(h.symbol),
      });
    else if (h.kind === "rsu") {
      const close = i.usClose.get(h.symbol);
      positions.push({
        symbol: h.symbol,
        kind: "foreign",
        category: null,
        quantity: h.quantity,
        price: close !== undefined && i.usdInr ? close * i.usdInr : null,
      });
    } else {
      const key = String(h.symbol).toLowerCase();
      const f = i.funds.find(
        (x) =>
          x.id === h.symbol || String(x.code) === h.symbol || String(x.name).toLowerCase() === key,
      );
      positions.push({
        symbol: h.symbol,
        kind: "fund",
        category: f?.category ?? null,
        quantity: h.quantity,
        price: f?.nav ?? null,
      });
    }
  }
  const rsus = new Set([...byKey.values()].filter((h) => h.kind === "rsu").map((h) => h.symbol));
  for (const o of i.outside)
    if (!rsus.has(o.symbol))
      positions.push({
        symbol: o.symbol,
        kind: "foreign",
        category: null,
        quantity: 1,
        price: o.value_inr ?? null,
      });
  const a = compare(positions, i.target);
  return {
    target_set: a.targetSet,
    total: a.total,
    rows: a.rows.map((r) => ({
      class: r.class,
      label: r.label,
      value: r.value,
      share: r.share,
      target: r.target,
    })),
    unpriced: a.unpriced.length,
  };
}
