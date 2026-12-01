// Today: the approved layout, fed by GET /api/today. A headline and one line under it, "In the news" tiles for stocks we
// hold or watch, filter chips with List / Table, the grouped list on the left and the stock pane (header card and price
// chart) on the right. A row selects the stock in that pane. Nothing here is sample data: a part with no data is left out.
import {
  screenRoutes,
  type TodayNews,
  type TodayResponse,
  type TodayStock,
} from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { dayMove, pct, shortDay } from "../../format";
import { Bannered, Pane } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { todayLine } from "../_kit/hooks";
import { type Group as ListGroup, ListPage } from "../_kit/ListPage";
import type { StockView, Verdict } from "../_kit/types";
import { VChip } from "../_kit/ui";
import { verdictKey } from "../stock/StockDetail";
import { EventsSection } from "./Events";
import "./today.css";
import { meta } from "./meta";

const GROUPS = [
  { id: "sell", key: "today.secSell", sentence: "today.secSellP", cls: "r-sell", chip: "sell" },
  { id: "weak", key: "today.secWeak", sentence: "today.secWeakP", cls: "r-weak", chip: "weak" },
  {
    id: "fine_keep",
    key: "today.secKeep",
    sentence: "today.secKeepP",
    cls: "r-keep",
    chip: "keep",
  },
  {
    id: "close_to_buy",
    key: "today.secNear",
    sentence: "today.secNearP",
    cls: "r-buy",
    chip: "buy",
  },
  { id: "unusual", key: "today.secOdd", sentence: "today.secOddP", cls: "r-watch", chip: "watch" },
] as const satisfies readonly {
  id: keyof TodayResponse["groups"];
  key: string;
  sentence: string;
  cls: string;
  chip: Verdict;
}[];
type GroupId = (typeof GROUPS)[number]["id"];

/** One stock on the list: the group it sits in sets its chip, its chance sets the meter. */
const viewOf = (s: TodayStock, chip: Verdict): StockView => ({
  id: s.symbol,
  name: s.name ?? s.symbol,
  symbol: s.symbol,
  sector: s.sector ?? "",
  exchange: "NSE",
  verdict: chip,
  strength: s.chance === null ? 0 : Math.round(s.chance * 100),
  price: s.price,
  prev: s.prev_close,
  priceOn: s.price_on,
  spark: s.spark,
  change: s.change ?? null,
});

function InNews({ news, onPick }: { news: TodayNews[]; onPick: (symbol: string) => void }) {
  const t = useWords();
  if (!news.length) return null;
  return (
    <section className="td-news" data-testid="today-news">
      <h2 className="k-eyebrow">{t("v3.inNews")}</h2>
      <div className="td-newsgrid">
        {news.map((n) => {
          const v = n.verdict ? verdictKey(n.verdict) : null;
          return (
            <button
              key={n.symbol}
              type="button"
              className="td-ntile"
              onClick={() => onPick(n.symbol)}
            >
              <b>{n.name ?? n.symbol}</b>
              {v ? <VChip v={v} /> : null}
              <span className={n.direction === "good" ? "up" : "dn"}>
                {n.direction === "good" ? `▲ ${t("v3.helps")}` : `▼ ${t("v3.hurts")}`}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The newest market day whose calls should exist: today after the close (4 pm IST) on a weekday, else the weekday before. */
export function lastMarketDay(now: Date): string {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  if (ist.getUTCHours() < 16) ist.setUTCDate(ist.getUTCDate() - 1);
  while (ist.getUTCDay() === 0 || ist.getUTCDay() === 6) ist.setUTCDate(ist.getUTCDate() - 1);
  return ist.toISOString().slice(0, 10);
}

/** "Calls are from <date>": its own banner at the top of Today, amber when a newer market day has passed. */
export function CallsBanner({ day, now = new Date() }: { day: string; now?: Date }) {
  const t = useWords();
  const old = day < lastMarketDay(now);
  return (
    <p className={`td-calls${old ? " old" : ""}`} data-testid="calls-banner">
      <b>{fill(t("today.callsFrom"), { day: shortDay(day) })}</b>
      {old ? <span>{t("today.callsOld")}</span> : null}
    </p>
  );
}

function Body({ d }: { d: TodayResponse }) {
  const t = useWords();
  const lang = getLang() === "bn" ? "bn" : "en";
  // The call line's own stocks that no group lists (a buy we do not yet watch) sit under Close to a buy.
  const groupOfSymbol = new Map<string, GroupId>();
  const rows: StockView[] = [];
  const stockOf = new Map<string, TodayStock>();
  // Sells worst chance first (the call line's order); every other group strongest first.
  const sorted = (id: GroupId) =>
    [...d.groups[id]].sort((a, b) =>
      id === "sell"
        ? (a.chance ?? 1) - (b.chance ?? 1) || a.symbol.localeCompare(b.symbol)
        : (b.chance ?? 0) - (a.chance ?? 0) || a.symbol.localeCompare(b.symbol),
    );
  for (const g of GROUPS)
    for (const s of sorted(g.id)) {
      if (groupOfSymbol.has(s.symbol)) continue;
      groupOfSymbol.set(s.symbol, g.id);
      stockOf.set(s.symbol, s);
      rows.push(viewOf(s, g.chip));
    }
  for (const s of d.line_stocks)
    if (!groupOfSymbol.has(s.symbol)) {
      const g = d.call_line.kind === "sell" ? "sell" : "close_to_buy";
      groupOfSymbol.set(s.symbol, g);
      stockOf.set(s.symbol, s);
      rows.push(viewOf(s, d.call_line.kind === "sell" ? "sell" : "buy"));
    }
  const gid = (s: StockView) => groupOfSymbol.get(s.id) ?? "fine_keep";
  const group = (id: GroupId): ListGroup => {
    const g = GROUPS.find((x) => x.id === id) ?? GROUPS[2];
    return { id: g.id, label: t(g.key), sentence: t(g.sentence), cls: g.cls };
  };
  const noCall = d.stale_held.length;
  const sub = [noCall > 0 ? fill(t("today.noFreshN"), { n: String(noCall) }) : ""]
    .filter(Boolean)
    .join(" ");
  const reasons = (s: StockView) => {
    const x = stockOf.get(s.id);
    const out: string[] = [];
    if (x?.held) out.push(t("today.youHoldT"));
    if (groupOfSymbol.get(s.id) === "unusual") {
      const m = dayMove(s.price, s.prev);
      if (m !== null) out.push(`${pct(m)} ${t("stock.today")}`);
    }
    return out;
  };
  return (
    <Bannered screen="today" section="calls">
      {d.as_of ? <CallsBanner day={d.as_of} /> : null}
      <ListPage
        live
        keepOrder
        className="td"
        actions={
          <button type="button" className="td-print" onClick={() => window.print()}>
            {t("v3.print")}
          </button>
        }
        eyebrow={todayLine(lang)}
        title={d.call_line[lang]}
        sub={sub}
        top={<InNews news={d.news} onPick={() => undefined} />}
        rows={rows}
        chips={[
          { id: "all", label: t("_kit.all"), test: () => true },
          ...GROUPS.map((g) => ({
            id: g.id,
            label: t(g.key),
            test: (s: StockView) => gid(s) === g.id,
          })),
        ]}
        groupOf={(s) => group(gid(s))}
        groupOrder={GROUPS.map((g) => g.id)}
        reasonsOf={reasons}
        empty={t("today.empty")}
        tableCols={["sector"]}
      />
    </Bannered>
  );
}

export function TodayScreen() {
  const t = useWords();
  return (
    <section className="td-wrap">
      <Pane<TodayResponse>
        bare="titled"
        id="today"
        title={t("today.heading")}
        route={screenRoutes.today}
        asOf="panes.asof.calls"
        updatedAt={(d) => (d.as_of ? `${d.as_of}T15:30:00+05:30` : null)}
        windowHours={72}
      >
        {(d) => <Body d={d} />}
      </Pane>
      <EventsSection />
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: TodayScreen };
export default pane;
