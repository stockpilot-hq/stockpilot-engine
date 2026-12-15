// The top-bar search. `/` focuses it (Shell owns that key); typing lists matches; Enter or a click opens the stock.

import { findInSearch, type SearchRow } from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { forwardRef, useEffect, useMemo, useState } from "react";
import { useOwnerMarks } from "../panes/_kit/ownerMarks";
import { useWords } from "../words";
import { loadSearch } from "./loadSearch";
import { searchTarget } from "./target";

/** The words that say where an instrument is: an ETF, or a stock on an SME platform or only on BSE; nothing for an ordinary NSE stock or a fund. */
function tag([, , , kind, board]: SearchRow): string | null {
  if (kind === "etf") return "search.etf";
  if (kind === "stock" && board === "sme") return "search.sme";
  if (kind === "stock" && board === "bse") return "search.bse";
  return null;
}

export const SearchBox = forwardRef<HTMLInputElement>(function SearchBox(_props, ref) {
  const t = useWords();
  const navigate = useNavigate();
  const router = useRouter({ warn: false });
  const client = useQueryClient();
  // `list`: undefined while loading, null when the file cannot be read, else the published master rows.
  const [list, setList] = useState<SearchRow[] | null | undefined>(undefined);
  const [q, setQ] = useState("");
  const marks = useOwnerMarks();

  // The list is read when the box is first used, not when the page opens: a tab stays one request (ADR 0020).
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    loadSearch(client).then((rows) => live && setList(rows));
    return () => {
      live = false;
    };
  }, [client, wanted]);

  const found = useMemo<SearchRow[]>(() => (list ? findInSearch(list, q, 8) : []), [q, list]);
  const open = (e: SearchRow) => {
    setQ("");
    // A tab with a stock list keeps the reader there and selects the stock in its pane; a fund opens the Funds screen.
    const here = router?.state.location.pathname ?? window.location.pathname;
    navigate(searchTarget(here, [e[3], e[1]]) as never);
  };

  return (
    <label className="search">
      <span className="sr">{t("shell.search")}</span>
      <input
        ref={ref}
        type="search"
        value={q}
        onFocus={() => setWanted(true)}
        placeholder={t("shell.search.hint")}
        onChange={(e) => {
          setWanted(true);
          setQ(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && found[0]) open(found[0]);
          if (e.key === "Escape") setQ("");
        }}
      />
      {q.trim() ? (
        <ul className="search-results" aria-label={t("search.list")}>
          {found.length === 0 ? <li className="note">{t("search.none")}</li> : null}
          {found.map((e) => (
            <li key={e[0]} className="search-row">
              <button type="button" onClick={() => open(e)}>
                <b>{e[1]}</b> <span>{e[2]}</span>
                {tag(e) ? <small className="search-tag">{t(tag(e) as string)}</small> : null}
              </button>
              <button
                type="button"
                className="search-star"
                aria-pressed={marks.isStarred({ symbol: e[1], isin: e[0] })}
                aria-label={`${t("_kit.watchStar")}: ${e[2]}`}
                title={t("_kit.watchStar")}
                onClick={() =>
                  marks.toggleStar(
                    { id: e[1], name: e[2], isin: e[0] },
                    t("_kit.added"),
                    t("_kit.removed"),
                  )
                }
              >
                {marks.isStarred({ symbol: e[1], isin: e[0] }) ? "★" : "☆"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </label>
  );
});
