// Watchlist: the stocks we chose to watch, picked out of the `watchlist` screen (every stock) by the owner-data call. Star on and off,
// and Hide for 30 days (with Undo), are written by the owner marks (/api/watchlist, /api/not-now).

import {
  isBannered,
  type OwnerData,
  type StockListRow,
  stockIndex,
  type WatchlistScreen,
} from "@stockpilot/contract";
import { useState } from "react";
import type { Pane as PaneDef } from "../../areas";
import { pct, shortDay } from "../../format";
import { Pane, useFlags } from "../../panekit";
import { useWords } from "../../words";
import { ListPage } from "../_kit/ListPage";
import { OwnerGate } from "../_kit/OwnerGate";
import { useOwnerData } from "../_kit/ownerData";
import { useOwnerMarks } from "../_kit/ownerMarks";
import { Toast } from "../_kit/Toast";
import type { Verdict } from "../_kit/types";
import { meta } from "./meta";
import { fundRows, SORTS, type Sort, sortRows, watchedRows } from "./rows";

function Hidden({ list, owner }: { list: readonly StockListRow[]; owner: OwnerData }) {
  const t = useWords();
  const marks = useOwnerMarks();
  const stocks = stockIndex(list);
  const names = new Map(
    owner.not_now.map((n) => [
      n.symbol,
      stocks.find(n)?.name ?? owner.watch.find((i) => i.id === n.symbol)?.name ?? n.symbol,
    ]),
  );
  if (!owner.not_now.length) return null;
  return (
    <section className="k-tile card wl-hidden">
      <h2 className="k-eyebrow">{t("watchlist.setHidden")}</h2>
      {owner.not_now.map((n) => (
        <div key={n.symbol} className="wl-hrow">
          <b>{names.get(n.symbol) ?? n.symbol}</b>
          <button type="button" className="k-link" onClick={() => marks.setSnoozed(n, false)}>
            {t("_kit.backSnooze")}
          </button>
        </div>
      ))}
    </section>
  );
}

function Funds({ owner }: { owner: OwnerData }) {
  const t = useWords();
  const marks = useOwnerMarks();
  const funds = fundRows(owner);
  if (!funds.length) return null;
  return (
    <section className="k-tile card wl-funds">
      <h2 className="k-eyebrow">{t("watchlist.funds")}</h2>
      {funds.map((f) => (
        <div key={f.id} className="wl-hrow">
          <b>{f.name}</b>
          <button
            type="button"
            className="k-link"
            onClick={() =>
              marks.toggleStar(
                { id: f.id, name: f.name, kind: "fund" },
                t("_kit.added"),
                t("_kit.removed"),
              )
            }
          >
            {t("watchlist.remWl")}
          </button>
        </div>
      ))}
    </section>
  );
}

const SORT_WORD = {
  az: "watchlist.sortAz",
  move: "watchlist.sortMove",
  forecast: "watchlist.sortForecast",
  added: "watchlist.sortAdded",
} as const;
const SORT_KEY = "sp.watchsort";
/** The chosen sort, kept while this browser tab is open (session storage), so leaving the page and coming back finds it as left. */
function useSort() {
  const [sort, set] = useState<Sort>(() => {
    try {
      const v = sessionStorage.getItem(SORT_KEY);
      return SORTS.find((s) => s === v) ?? "az";
    } catch {
      return "az";
    }
  });
  const choose = (s: Sort) => {
    set(s);
    try {
      sessionStorage.setItem(SORT_KEY, s);
    } catch {
      /* private window: the sort simply starts as A-Z next visit */
    }
  };
  return [sort, choose] as const;
}

function Body({ list, owner }: { list: readonly StockListRow[]; owner: OwnerData }) {
  const t = useWords();
  const marks = useOwnerMarks();
  const flags = useFlags();
  // The date added: a part of the screen the owner switches on (Admin, Screens); hidden until then.
  const showAdded = !isBannered(flags, "watchlist", "added");
  const { rows: all, added } = watchedRows(list, owner);
  // A star taken off, or a stock hidden, leaves the list at once, before the owner call is read again.
  const [sort, setSort] = useSort();
  const rows = sortRows(
    all.filter((s) => marks.isStarred({ symbol: s.symbol, isin: s.isin ?? null })),
    sort,
    added,
  );
  const best = [...rows]
    .filter((s) => s.strength !== null)
    .sort((a, b) => (b.strength ?? 0) - (a.strength ?? 0))[0];
  const near = rows.filter((s) => s.verdict === "buy").length;
  const sub = t("watchlist.line")
    .replace("{n}", String(near))
    .replace("{b}", best ? `${best.name} ${pct(best.strength ?? 0, 0).replace("+", "")}` : "–");
  return (
    <>
      <ListPage
        live
        // The rows are in the owner's sort; inside each call group the list keeps it.
        keepOrder
        sort={{
          label: t("watchlist.sort"),
          value: sort,
          onChange: (id) => setSort(id as Sort),
          options: SORTS.map((id) => ({ id, label: t(SORT_WORD[id]) })),
        }}
        eyebrow={t("watchlist.watchlist")}
        title={`${rows.length} ${t("v3.watching")}`}
        sub={best && (best.strength ?? 0) > 0 ? sub : ""}
        rows={rows}
        chips={[{ id: "all", label: t("_kit.all"), test: () => true }]}
        groupOf={(s) => ({
          id: s.verdict ?? "none",
          label: t(`stock.group.${s.verdict ?? "none"}`),
          cls: `r-${s.verdict ?? "none"}`,
        })}
        groupOrder={
          ["sell", "trim", "weak", "buy", "keep", "watch", "none"] satisfies (Verdict | "none")[]
        }
        empty={t("v3.watchEmpty")}
        tableCols={["sector", "delivery"]}
        // The one line under a row: delivery and rank, then the day added when the owner has switched that on (the price day is in the page's
        // own "Prices are the close of ..." line).
        lineOf={(s) => {
          const addedOn = showAdded ? added.get(s.id) : undefined;
          const parts = [
            s.price === null || s.delivery == null
              ? null
              : t("watchlist.delivery").replace("{n}", s.delivery.toFixed(1)),
            s.price === null || s.rank == null
              ? null
              : t("watchlist.rank").replace("{n}", String(s.rank)),
            addedOn ? t("watchlist.added").replace("{day}", shortDay(addedOn)) : null,
          ].filter(Boolean);
          return parts.length ? <span data-testid="wl-quote">{parts.join(" \u00b7 ")}</span> : null;
        }}
      />
      <Funds owner={owner} />
      <Hidden list={list} owner={owner} />
      <Toast />
    </>
  );
}

const NO_STOCKS: StockListRow[] = [];

function Watchlist() {
  const t = useWords();
  useOwnerData(); // starts beside the screen read; the body shares its answer
  return (
    <Pane<WatchlistScreen>
      bare="titled"
      id="watchlist"
      title={t("watchlist.watchlist")}
      screen="watchlist"
      asOf="panes.asof.list"
      // The prices are as fresh as the day the screen was built from.
      updatedAt={(d) => (d.as_of ? `${d.as_of}T15:30:00+05:30` : null)}
      windowHours={96}
    >
      {(screen) => {
        const list = screen.body.sections.stocks?.stocks ?? NO_STOCKS;
        return <OwnerGate>{(owner) => <Body list={list} owner={owner} />}</OwnerGate>;
      }}
    </Pane>
  );
}

const pane: PaneDef = { ...meta, Component: Watchlist };
export default pane;
