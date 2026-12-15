// The change mark on a list row: shown until the row is opened, remembered in this browser only (a convenience, never
// state that must survive). The key holds the change itself, so a later change shows again.
import { type CallChange, shownCall } from "@stockpilot/contract";

const KEY = "sp.seenchg";
export const changeKey = (symbol: string, c: CallChange) =>
  `${symbol}:${c.verdict}:${c.chance === null ? "" : Math.round(c.chance * 100)}`;
const read = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};
export const changeSeen = (symbol: string, c: CallChange) => read().includes(changeKey(symbol, c));
export function markChangeSeen(symbol: string, c: CallChange) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...read(), changeKey(symbol, c)].slice(-200)));
  } catch {
    /* private window: the mark simply shows again next visit */
  }
}

/** Call words stay English in every language, as the Shown call says them. */
const word = (v: string) => shownCall({ verdict: v }).word ?? v;
/** "Hold→Sell · 44→34%": the change in numbers, or only the part that moved. */
export function changeLine(c: CallChange): string {
  const parts: string[] = [];
  if (c.from_verdict !== c.verdict) parts.push(`${word(c.from_verdict)}→${word(c.verdict)}`);
  if (c.from_chance !== null && c.chance !== null && c.from_chance !== c.chance)
    parts.push(`${Math.round(c.from_chance * 100)}→${Math.round(c.chance * 100)}%`);
  return parts.join(" · ");
}
