// What is left of the old formatters: the day move (a price helper, until the Live price hook absorbs it) and feed text. Numbers, days and times are written by `t` (words/t.ts).
/** A price and the one before it as the day's move in percent; null when either is missing. */
export const dayMove = (price: number | null, prev: number | null): number | null =>
  price === null || prev === null || prev <= 0 ? null : (price / prev - 1) * 100;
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
