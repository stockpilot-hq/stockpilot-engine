// Today: the approved layout, made in the browser from the `today` screen (every stock, the filings, the indices) and the owner-data call
// (what is held, watched and hidden, and the money left). A headline that says what to do (or "Nothing to do today."), the
// holdings date, the calls grouped Sell, Trim and Buy with why each is there, and the stock pane on the right. Under them:
// the market line, the stocks we hold or watch that are in the news, and the filings that touch them. A part with no data is left out.
import {
  type InTheNewsRow,
  inTheNews,
  type StockListRow,
  type TodayAction,
  type TodayCall,
  type TodayListed,
  type TodayResponse,
  type TodayScreen as TodayScreenPayload,
  todayView,
} from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { shortDay } from "../../format";
import { Bannered, Pane } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { todayLine } from "../_kit/hooks";
import { type Group as ListGroup, ListPage } from "../_kit/ListPage";
import { OwnerGate } from "../_kit/OwnerGate";
import { useOwnerData } from "../_kit/ownerData";
import { verdictOf } from "../_kit/stockbits";
import type { StockView, Verdict } from "../_kit/types";
import { ChangedStrip } from "../marks/Strip";
import { EventsSection } from "./Events";
import { InTheNewsSection } from "./News";
import "./today.css";
import { meta } from "./meta";

/** The groups in the order they show: what to sell first, then what to trim, then what to buy, then what to keep, then what
 * comes closest to a buy. A trim wears the "weak" chip, whose word is "Trim". The first three are actions and start open;
 * Keep and Closest to a buy start folded with their count. */
const GROUPS = [
  { id: "sell", key: "today.secSell", sentence: "today.secSellP", cls: "r-sell", chip: "sell" },
  { id: "trim", key: "today.secWeak", sentence: "today.secWeakP", cls: "r-weak", chip: "weak" },
  { id: "buy", key: "today.secBuy", sentence: "today.secBuyP", cls: "r-buy", chip: "buy" },
  {
    id: "two_views",
    key: "today.secTwo",
    sentence: "today.secTwoP",
    cls: "r-watch",
    chip: "watch",
  },
  { id: "keep", key: "today.secKeep", sentence: "today.secKeepP", cls: "r-keep", chip: "keep" },
  {
    id: "closest",
    key: "today.secClosest",
    sentence: "today.secClosestP",
    cls: "r-watch",
    chip: "watch",
  },
] as const satisfies readonly {
  id: TodayAction | TodayListed["action"];
  key: string;
  sentence: string;
  cls: string;
  chip: Verdict;
}[];

/** The groups that start open: the ones that ask us to act, and the stocks whose two views disagree. */
const OPEN = ["sell", "trim", "buy", "two_views"];

const chipOf = (a: TodayCall["action"] | TodayListed["action"]): Verdict =>
  GROUPS.find((g) => g.id === a)?.chip ?? "keep";

/** One call on the list: its action sets the chip, its chance sets the meter. */
const viewOf = (c: TodayCall | TodayListed): StockView => ({
  id: c.symbol,
  name: c.name,
  symbol: c.symbol,
  sector: "",
  exchange: "NSE",
  // One word with the stock's pane: a Sell, Trim or Buy is the portfolio rule's word; any other row wears the call's own word, and only a
  // row whose stock has none falls back to its group's.
  verdict: ["sell", "trim", "buy"].includes(c.action)
    ? chipOf(c.action)
    : (verdictOf(c.verdict) ?? chipOf(c.action)),
  strength: c.chance === null ? null : Math.round(c.chance * 100),
  price: c.price,
  prev: c.prev_close,
  priceOn: c.price_on,
  change: c.change ?? null,
  model: c.model_view ?? null,
  levels: { up_at: c.up_at, down_at: c.down_at },
});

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

const NO_STOCKS: StockListRow[] = [];

function Body({ d, news }: { d: TodayResponse; news: InTheNewsRow[] }) {
  const t = useWords();
  const lang = getLang() === "bn" ? "bn" : "en";
  const all = [...d.calls, ...d.two_views, ...d.keeps, ...d.closest];
  const calls = new Map(all.map((c) => [c.symbol, c]));
  const rows = all.map(viewOf);
  const group = (id: (typeof GROUPS)[number]["id"]): ListGroup => {
    const g = GROUPS.find((x) => x.id === id) ?? GROUPS[0];
    return { id: g.id, label: t(g.key), sentence: t(g.sentence), cls: g.cls };
  };
  const actionOf = (s: StockView): (typeof GROUPS)[number]["id"] =>
    calls.get(s.id)?.action ?? "buy";
  const sub = d.holdings_as_of
    ? fill(t("today.holdingsAsOf"), { day: shortDay(d.holdings_as_of) })
    : t("today.noHoldings");
  return (
    <>
      <Bannered screen="today" section="calls">
        <ListPage
          banners={
            <>
              {d.as_of ? <CallsBanner day={d.as_of} /> : null}
              <ChangedStrip />
            </>
          }
          live
          keepOrder
          fold={{ key: "sp.todayfold", open: OPEN }}
          className="td"
          actions={
            <button type="button" className="td-print" onClick={() => window.print()}>
              {t("v3.print")}
            </button>
          }
          eyebrow={todayLine(lang)}
          title={d.line[lang]}
          sub={sub}
          rows={rows}
          chips={[
            { id: "all", label: t("_kit.all"), test: () => true },
            ...GROUPS.map((g) => ({
              id: g.id,
              label: t(g.key),
              test: (s: StockView) => actionOf(s) === g.id,
            })),
          ]}
          groupOf={(s) => group(actionOf(s))}
          groupOrder={GROUPS.map((g) => g.id)}
          // The one line under a row: the first reason the call stands on, led by "Two views" where the model and the code disagree.
          lineOf={(s) => {
            const why = calls.get(s.id)?.why[0]?.[lang];
            const lead = s.model?.two_views ? t("_kit.twoViews") : null;
            return [lead, why].filter(Boolean).join(" \u00b7 ") || null;
          }}
          empty={t("today.empty")}
          tableCols={["sector"]}
        />
      </Bannered>
      {d.market ? (
        <Bannered screen="today" section="market">
          <section className="td-market k-tile card" data-pane="market-health">
            <h2 className="k-eyebrow">{t("today.market")}</h2>
            <p data-testid="market-line">{d.market[lang]}</p>
            <p className="k-note" data-testid="market-asof">
              {fill(t("today.marketAsOf"), {
                day: `${shortDay(d.market.as_of)} ${d.market.as_of.slice(0, 4)}`,
              })}
            </p>
          </section>
        </Bannered>
      ) : null}
      <InTheNewsSection rows={news} />
      <EventsSection events={d.events} />
    </>
  );
}

export function TodayScreen() {
  const t = useWords();
  useOwnerData(); // starts beside the screen read; the body shares its answer
  return (
    <section className="td-wrap">
      <Pane<TodayScreenPayload>
        bare="titled"
        id="today"
        title={t("today.heading")}
        screen="today"
        asOf="panes.asof.calls"
        updatedAt={(d) => (d.as_of ? `${d.as_of}T15:30:00+05:30` : null)}
        windowHours={72}
      >
        {(screen) => (
          <OwnerGate list={screen.body.sections.stocks?.stocks ?? NO_STOCKS}>
            {(owner) => (
              <Body
                d={todayView(screen, owner)}
                news={inTheNews(screen.body.sections.news, owner)}
              />
            )}
          </OwnerGate>
        )}
      </Pane>
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: TodayScreen };
export default pane;
