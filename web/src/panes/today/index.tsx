// Today: the approved layout, made in the browser from the `today` screen (every stock, the filings, the indices) and the owner-data call
// (what is held, watched and hidden, and the money left). A headline that says what to do (or "Nothing to do today."), the
// holdings date, the calls grouped Sell, Trim and Buy with why each is there, and the stock pane on the right. Under them:
// the market line and the filings that touch stocks we hold or watch. A part with no data is left out.
import {
  marketLine,
  type OwnerData,
  type StockListRow,
  type TodayAction,
  type TodayCall,
  type TodayScreen as TodayScreenPayload,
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
import { ourEvents, todayCalls } from "../_kit/owner";
import { useOwnerData } from "../_kit/ownerData";
import type { StockView, Verdict } from "../_kit/types";
import { EventsSection } from "./Events";
import "./today.css";
import { meta } from "./meta";

/** The groups in the order they show: what to sell first, then what to trim, then what to buy. A trim wears the "weak"
 * chip, whose word is "Trim". */
const GROUPS = [
  { id: "sell", key: "today.secSell", sentence: "today.secSellP", cls: "r-sell", chip: "sell" },
  { id: "trim", key: "today.secWeak", sentence: "today.secWeakP", cls: "r-weak", chip: "weak" },
  { id: "buy", key: "today.secBuy", sentence: "today.secBuyP", cls: "r-buy", chip: "buy" },
] as const satisfies readonly {
  id: TodayAction;
  key: string;
  sentence: string;
  cls: string;
  chip: Verdict;
}[];

const chipOf = (a: TodayAction): Verdict => GROUPS.find((g) => g.id === a)?.chip ?? "keep";

/** One call on the list: its action sets the chip, its chance sets the meter. */
const viewOf = (c: TodayCall): StockView => ({
  id: c.symbol,
  name: c.name,
  symbol: c.symbol,
  sector: "",
  exchange: "NSE",
  verdict: chipOf(c.action),
  strength: c.chance === null ? 0 : Math.round(c.chance * 100),
  price: c.price,
  prev: c.prev_close,
  priceOn: c.price_on,
  spark: [],
  change: null,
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

/** What Today shows, made from the screen and the owner's data. */
function made(screen: TodayScreenPayload, owner: OwnerData) {
  const sections = screen.body.sections;
  const list = sections.stocks?.stocks ?? NO_STOCKS;
  const { calls, line } = todayCalls(list, owner);
  const days = list
    .filter((s) => calls.some((c) => c.symbol === s.symbol))
    .map((s) => s.call_on ?? "");
  return {
    line,
    calls,
    as_of: days.reduce<string | null>((a, d) => (d && (!a || d > a) ? d : a), null),
    holdings_as_of: owner.held_as_of,
    events: {
      as_of: sections.events?.as_of ?? null,
      rows: ourEvents(sections.events?.events ?? [], list, owner),
    },
    market: marketLine(sections.indices),
  };
}

function Body({ d }: { d: ReturnType<typeof made> }) {
  const t = useWords();
  const lang = getLang() === "bn" ? "bn" : "en";
  const calls = new Map(d.calls.map((c) => [c.symbol, c]));
  const rows = d.calls.map(viewOf);
  const group = (id: TodayAction): ListGroup => {
    const g = GROUPS.find((x) => x.id === id) ?? GROUPS[0];
    return { id: g.id, label: t(g.key), sentence: t(g.sentence), cls: g.cls };
  };
  const actionOf = (s: StockView) => calls.get(s.id)?.action ?? "buy";
  const sub = d.holdings_as_of
    ? fill(t("today.holdingsAsOf"), { day: shortDay(d.holdings_as_of) })
    : t("today.noHoldings");
  return (
    <>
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
          reasonsOf={(s) => calls.get(s.id)?.why.map((w) => w[lang]) ?? []}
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
            {(owner) => <Body d={made(screen, owner)} />}
          </OwnerGate>
        )}
      </Pane>
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: TodayScreen };
export default pane;
