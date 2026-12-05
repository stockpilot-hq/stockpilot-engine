// Watchlist: the stocks we chose to watch, read from /api/watchlist. Star on and off, and Hide for 30 days
// (with Undo), write to the API through the shared watch store (/api/watchlist, /api/not-now).

import { isBannered, screenRoutes, type WatchlistResponse } from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { Pane as PaneDef } from "../../areas";
import { dayMove, pct, shortDay } from "../../format";
import { Pane, useFlags } from "../../panekit";
import { useWords } from "../../words";
import { ListPage } from "../_kit/ListPage";
import { Toast } from "../_kit/Toast";
import type { StockView, Verdict } from "../_kit/types";
import { useWatch, watch } from "../_kit/watch";
import { addedLine, fundRows, stockRows } from "./rows";
import "./watchlist.css";
import { meta } from "./meta";

function Hidden({ data }: { data: WatchlistResponse }) {
  const t = useWords();
  const w = useWatch();
  const names = new Map(data.items.map((i) => [i.id, i.name ?? i.id]));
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

function Funds({ data }: { data: WatchlistResponse }) {
  const t = useWords();
  const w = useWatch();
  const funds = fundRows(data).filter((f) => w.star.has(f.id));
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
              watch.toggleStar(f.id, t("_kit.added"), t("_kit.removed"), f.name, "fund")
            }
          >
            {t("watchlist.remWl")}
          </button>
        </div>
      ))}
    </section>
  );
}

function Body({ data }: { data: WatchlistResponse }) {
  const t = useWords();
  const qc = useQueryClient();
  const w = useWatch();
  const flags = useFlags();
  // Date added and the move since: a part of the screen the owner switches on (Admin, Screens); hidden until then.
  const showAdded = !isBannered(flags, "watchlist", "added");
  const items = new Map(data.items.map((i) => [i.id, i]));
  // `t` is a new function each render; the effect must run once per answer, not once per render.
  const say = useRef(t);
  say.current = t;
  // Load the saved stars and hidden stocks into the shared store; a later write re-reads the answer.
  useEffect(() => {
    watch.hydrate(
      data.items.map((i) => i.id),
      data.not_now.map((n) => n.symbol),
      () => void qc.invalidateQueries({ queryKey: ["pane", screenRoutes.watchlist.path] }),
      say.current("watchlist.saveFailed"),
      data.back_from_snooze ?? [],
    );
  }, [data, qc]);
  const rows: StockView[] = stockRows(data).filter((s) => w.star.has(s.id));
  const best = [...rows].sort((a, b) => b.strength - a.strength)[0];
  const near = rows.filter((s) => s.verdict === "buy").length;
  const sub = t("watchlist.line")
    .replace("{n}", String(near))
    .replace("{b}", best ? `${best.name} ${pct(best.strength, 0).replace("+", "")}` : "–");
  return (
    <>
      <ListPage
        live
        // The answer is in momentum-rank order; inside each call group the list keeps it.
        keepOrder
        eyebrow={t("watchlist.watchlist")}
        title={`${rows.length} ${t("v3.watching")}`}
        sub={best && best.strength > 0 ? sub : ""}
        rows={rows}
        chips={[{ id: "all", label: t("_kit.all"), test: () => true }]}
        groupOf={(s) => ({
          id: s.verdict,
          label: t(`stock.group.${s.verdict}`),
          cls: `r-${s.verdict}`,
        })}
        groupOrder={["sell", "weak", "buy", "keep", "watch"] satisfies Verdict[]}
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
          const i = showAdded ? items.get(s.id) : undefined;
          const a = i ? addedLine(i) : null;
          if (!a) return quote;
          return (
            <>
              {quote}
              <p className="k-note wl-added" data-testid="wl-added">
                {t("watchlist.added").replace("{day}", shortDay(a.day))}
                {" · "}
                {a.move === null ? (
                  // A blank move says why: we hold no close from that day.
                  <span>{t("watchlist.sinceNone")}</span>
                ) : (
                  <b className={a.move >= 0 ? "up" : "dn"}>
                    {t("watchlist.since").replace("{move}", pct(a.move))}
                  </b>
                )}
              </p>
            </>
          );
        }}
      />
      <Funds data={data} />
      <Hidden data={data} />
      <Toast />
    </>
  );
}

function Watchlist() {
  const t = useWords();
  return (
    <Pane<WatchlistResponse>
      bare="titled"
      id="watchlist"
      title={t("watchlist.watchlist")}
      route={screenRoutes.watchlist}
      asOf="panes.asof.list"
      // The list has no time of its own; the newest thing on it is when it last changed.
      updatedAt={(d) =>
        d.items
          .map((i) => i.added_at)
          .sort()
          .at(-1) ?? null
      }
      windowHours={24 * 365}
    >
      {(d) => <Body data={d} />}
    </Pane>
  );
}

const pane: PaneDef = { ...meta, Component: Watchlist };
export default pane;
