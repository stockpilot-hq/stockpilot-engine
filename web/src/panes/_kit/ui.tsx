// Shared v3 pieces: the stock row, the meter, the section heading, the segmented switch.
import { chipKey } from "@stockpilot/contract";
import { type ReactNode, useEffect, useState } from "react";
import { type Crossing, dayMove } from "../../panekit";
import { keyOf, useT, v } from "../../words";
import { changeSeen } from "./changed";
import "./row.css";
import { useOwnerMarks } from "./ownerMarks";
import type { StockView } from "./types";
import "./kit.css";

export function VChip({ verdict }: { verdict: string }) {
  const t = useT();
  return <span className={`chip v-${verdict}`}>{t(keyOf(`stock.verdict.${verdict}`))}</span>;
}

const ICONS: Record<string, string> = {
  chart: "m3 17 6-6 4 4 7-8-1.4-1.4L13 12.2l-4-4-7 7L3 17Z",
  call: "M12 2 1 21h22L12 2Zm1 15h-2v-2h2v2Zm0-4h-2V9h2v4Z",
  facts: "M4 4h16v2H4V4Zm0 7h16v2H4v-2Zm0 7h10v2H4v-2Z",
  hold: "M20 6h-4V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2ZM10 4h4v2h-4V4Z",
  news: "M4 5h13v14H5a1 1 0 0 1-1-1V5Zm15 3h1a1 1 0 0 1 1 1v8a2 2 0 0 1-2 2V8ZM7 8h7v2H7V8Zm0 4h7v2H7v-2Z",
  peers:
    "M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13Zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.700-3.500-7-3.500Z",
  star: "m12 17.3 6.2 3.700-1.600-7L22 9.200l-7.200-.6L12 2 9.200 8.600 2 9.200 7.400 14l-1.600 7 6.200-3.700Z",
};
export function Icon({ name }: { name: keyof typeof ICONS | string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.chart} fill="currentColor" />
    </svg>
  );
}

/** An open section: icon, bold heading, one plain sentence, then its content. No card, no tab. */
export function Sec({
  icon,
  title,
  sub,
  children,
  aside,
}: {
  icon: string;
  title: string;
  sub?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="sk-sec k-sec">
      <div className="sk-sh">
        <span className="sk-ic" aria-hidden="true">
          <Icon name={icon} />
        </span>
        <div className="sk-stt">
          <h3>{title}</h3>
          {sub ? <p>{sub}</p> : null}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Seg<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { id: T; label: string; n?: number }[];
  label: string;
}) {
  return (
    <div className="k-seg" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
        >
          {o.label}
          {o.n !== undefined ? <span className="k-n num">{o.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Tile({
  title,
  children,
  wide,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={`k-tile card${wide ? " wide" : ""}`}>
      <h2 className="k-eyebrow">{title}</h2>
      {children}
    </section>
  );
}

/** The day's move under a price, green or red; nothing when we hold no earlier close. */
export function DayMove({ price, prev }: { price: number | null; prev: number | null }) {
  const t = useT();
  const day = dayMove(price, prev);
  return day === null ? null : (
    <span className={day >= 0 ? "up" : "dn"}>{t("fig.signedPct", { v: v.signedPct(day) })}</span>
  );
}

/** The yellow dot of a stock whose live price has crossed a level. */
export function CrossingDot() {
  const t = useT();
  return (
    <span
      className="k-dot"
      role="img"
      aria-label={t("_kit.crossLabel")}
      title={t("_kit.crossLabel")}
      data-testid="crossing-mark"
    />
  );
}

/** The yellow mark's words: which level the live price has reached and which way our view moves. */
export function CrossingNote({ c }: { c: Crossing }) {
  const t = useT();
  return (
    <span className="k-chg" data-testid="crossing-note">
      {t(c.side === "up" ? "_kit.crossUp" : "_kit.crossDown", { level: v.money(c.level) })}
    </span>
  );
}

/** `other`: a stock the news names that we neither hold nor watch; its row has no role chip. */
export type RowRole = "hold" | "watch" | "idea" | "other";

/** The star of a stock: on and off the watchlist, the same on every screen. */
function Star({ st }: { st: StockView }) {
  const t = useT();
  const marks = useOwnerMarks();
  const on = marks.isStarred({ symbol: st.id, isin: st.isin ?? null });
  return (
    <button
      type="button"
      className="k-star"
      data-part="star"
      aria-pressed={on}
      aria-label={t("_kit.watchStar")}
      onClick={() =>
        marks.toggleStar(
          { id: st.id, name: st.name, isin: st.isin },
          t("_kit.added"),
          t("_kit.removed"),
        )
      }
    >
      {on ? "★" : "☆"}
    </button>
  );
}

/** The one stock row of Today, Watchlist, Ideas and Market and News: the approved card header (prototypes/market-news/final.html) and at most
 *  one short line under it. The header is the name (it wraps rather than being cut), the code, a role chip (Holding, Watching, Idea), the call
 *  chip, then the price, the day's move and the star on the right. A screen changes only which rows it lists, their order and what the one line
 *  says (`line`: plain text, never a pill). Nothing else is drawn: no chart, no meter, no second line of facts. */
export function StockRow({
  st,
  relation,
  active,
  onClick,
  line,
  children,
}: {
  st: StockView;
  relation: RowRole;
  active?: boolean;
  onClick?: () => void;
  /** What this screen says about the stock, in one short line (it is clipped to one line). */
  line?: ReactNode;
  /** More of the card under the header, outside the button (Market and News: the stock's stories). */
  children?: ReactNode;
}) {
  const t = useT();
  const shown = st.change && !changeSeen(st.symbol, st.change) ? st.change : null;
  return (
    <div className={`k-lrowwrap srow role-${relation}`} data-testid="stock-row">
      <button
        type="button"
        className={`lrow${shown ? " is-changed" : ""}`}
        data-id={st.id}
        aria-current={active ? "true" : undefined}
        onClick={onClick}
      >
        <span className="lr1">
          <span className="lwho">
            <b className="ln" data-part="name">
              {st.crossing ? <CrossingDot /> : null}
              {shown ? (
                <span
                  className="k-dot"
                  role="img"
                  aria-label={t("marks.mark.label")}
                  title={t("marks.mark.label")}
                  data-testid="change-mark"
                />
              ) : null}
              {st.name}
            </b>
            <span className="lsym" data-part="symbol">
              {st.symbol}
            </span>
            {relation === "other" ? null : (
              <span className={`lchip role ${relation}`} data-part="role">
                {t(
                  `_kit.role${relation === "hold" ? "Hold" : relation === "watch" ? "Watch" : "Idea"}`,
                )}
              </span>
            )}
            {st.noCall ? (
              <span className="lchip call watch" data-part="call" data-testid="rank-chip">
                #{st.rank ?? "–"}
              </span>
            ) : st.verdict ? (
              <span className={`lchip call ${st.verdict}`} data-part="call">
                {t(`stock.verdict.${chipKey(st.verdict, relation === "hold")}`)}
              </span>
            ) : st.thin ? (
              <span className="lchip call watch" data-part="call" data-testid="thin-chip">
                {t("stock.nv.thin")}
              </span>
            ) : null}
          </span>
          <span className="lquote">
            <span className="lpx num" data-part="price">
              {st.price === null ? (
                <span className="k-note">{t("v3.noPrice")}</span>
              ) : (
                t("fig.money", { v: v.money(st.price) })
              )}
            </span>
            <span className="lmv num" data-part="move">
              <DayMove price={st.price} prev={st.prev} />
            </span>
          </span>
        </span>
        {line ? <span className="lline">{line}</span> : null}
      </button>
      {children}
      <Star st={st} />
    </div>
  );
}

/** The Table view every list page shares: sortable by clicking a heading, one row per stock. */
export function StockTable({
  rows,
  onPick,
  cols,
}: {
  rows: StockView[];
  onPick: (id: string) => void;
  cols?: ("sector" | "delivery")[];
}) {
  const t = useT();
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: "chance", dir: -1 });
  const val = (s: StockView, k: string): string | number =>
    k === "name"
      ? s.name
      : k === "chance"
        ? (s.strength ?? -1)
        : k === "price"
          ? (s.price ?? -1)
          : k === "day"
            ? (dayMove(s.price, s.prev) ?? -999)
            : k === "delivery"
              ? (s.delivery ?? -1)
              : s.sector;
  const sorted = [...rows].sort((a, b) => {
    const x = val(a, sort.k);
    const y = val(b, sort.k);
    return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
  });
  const th = (k: string, label: string, right = false) => (
    <th
      className={right ? "r" : ""}
      aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className="k-th"
        onClick={() => setSort({ k, dir: sort.k === k ? (sort.dir === 1 ? -1 : 1) : -1 })}
      >
        {label}
        {sort.k === k ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
  const c = cols ?? [];
  return (
    <div className="k-scroll card k-tablewrap">
      <table className="k-table">
        <thead>
          <tr>
            {th("name", t("v3.colStock"))}
            <th>{t("v3.colView")}</th>
            {th("chance", t("v3.colChance"), true)}
            {th("price", t("v3.colPrice"), true)}
            {th("day", t("v3.colToday"), true)}
            {c.includes("delivery") && th("delivery", t("v3.colDelivery"), true)}
            {c.includes("sector") && th("sector", t("v3.colSector"))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((s) => {
            const day = dayMove(s.price, s.prev);
            return (
              <tr key={s.id} className="k-tr">
                <td>
                  <button type="button" className="k-th" onClick={() => onPick(s.id)}>
                    <b>{s.name}</b> <span className="k-note">{s.symbol}</span>
                  </button>
                </td>
                <td>{s.verdict ? <VChip verdict={s.verdict} /> : null}</td>
                <td className="r num">
                  {s.strength === null ? (
                    <span className="k-note">{t("stock.meter.none")}</span>
                  ) : (
                    t("fig.pct", { v: v.pct(s.strength, 0) })
                  )}
                </td>
                <td className="r num">
                  {s.price === null ? (
                    <span className="k-note">{t("v3.noPrice")}</span>
                  ) : (
                    <>
                      {t("fig.money", { v: v.money(s.price) })}{" "}
                      <span className="k-note">
                        {s.priceOn ? t("fig.day", { v: v.day(s.priceOn) }) : ""}
                      </span>
                    </>
                  )}
                </td>
                <td className={`r num ${day === null ? "" : day >= 0 ? "up" : "dn"}`}>
                  {day === null ? (
                    <span className="k-note">{t("v3.noDay")}</span>
                  ) : (
                    t("fig.signedPct", { v: v.signedPct(day) })
                  )}
                </td>
                {c.includes("delivery") && (
                  <td className="r num">
                    {s.delivery == null ? (
                      <span className="k-note">{t("v3.noDelivery")}</span>
                    ) : (
                      t("fig.pct", { v: v.pct(s.delivery) })
                    )}
                  </td>
                )}
                {c.includes("sector") && (
                  <td>{s.sector || <span className="k-note">{t("v3.noSector")}</span>}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One open group on a long page: a heading, one plain sentence, then its content. It rises in as it scrolls into view. */
export function Group({
  id,
  title,
  sub,
  children,
  aside,
}: {
  id: string;
  title: string;
  sub?: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section className="k-group" id={`g-${id}`} aria-labelledby={`g-${id}-h`}>
      <header className="k-group-h">
        <div>
          <h2 id={`g-${id}-h`}>{title}</h2>
          {sub ? <p>{sub}</p> : null}
        </div>
        {aside}
      </header>
      {children}
    </section>
  );
}

/** A sticky row of jump links for a long page. The link of the group in view is marked. */
export function GroupNav({
  items,
  label,
}: {
  items: { id: string; label: string }[];
  label: string;
}) {
  const [on, setOn] = useState(items[0]?.id ?? "");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting) setOn(e.target.id.replace(/^g-/, ""));
      },
      { rootMargin: "-20% 0px -70% 0px" },
    );
    for (const i of items) {
      const el = document.getElementById(`g-${i.id}`);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [items]);
  return (
    <nav className="k-gnav" aria-label={label}>
      {items.map((i) => (
        <a
          key={i.id}
          href={`#g-${i.id}`}
          aria-current={on === i.id ? "true" : undefined}
          onClick={(e) => {
            e.preventDefault();
            setOn(i.id);
            document.getElementById(`g-${i.id}`)?.scrollIntoView({
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "auto"
                : "smooth",
              block: "start",
            });
          }}
        >
          {i.label}
        </a>
      ))}
    </nav>
  );
}
