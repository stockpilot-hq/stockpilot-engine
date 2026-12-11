// The market card (M-a): collapsed, two lines (four indices and India VIX; then breadth, FII and DII net, best and worst sector);
// open, the full detail under a hairline. The whole head is the button. A part with no data says so in one short line.
// Read from the market screen: the Jobs write each index's 30-day trend and the day's 52-week counts into it; a part without them is left out.
import type {
  IndexLevel,
  MarketFlows,
  MarketMovers,
  MarketPayload,
  MarketSector,
} from "@stockpilot/contract";
import { useState } from "react";
import { pct, shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";
import {
  bestWorst,
  cardIndices,
  findVix,
  flowsBiggestFirst,
  indicesBiggestFirst,
  sectorsBestFirst,
  trendPoints,
  trendTone,
  vixWord,
} from "./marketview";

type Sections = MarketPayload["body"]["sections"];
const level = (v: number, dp = 0) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const dayText = (d: string | null) => (d ? `${shortDay(d)} ${d.slice(0, 4)}` : "");
const tone = (v: number) => (v >= 0 ? "up" : "dn");

function Chevron() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function Rs({ v }: { v: number }) {
  const t = useWords();
  const sign = v >= 0 ? "+" : "−";
  return (
    <b
      className={`num ${tone(v)}`}
    >{`${sign}${t("mk.card.cr").replace("{n}", level(Math.abs(v)))}`}</b>
  );
}

/** The 44 by 22 trend line of the last 30 days; nothing when the Jobs sent fewer than two closes. */
function Trend({
  closes,
  name,
  wide = false,
}: {
  closes: readonly number[];
  name: string;
  wide?: boolean;
}) {
  const t = useWords();
  const points = trendPoints(closes);
  if (!points) return null;
  return (
    <svg
      className={wide ? "mk-trend wide" : "mk-trend"}
      data-testid="trend"
      data-tone={trendTone(closes)}
      viewBox="0 0 44 22"
      preserveAspectRatio={wide ? "none" : undefined}
      width={wide ? undefined : 44}
      height={wide ? undefined : 22}
      role="img"
      aria-label={t("mk.card.trend").replace("{name}", name)}
    >
      <polyline
        points={points}
        fill="none"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Line1({ s }: { s: Sections }) {
  const t = useWords();
  const all = s.indices?.indices ?? [];
  const four = cardIndices(all);
  const vix = findVix(all);
  if (!four.length && !vix) return <p className="mk-none">{t("mk.card.none")}</p>;
  return (
    <>
      {four.map((c, i) => (
        <div key={c.id} className="mk-i" data-slot={`i${i + 1}`}>
          <span className="mk-nm">{c.short}</span>
          <span className="mk-vl num">
            {c.level.close === null ? "–" : level(c.level.close)}{" "}
            {c.level.change_pct === null ? null : (
              <span className={tone(c.level.change_pct)}>{pct(c.level.change_pct)}</span>
            )}
          </span>
          <Trend closes={c.level.trend} name={c.short} />
        </div>
      ))}
      {vix?.close != null ? (
        <div className="mk-i" data-slot="vix">
          <span className="mk-nm">{t("mk.card.vix")}</span>
          <span className="mk-vl num">
            {level(vix.close, 2)}{" "}
            <span className={`mk-vw ${vixWord(vix.close)}`}>
              {t(`mk.card.${vixWord(vix.close)}`)}
            </span>
          </span>
        </div>
      ) : null}
    </>
  );
}

function Line2({ s }: { s: Sections }) {
  const t = useWords();
  const b = s.indices?.breadth;
  const total = b ? b.advances + b.declines + b.unchanged : 0;
  const today = s.flows?.days[0];
  const bw = bestWorst(s.sector?.sectors ?? []);
  const w52 = s.indices?.week52;
  return (
    <>
      {b && total > 0 ? (
        <span className="mk-s" data-slot="breadth">
          <span className="mk-bbar" title={t("mk.card.bar")}>
            <i style={{ width: `${(b.advances / total) * 100}%` }} />
          </span>
          <span className="num">
            <span className="up">{t("mk.card.up").replace("{n}", level(b.advances))}</span>
            {" / "}
            <span className="dn">{t("mk.card.down").replace("{n}", level(b.declines))}</span>
          </span>
        </span>
      ) : null}
      {today ? (
        <>
          <span className="mk-s" data-slot="fii">
            <span className="mk-lab">{t("mk.card.fii")}</span>
            <Rs v={today.fii.net} />
          </span>
          <span className="mk-s" data-slot="dii">
            <span className="mk-lab">{t("mk.card.dii")}</span>
            <Rs v={today.dii.net} />
          </span>
        </>
      ) : null}
      {bw ? (
        <>
          <span className="mk-s" data-slot="best">
            <span className="mk-lab">{t("mk.card.best")}</span>
            <b>{bw.best.name}</b>
            <span className="up num">{pct(bw.best.d1 ?? 0)}</span>
          </span>
          <span className="mk-s" data-slot="worst">
            <span className="mk-lab">{t("mk.card.worst")}</span>
            <b>{bw.worst.name}</b>
            <span className="dn num">{pct(bw.worst.d1 ?? 0)}</span>
          </span>
        </>
      ) : null}
      {w52 ? (
        <span className="mk-s" data-slot="week52">
          <span className="mk-lab">{t("mk.card.w52")}</span>
          <span className="num">
            <span className="up">{t("mk.card.highs").replace("{n}", level(w52.highs))}</span>
            {" / "}
            <span className="dn">{t("mk.card.lows").replace("{n}", level(w52.lows))}</span>
          </span>
        </span>
      ) : null}
    </>
  );
}

/** Indices beyond the four headline ones that the open card lists. */
const MORE_INDICES = 8;
/** Movers and sectors the open card lists on each side. */
const SHORT_LIST = 5;

function Indices({ s }: { s: Sections["indices"] }) {
  const t = useWords();
  const all = s?.indices ?? [];
  const head = cardIndices(all);
  const shown = new Set(head.map((c) => c.level.name));
  // The four headline indices get a chart; of the rest only the six that moved most, so the card stays short.
  const list = indicesBiggestFirst(all.filter((i) => !shown.has(i.name))).slice(0, MORE_INDICES);
  return (
    <section className="mk-block" data-testid="detail-indices">
      <h3>{t("mk.idx.title")}</h3>
      {head.length + list.length === 0 ? (
        <p className="mk-none">{t("mk.idx.none")}</p>
      ) : (
        <>
          <p className="mk-order">
            {t("mk.idx.order")} {t("mk.idx.asOf").replace("{day}", dayText(s?.as_of ?? null))}
          </p>
          {s && s.missing_days.length > 0 ? (
            <p className="pane-state stale">
              {t("mk.idx.missing").replace("{days}", s.missing_days.map(shortDay).join(", "))}
            </p>
          ) : null}
          <div className="mk-icards mk-heads">
            {head.map((c) => (
              <div key={c.id} className="mk-icard" data-testid="index-card">
                <span className="mk-nm">{c.short}</span>
                <b className="num">{c.level.close === null ? "–" : level(c.level.close, 2)}</b>
                {c.level.change_pct === null ? null : (
                  <span className={`num ${tone(c.level.change_pct)}`}>
                    {pct(c.level.change_pct, 2)}
                  </span>
                )}
                <Trend closes={c.level.trend} name={c.short} wide />
              </div>
            ))}
          </div>
          <div className="mk-icards">
            {list.map((i: IndexLevel) => (
              <div key={i.name} className="mk-icard" data-testid="index-card">
                <span className="mk-nm">{i.name.replace(/^NIFTY /, "Nifty ")}</span>
                <b className="num">{i.close === null ? "–" : level(i.close, 2)}</b>
                {i.change_pct === null ? null : (
                  <span className={`num ${tone(i.change_pct)}`}>{pct(i.change_pct, 2)}</span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      <Breadth s={s} />
    </section>
  );
}

function Breadth({ s }: { s: Sections["indices"] }) {
  const t = useWords();
  const b = s?.breadth;
  const total = b ? b.advances + b.declines + b.unchanged : 0;
  if (!b || total === 0) return <p className="mk-none">{t("mk.idx.noBreadth")}</p>;
  const w = (n: number) => `${((n / total) * 100).toFixed(1)}%`;
  return (
    <div data-testid="detail-breadth">
      <div className="mk-bar" role="img" aria-label={t("mk.idx.breadth")}>
        <span className="up-bg" style={{ width: w(b.advances) }} />
        <span className="flat-bg" style={{ width: w(b.unchanged) }} />
        <span className="dn-bg" style={{ width: w(b.declines) }} />
      </div>
      <p className="k-note">
        <b className="up">{b.advances}</b> {t("mk.idx.rose")} · <b className="dn">{b.declines}</b>{" "}
        {t("mk.idx.fell")} · {b.unchanged} {t("mk.idx.same")}
      </p>
    </div>
  );
}

function Flows({ s }: { s: MarketFlows | undefined }) {
  const t = useWords();
  const today = s?.days[0];
  return (
    <section className="mk-block" data-testid="detail-flows">
      <h3>{t("mk.flows.title")}</h3>
      {!s || !today ? (
        <p className="mk-none">{t("mk.flows.none")}</p>
      ) : (
        <>
          <p className="mk-order">{t("mk.flows.order").replace("{day}", dayText(today.date))}</p>
          {s.missing_days.length > 0 ? (
            <p className="pane-state stale">
              {t("mk.flows.missing").replace("{days}", s.missing_days.map(shortDay).join(", "))}
            </p>
          ) : null}
          {flowsBiggestFirst(today).map((f) => (
            <div key={f.id} className="mk-flow">
              <b>{t(`mk.flows.${f.id}`)}</b>
              <span className="num">
                {t("mk.flows.buy")} {level(f.amounts.buy)} · {t("mk.flows.sell")}{" "}
                {level(f.amounts.sell)} · {t("mk.flows.net")} <Rs v={f.amounts.net} />
              </span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function Movers({ s }: { s: MarketMovers | undefined }) {
  const t = useWords();
  const has = s?.as_of && (s.gainers.length > 0 || s.losers.length > 0);
  const list = (title: string, none: string, rows: MarketMovers["gainers"]) => (
    <div>
      <h4>{title}</h4>
      {rows.length === 0 ? (
        <p className="mk-none">{none}</p>
      ) : (
        <ul className="mk-rows">
          {[...rows]
            .sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct))
            .slice(0, SHORT_LIST)
            .map((m) => (
              <li key={m.symbol} title={t("mk.mv.traded").replace("{n}", level(m.turnover_cr))}>
                <span>{m.name ?? m.symbol}</span>
                <span className={`num ${tone(m.change_pct)}`}>{pct(m.change_pct, 2)}</span>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
  return (
    <section className="mk-block" data-testid="detail-movers">
      <h3>{t("mk.mv.title")}</h3>
      {!s || !has ? (
        <p className="mk-none">{t("mk.mv.none")}</p>
      ) : (
        <>
          <p className="mk-order">{t("mk.mv.order").replace("{floor}", String(s.floor_cr))}</p>
          <div className="mk-two">
            {list(t("mk.mv.gainers"), t("mk.mv.noneUp"), s.gainers)}
            {list(t("mk.mv.losers"), t("mk.mv.noneDown"), s.losers)}
          </div>
        </>
      )}
    </section>
  );
}

function SectorsBlock({ s }: { s: MarketSector | undefined }) {
  const t = useWords();
  const ranked = sectorsBestFirst(s?.sectors ?? []);
  // The strongest three and the weakest three; the card says the order, the rest are in the sector list.
  const list = ranked.length > 6 ? [...ranked.slice(0, 3), ...ranked.slice(-3)] : ranked;
  return (
    <section className="mk-block" data-testid="detail-sector">
      <h3>{t("mk.sector.title")}</h3>
      {list.length === 0 ? (
        <p className="mk-none">{t("mk.sector.none")}</p>
      ) : (
        <>
          <p className="mk-order">{t("mk.sector.order")}</p>
          <ul className="mk-rows">
            {list.map((x) => (
              <li key={x.name}>
                <span>{x.name}</span>
                {x.d1 === null ? (
                  <span className="k-note">–</span>
                ) : (
                  <span className={`num ${tone(x.d1)}`}>{pct(x.d1, 2)}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Card({ s }: { s: Sections }) {
  const t = useWords();
  const [open, setOpen] = useState(false);
  return (
    <div className="mk-card" data-open={open ? "1" : "0"}>
      {/* biome-ignore lint/a11y/useSemanticElements: the head holds blocks (lines of figures), which a <button> cannot */}
      <div
        className="mk-head"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={t("mk.card.label")}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen(!open);
          }
        }}
      >
        <div className="mk-lines">
          <div className="mk-l1" data-testid="card-line1">
            <Line1 s={s} />
          </div>
          <div className="mk-l2" data-testid="card-line2">
            <Line2 s={s} />
          </div>
        </div>
        <span className="mk-chev" aria-hidden="true">
          <Chevron />
        </span>
      </div>
      {open ? (
        <div className="mk-body" data-testid="card-body">
          <Indices s={s.indices} />
          <div className="mk-col">
            <Flows s={s.flows} />
            <SectorsBlock s={s.sector} />
          </div>
          <div className="mk-col">
            <Movers s={s.movers} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function MarketCard() {
  const t = useWords();
  return (
    <Pane<MarketPayload>
      id="market-card"
      title={t("mk.title")}
      screen="market"
      bare
      updatedAt={(d) => {
        const day = d.body.sections.indices?.as_of;
        return day ? `${day}T15:30:00+05:30` : null;
      }}
      windowHours={96}
    >
      {(d) => <Card s={d.body.sections} />}
    </Pane>
  );
}
