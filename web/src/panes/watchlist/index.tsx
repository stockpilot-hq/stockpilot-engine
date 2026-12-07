// Watchlist: the stocks we chose to watch, picked out of the `watchlist` screen (every stock) by the owner-data call. Star on and off,
// and Hide for 30 days (with Undo), write to the API through the shared watch store (/api/watchlist, /api/not-now).

import {
  isBannered,
  type OwnerData,
  type StockListRow,
  stockIndex,
  type WatchlistScreen,
} from "@stockpilot/contract";
import { useState } from "react";
import type { Pane as PaneDef } from "../../areas";
import { dayMove, pct, shortDay } from "../../format";
import { Pane, useFlags } from "../../panekit";
import { useWords } from "../../words";
import { ListPage } from "../_kit/ListPage";
import { OwnerGate } from "../_kit/OwnerGate";
import { useOwnerData } from "../_kit/ownerData";
import { Toast } from "../_kit/Toast";
import type { Verdict } from "../_kit/types";
import { useWatch, watch } from "../_kit/watch";
import { fundRows, SORTS, type Sort, sortRows, watchedRows } from "./rows";
import "./watchlist.css";
import { meta } from "./meta";

function Hidden({ list, owner }: { list: readonly StockListRow[]; owner: OwnerData }) {
  const t = useWords();
  const w = useWatch();
  const stocks = stockIndex(list);
  const names = new Map(
    owner.not_now.map((n) => [
      n.symbol,
      stocks.find(n)?.name ?? owner.watch.find((i) => i.id === n.symbol)?.name ?? n.symbol,
    ]),
  );
  const ids = [...w.snooze];
  if (!ids.length) return null;
  return (
    <section className="k-tile card wl-hidden">
      <h2 className="k-eyebrow">{t("watchlist.setHidden")}</h2>
      {ids.map((id) => (
        <div key={id} className="wl-hrow">
          <b>{names.get(id) ?? id}</b>
          <button type="button" className="k-link" onClick={() => watch.set("snooze", id, false)}>
            {t("_kit.backSnooze")}
          </button>
        </div>
      ))}
    </section>
  );
}

function Funds({ owner }: { owner: OwnerData }) {
  const t = useWords();
  const w = useWatch();
  const funds = fundRows(owner).filter((f) => w.star.has(f.id));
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
              watch.toggleStar(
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
  const w = useWatch();
  const flags = useFlags();
  // The date added: a part of the screen the owner switches on (Admin, Screens); hidden until then.
  const showAdded = !isBannered(flags, "watchlist", "added");
  const { rows: all, added } = watchedRows(list, owner);
  // A star taken off, or a stock hidden, leaves the list at once, before the owner call is read again.
  const [sort, setSort] = useSort();
  const rows = sortRows(
    all.filter((s) => w.star.has(s.id)),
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
        groupOrder={["sell", "weak", "buy", "keep", "watch", "none"] satisfies (Verdict | "none")[]}
        empty={t("v3.watchEmpty")}
        tableCols={["sector", "delivery"]}
        rowExtra={(s) => {
          const day = dayMove(s.price, s.prev);
          const quote =
            s.price === null ? null : (
              <p className="k-note wl-quote" data-testid="wl-quote">
                {day === null ? null : (
                  <>
                    {t("watchlist.today")} <b className={day >= 0 ? "up" : "dn"}>{pct(day)}</b>
                    {" · "}
                  </>
                )}
                {s.delivery == null
                  ? null
                  : `${t("watchlist.delivery").replace("{n}", s.delivery.toFixed(1))} · `}
                {s.rank == null ? null : `${t("watchlist.rank").replace("{n}", String(s.rank))} · `}
                {shortDay(s.priceOn)}
              </p>
            );
          const addedOn = showAdded ? added.get(s.id) : undefined;
          if (!addedOn) return quote;
          return (
            <>
              {quote}
              <p className="k-note wl-added" data-testid="wl-added">
                {t("watchlist.added").replace("{day}", shortDay(addedOn))}
              </p>
            </>
          );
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
        return <OwnerGate list={list}>{(owner) => <Body list={list} owner={owner} />}</OwnerGate>;
      }}
    </Pane>
  );
}

const pane: PaneDef = { ...meta, Component: Watchlist };
export default pane;
