// The market line on Today: the Nifty 50's close and day move, then how many stocks rose and fell, in plain words in both
// languages. Built from the indices section only; null when the section is absent or has no Nifty 50 close.
import type { MarketIndices } from "@stockpilot/contract";

const BENCHMARK = "Nifty 50";
const fixed = (n: number, digits = 2) =>
  n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = (n: number) => n.toLocaleString("en-IN");

export function marketLine(
  indices: MarketIndices | undefined,
): { as_of: string; en: string; bn: string } | null {
  const nifty = indices?.indices.find((i) => i.name === BENCHMARK);
  if (!indices?.as_of || nifty?.close == null) return null;
  const close = fixed(nifty.close);
  const move = nifty.change_pct;
  const pct = move == null ? "" : `${fixed(Math.abs(move))}%`;
  let en = `${BENCHMARK} closed at ${close}`;
  let bn = `${BENCHMARK} বন্ধ হয়েছে ${close}-এ`;
  if (move != null && move !== 0) {
    en += `, ${move > 0 ? "up" : "down"} ${pct}`;
    bn += `, ${pct} ${move > 0 ? "বেড়ে" : "কমে"}`;
  }
  en += ".";
  bn += "।";
  const { advances, declines } = indices.breadth;
  if (advances + declines > 0) {
    en += ` ${whole(advances)} stocks rose and ${whole(declines)} fell.`;
    bn += ` ${whole(advances)}টি শেয়ার বেড়েছে, ${whole(declines)}টি কমেছে।`;
  }
  return { as_of: indices.as_of, en, bn };
}
