// The top-bar search. `/` focuses it (Shell owns that key); typing lists matches; Enter or a click opens the stock.

import { type StockListRow, searchStocks } from "@stockpilot/contract";
import { useNavigate } from "@tanstack/react-router";
import { forwardRef, useEffect, useMemo, useState } from "react";
import { useStarsLoaded, useWatch, watch } from "../panes/_kit/watch";
import { useWords } from "../words";
import { createSearch, type Entry } from "./core";
import { loadStockList } from "./stocklist";

export const SearchBox = forwardRef<HTMLInputElement, { entries?: Entry[] }>(function SearchBox(
  { entries: given },
  ref,
) {
  const t = useWords();
  const navigate = useNavigate();
  // `list`: undefined while loading, null when the file cannot be read, else the published stock list.
  const [list, setList] = useState<StockListRow[] | null | undefined>(undefined);
  const [q, setQ] = useState("");
  useStarsLoaded();
  const w = useWatch();

  useEffect(() => {
    if (given) return;
    let live = true;
    loadStockList().then((rows) => live && setList(rows));
    return () => {
      live = false;
    };
  }, [given]);

  const engine = useMemo(() => (given ? createSearch(given) : null), [given]);
  const found = useMemo<Entry[]>(() => {
    if (!q.trim()) return [];
    if (engine) return engine.find(q);
    return list ? searchStocks(list, q, 8) : [];
  }, [engine, q, list]);
  const open = (e: Entry) => {
    setQ("");
    navigate({ to: "/stock", search: { s: e.symbol } as never });
  };

  return (
    <label className="search">
      <span className="sr">{t("shell.search")}</span>
      <input
        ref={ref}
        type="search"
        value={q}
        placeholder={t("shell.search.hint")}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found[0]) open(found[0]);
          if (e.key === "Escape") setQ("");
        }}
      />
      {q.trim() ? (
        <ul className="search-results" aria-label={t("search.list")}>
          {found.length === 0 ? <li className="note">{t("search.none")}</li> : null}
          {found.map((e) => (
            <li key={`${e.exchange}-${e.symbol}`} className="search-row">
              <button type="button" onClick={() => open(e)}>
                <b>{e.symbol}</b> <span>{e.name}</span>
              </button>
              <button
                type="button"
                className="search-star"
                aria-pressed={w.star.has(e.symbol)}
                aria-label={`${t("_kit.watchStar")}: ${e.name}`}
                title={t("_kit.watchStar")}
                onClick={() =>
                  watch.toggleStar(e.symbol, t("_kit.added"), t("_kit.removed"), e.name)
                }
              >
                {w.star.has(e.symbol) ? "★" : "☆"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </label>
  );
});
