// The numbers that size the stock up: market value, the 52-week bar, delivery, our ranking and price against profit.
// Each figure carries its own date. Absent, title and all, while the stock has none of them (a small stock often has none).
import type { StockEntry } from "@stockpilot/contract";
import { money, shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { priceNow, usePrices } from "../../panekit/overlay";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { rangePosition } from "./figures";
import { atClose, Section } from "./Section";
import { useStockEntry } from "./useStockEntry";

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;

/** True when the card has something to say. */
export const hasNumbers = (e: StockEntry | undefined) =>
  Boolean(e?.numbers || e?.rank || e?.results?.valuation || e?.head?.delivery_pct != null);

function Figure({
  testid,
  label,
  children,
  date,
}: {
  testid: string;
  label: string;
  children: React.ReactNode;
  date: string;
}) {
  return (
    <div className="sk-num" data-testid={testid}>
      <dt>{label}</dt>
      <dd>{children}</dd>
      <p className="note">{date}</p>
    </div>
  );
}

function Card({ symbol, e }: { symbol: string; e: StockEntry }) {
  const t = useWords();
  const prices = usePrices();
  const n = e.numbers;
  const price = e.head ? priceNow(e.head, symbol, prices).close : null;
  const readOn = n
    ? fill(t(n.stale ? "stock.n.older" : "stock.n.asOf"), { day: dayYear(n.as_of) })
    : "";
  const val = e.results?.valuation;
  return (
    <dl className="sk-nums" data-testid="stock-numbers">
      {n?.market_cap_cr != null ? (
        <Figure testid="stock-cap" label={t("stock.n.cap")} date={readOn}>
          <b className="num">
            {fill(t("stock.n.capV"), {
              v: n.market_cap_cr.toLocaleString("en-IN", { maximumFractionDigits: 0 }),
            })}
          </b>
        </Figure>
      ) : null}
      {n?.week52 ? (
        <Figure testid="stock-range" label={t("stock.n.range")} date={readOn}>
          <div className="sk-range">
            <div className="sk-bar">
              {price != null ? (
                <span
                  className="sk-mark"
                  data-testid="stock-range-marker"
                  style={{
                    left: `${rangePosition(n.week52.low, n.week52.high, price).toFixed(0)}%`,
                  }}
                />
              ) : null}
            </div>
            <p className="sk-ends num">
              <span>{fill(t("stock.n.rangeLow"), { v: money(n.week52.low) })}</span>
              <span>{fill(t("stock.n.rangeHigh"), { v: money(n.week52.high) })}</span>
            </p>
          </div>
        </Figure>
      ) : null}
      {e.head?.delivery_pct != null ? (
        <Figure
          testid="stock-delivery"
          label={t("stock.n.deliveryH")}
          date={fill(t("stock.n.asOf"), { day: dayYear(e.head.as_of) })}
        >
          {fill(t("stock.n.delivery"), { p: e.head.delivery_pct.toFixed(0) })}
        </Figure>
      ) : null}
      {e.rank ? (
        <Figure
          testid="stock-rank"
          label={t("stock.n.rankH")}
          date={fill(t("stock.n.asOf"), { day: dayYear(e.rank.as_of) })}
        >
          {fill(t("stock.n.rank"), { n: String(e.rank.rank), of: String(e.rank.of) })}
        </Figure>
      ) : null}
      {val ? (
        <Figure
          testid="stock-pe"
          label={t("stock.n.peH")}
          date={fill(t("stock.n.asOf"), { day: dayYear(val.price_on) })}
        >
          {fill(t("stock.n.pe"), { pe: val.pe.toFixed(0) })}
        </Figure>
      ) : null}
    </dl>
  );
}

function Numbers({ symbol }: { symbol: string }) {
  const t = useWords();
  if (!hasNumbers(useStockEntry(symbol))) return null;
  return (
    <Sec icon="facts" title={t("stock.numbersH")} sub={t("stock.numbersP")}>
      <Section
        bare
        id="stock-numbers"
        title={t("stock.numbersH")}
        symbol={symbol}
        updatedAt={(e) => (e?.head ? atClose(e.head.as_of) : null)}
        windowHours={72}
      >
        {(e) => (e && hasNumbers(e) ? <Card symbol={symbol} e={e} /> : null)}
      </Section>
    </Sec>
  );
}

export function NumbersSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="numbers" quiet>
      <Numbers symbol={symbol} />
    </Bannered>
  );
}
