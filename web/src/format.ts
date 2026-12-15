import { getLang } from "./theme/theme";
// Shared number formatters for every screen: rupees, lakh and crore in words, signed percent.
// Money here is only for showing; the sums themselves live in the money package and the API.
export const RS = "₹";
export const money = (v: number, dp = v < 1000 ? 1 : 0) =>
  `${v < 0 ? "−" : ""}${RS}${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: dp })}`;
export const lakh = (v: number) =>
  Math.abs(v) >= 1e7
    ? `${RS}${(v / 1e7).toFixed(2)} crore`
    : Math.abs(v) >= 1e5
      ? `${RS}${(v / 1e5).toFixed(2)} lakh`
      : money(v);
export const pct = (v: number, dp = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}%`;
const MONTHS_BN = [
  "জানু",
  "ফেব্রু",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টে",
  "অক্টো",
  "নভে",
  "ডিসে",
];
const bn = () => getLang() === "bn";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "27 Nov" from a day (YYYY-MM-DD or an IST time); "" when it is not one. */
export const shortDay = (day: string | null | undefined): string => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(day ?? "");
  return m ? `${Number(m[2])} ${(bn() ? MONTHS_BN : MONTHS)[Number(m[1]) - 1] ?? ""}` : "";
};
/** A price and the one before it as the day's move in percent; null when either is missing. */
export const dayMove = (price: number | null, prev: number | null): number | null =>
  price === null || prev === null || prev <= 0 ? null : (price / prev - 1) * 100;
/** "3:30 pm" from an IST time (YYYY-MM-DDTHH:MM...); "" when it has no clock. */
export const clock = (at: string | null | undefined): string => {
  const m = /T(\d{2}):(\d{2})/.exec(at ?? "");
  if (!m) return "";
  const h = Number(m[1]);
  if (bn()) {
    const part = h < 12 ? "সকাল" : h < 16 ? "দুপুর" : h < 18 ? "বিকেল" : "রাত";
    return `${part} ${h % 12 || 12}:${m[2]}`;
  }
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "am" : "pm"}`;
};
/** "27 Nov, 3:30 pm" from an IST time; just "27 Nov" for a bare day. Never the raw 2026-11-27 time text. */
export const stamp = (at: string | null | undefined): string => {
  const d = shortDay(at);
  const c = clock(at);
  return c ? `${d}, ${c}` : d;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
/** Feed titles arrive with HTML entities ("&amp;"): show them as the characters they stand for. */
export const plainText = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n =
        code[1]?.toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
