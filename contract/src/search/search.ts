// The search payload (v3.3 #329): every master row as [isin, symbol, name, kind, exchange], in Parts under 200 KB.
// The master Job writes the Parts; the browser loads them and searches with `findInSearch`.
import { z } from "zod";

export const SearchRow = z.tuple([
  z
    .string()
    .min(1), // isin
  z.string(), // symbol: NSE symbol, else BSE ticker, else the AMFI code of a fund
  z
    .string()
    .min(1), // name
  z.enum(["stock", "fund"]),
  z.enum(["NSE", "BSE", "MF", ""]),
]);
export type SearchRow = z.infer<typeof SearchRow>;

export const SearchPart = z.object({
  part: z.number().int().min(0),
  parts: z.number().int().min(1),
  as_of: z.string(),
  rows: z.array(SearchRow),
});
export type SearchPart = z.infer<typeof SearchPart>;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(" ")
    .filter(Boolean);

/**
 * Rows matching every typed word, best first: exact ISIN or symbol, then a symbol that starts with the text, then a name
 * whose words start with each typed word, then a name containing it. Stocks before funds, NSE before BSE.
 */
export function findInSearch(rows: readonly SearchRow[], q: string, limit = 8): SearchRow[] {
  const typed = words(q);
  if (!typed.length) return [];
  const whole = typed.join("");
  const scored: { row: SearchRow; s: number }[] = [];
  for (const row of rows) {
    const [isin, symbol, name, kind, exchange] = row;
    const sym = symbol.toLowerCase();
    let s: number | null = null;
    if (isin.toLowerCase() === whole || sym === whole) s = 0;
    else if (sym.startsWith(whole)) s = 1;
    else {
      const nameWords = words(name);
      const flat = nameWords.join(" ");
      if (typed.every((w) => nameWords.some((n) => n.startsWith(w)))) s = 2;
      else if (typed.every((w) => flat.includes(w))) s = 3;
    }
    if (s === null) continue;
    scored.push({ row, s: s + (kind === "fund" ? 10 : 0) + (exchange === "BSE" ? 0.5 : 0) });
  }
  return scored
    .sort((a, b) => a.s - b.s || a.row[1].localeCompare(b.row[1]))
    .slice(0, limit)
    .map((x) => x.row);
}
