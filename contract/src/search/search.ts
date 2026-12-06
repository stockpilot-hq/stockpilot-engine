// The search screen (#437): every master row as [isin, symbol, name, kind, board]. The master Job builds it as the `search` screen's `rows`
// section; the browser reads it once per run and searches with `findInSearch`.
import { z } from "zod";
import { IsoDate } from "../core/time";

/** What an instrument is. `index` is part of the vocabulary (an index has a level, not a price); the master list holds no index row yet. */
export const KINDS = ["stock", "etf", "fund", "index"] as const;
export type Kind = (typeof KINDS)[number];
/** Where a stock trades: `main` is NSE's main board (an ETF on NSE too), `sme` an SME platform (NSE Emerge or BSE SME), `bse` a main-board stock only BSE lists. A fund has none. */
export const BOARDS = ["main", "sme", "bse", ""] as const;
export type Board = (typeof BOARDS)[number];

export const SearchRow = z.tuple([
  z
    .string()
    .min(1), // isin
  z.string(), // symbol: NSE symbol, else BSE ticker, else the AMFI code of a fund
  z
    .string()
    .min(1), // name
  z.enum(KINDS),
  z.enum(BOARDS),
]);
export type SearchRow = z.infer<typeof SearchRow>;

/** `search.rows`: the master list as search rows, stocks and ETFs first. `as_of` is the day of the newest change to the list. */
export const SearchRows = z.object({
  as_of: IsoDate.nullable(),
  rows: z.array(SearchRow),
});
export type SearchRows = z.infer<typeof SearchRows>;

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(" ")
    .filter(Boolean);

/**
 * Rows matching every typed word, best first: exact ISIN or symbol, then a symbol that starts with the text, then a name
 * whose words start with each typed word, then a name containing it. Stocks and ETFs before funds, main board before SME and BSE-only.
 */
export function findInSearch(rows: readonly SearchRow[], q: string, limit = 8): SearchRow[] {
  const typed = words(q);
  if (!typed.length) return [];
  const whole = typed.join("");
  const scored: { row: SearchRow; s: number }[] = [];
  for (const row of rows) {
    const [isin, symbol, name, kind, board] = row;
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
    scored.push({
      row,
      s: s + (kind === "fund" ? 10 : 0) + (board === "bse" || board === "sme" ? 0.5 : 0),
    });
  }
  return scored
    .sort((a, b) => a.s - b.s || a.row[1].localeCompare(b.row[1]))
    .slice(0, limit)
    .map((x) => x.row);
}
