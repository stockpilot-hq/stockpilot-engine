// The one stock matcher. A stock is named by its ISIN and, where a row was saved without one, by its symbol. Two names are the same
// stock when both have an ISIN and the ISINs are equal, or when either has none and the symbols are equal (any case). An ISIN match
// beats a symbol match. The owner's rows, the screens' stock lists and the Today view all join through here; the Jobs' twin is
// `py/stockpilot/stockref.py`.
export type StockRef = { symbol: string; isin: string | null };

export type StockIndex<T extends StockRef> = {
  add(row: T): void;
  /** The row naming the same stock as `ref`, or undefined. */
  find(ref: StockRef): T | undefined;
};

export function stockIndex<T extends StockRef>(rows: readonly T[] = []): StockIndex<T> {
  const byIsin = new Map<string, T>();
  const bySymbol = new Map<string, T[]>();
  const index: StockIndex<T> = {
    add(row) {
      if (row.isin && !byIsin.has(row.isin)) byIsin.set(row.isin, row);
      const key = row.symbol.toUpperCase();
      bySymbol.set(key, [...(bySymbol.get(key) ?? []), row]);
    },
    find(ref) {
      if (ref.isin) {
        const hit = byIsin.get(ref.isin);
        if (hit) return hit;
      }
      return bySymbol.get(ref.symbol.toUpperCase())?.find((r) => !r.isin || !ref.isin);
    },
  };
  for (const r of rows) index.add(r);
  return index;
}
