// Market & news: the indices, then news cards by time with the stocks each story touches (/api/news).
// Sector mood, big-fund money and exposure per holding sit behind their own banners (`banner.market.<section>`)
// and say so plainly until their data lands. News is ordered by time; ranking by impact comes with the model.
import {
  type NewsCard,
  type NewsResponse,
  type StockInfoResponse,
  screenRoutes,
  type TodayResponse,
} from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Pane as PaneDef } from "../../areas";
import { dayMove, pct, plainText, stamp } from "../../format";
import { Bannered, IndicesStrip, Pane } from "../../panekit";
import { useWords } from "../../words";
import { Spark, VChip } from "../_kit/ui";
import { callOf } from "../portfolio/Holdings";
import "./market.css";

const IST_MS = 5.5 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** A time as IST text parts, or null when it cannot be read. */
export function istParts(t: string): { day: string; hour: string; stamp: string } | null {
  const ms = Date.parse(t);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms + IST_MS);
  const day = d.toISOString().slice(0, 10);
  const hh = pad(d.getUTCHours());
  const mm = pad(d.getUTCMinutes());
  return { day, hour: `${hh}:00`, stamp: `${day}T${hh}:${mm}:00+05:30` };
}

/** Newest first; a card whose time cannot be read goes last, never dropped. */
export function byTime(items: NewsCard[]): NewsCard[] {
  const at = (c: NewsCard) => {
    const ms = Date.parse(c.published_at);
    return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
  };
  return [...items].sort((a, b) => at(b) - at(a) || a.id.localeCompare(b.id));
}

const KIND: Record<number, string> = { 3: "filing", 2: "wire", 1: "blog" };

/** What each stock a story touches looks like: name, call chip (when we have a call), small chart, today's move. */
type Look = { name: string | null; spark: number[]; day: number | null; chip: string | null };
function useLooks(symbols: string[]): Map<string, Look> {
  const key = [...new Set(symbols)].sort().join(",");
  const info = useQuery({
    queryKey: ["market", "info", key],
    queryFn: async () => {
      const r = await fetch(`/api/stocks/info?symbols=${encodeURIComponent(key)}`);
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as StockInfoResponse;
    },
    enabled: key !== "",
    retry: false,
  });
  const today = useQuery({
    queryKey: ["holdings", "today"],
    queryFn: async () => {
      const r = await fetch("/api/today");
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as TodayResponse;
    },
    retry: false,
  });
  const out = new Map<string, Look>();
  for (const x of info.data?.stocks ?? [])
    out.set(x.symbol, {
      name: x.name,
      spark: x.spark,
      day: dayMove(x.price, x.prev_close),
      chip: callOf(today.data, x.symbol)?.chip ?? null,
    });
  return out;
}

function Tile({ i, look }: { i: NewsCard["impacts"][number]; look: Look | undefined }) {
  const t = useWords();
  const dir = i.direction;
  return (
    <div className="mk-tile" data-testid="news-tile">
      <div className="mk-tt">
        <b>{look?.name ?? i.symbol}</b>
        {look?.chip ? <VChip v={look.chip} /> : null}
      </div>
      {look && look.spark.length > 1 ? <Spark closes={look.spark} /> : null}
      <div className="mk-tb">
        {i.sector_only || dir === null ? (
          <span className="k-pill">{t("v3.sectorNews")}</span>
        ) : (
          <span className={dir === "good" ? "up" : dir === "bad" ? "dn" : ""}>
            {dir === "good"
              ? `▲ ${t("v3.helps")}`
              : dir === "bad"
                ? `▼ ${t("v3.hurts")}`
                : `◆ ${t("stock.d.mixed")}`}
          </span>
        )}
        {!look ? null : look.day == null ? (
          <span className="k-note">{t("v3.noDay")}</span>
        ) : (
          <span className={`num ${look.day >= 0 ? "up" : "dn"}`}>{pct(look.day)}</span>
        )}
        {i.sector_only ? null : <span className="k-note">{DOTS[i.size]}</span>}
      </div>
    </div>
  );
}
const DOTS = { small: "●", medium: "●●", large: "●●●" } as const;

/** "42 min ago", "2h ago", else "27 Nov, 9:30 am". */
function ago(at: string, t: (k: string) => string, now = Date.now()): string {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return "";
  const mins = Math.max(0, Math.round((now - ms) / 60000));
  if (mins < 60) return t("mk.agoMin").replace("{n}", String(Math.max(1, mins)));
  if (mins < 24 * 60) return t("mk.agoH").replace("{n}", String(Math.floor(mins / 60)));
  return stamp(istParts(at)?.stamp);
}

function Card({ c, looks }: { c: NewsCard; looks: Map<string, Look> }) {
  const t = useWords();
  const bn = t("mk.lang") === "bn";
  const why = c.impacts
    .filter((i) => !i.sector_only)
    .map((i) => (bn ? i.why_bn || i.why_en : i.why_en || i.why_bn))
    .find(Boolean);
  return (
    <article className="mk-top card" data-testid="news-card">
      <div className="mk-meta">
        <span className={`mk-kind kind-${KIND[c.weight]}`}>{t(`v3.kind.${KIND[c.weight]}`)}</span>
        <span className="k-note">
          {c.source} · {ago(c.published_at, t)}
          {c.source_count > 1 ? ` · ${t("mk.sources").replace("{n}", String(c.source_count))}` : ""}
        </span>
      </div>
      <h3>
        <a href={c.link} target="_blank" rel="noopener noreferrer">
          {plainText(c.title)}
        </a>
      </h3>
      {why ? <p className="k-note">{why}</p> : null}
      {c.impacts.length ? (
        <div className="mk-tiles">
          {c.impacts.map((i) => (
            <Tile key={i.id} i={i} look={looks.get(i.symbol)} />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function Latest({ items }: { items: NewsCard[] }) {
  const t = useWords();
  // Stories that arrive while the page is open wait behind an "N new" pill, so the list never jumps under the reader.
  const [known, setKnown] = useState(() => new Set(items.map((c) => c.id)));
  const waiting = items.filter((c) => !known.has(c.id)).length;
  const rows = byTime(items.filter((c) => known.has(c.id)));
  const looks = useLooks(rows.flatMap((c) => c.impacts.map((i) => i.symbol)));
  return (
    <section className="mk-latest mk-stories">
      {waiting > 0 ? (
        <button
          type="button"
          className="k-chipbtn mk-newpill"
          data-testid="news-new"
          onClick={() => setKnown(new Set(items.map((c) => c.id)))}
        >
          {t("mk.newN").replace("{n}", String(waiting))}
        </button>
      ) : null}
      {rows.map((c) => (
        <Card key={c.id} c={c} looks={looks} />
      ))}
    </section>
  );
}

function News() {
  const t = useWords();
  return (
    <Pane<NewsResponse>
      bare
      id="news"
      title={t("mk.latest")}
      route={screenRoutes.news}
      updatedAt={(d) => {
        const ms = Math.max(...d.items.map((c) => Date.parse(c.published_at)));
        return Number.isFinite(ms) ? istParts(new Date(ms).toISOString())?.stamp : null;
      }}
      windowHours={72}
      refetchMs={5 * 60_000}
      isEmpty={(d) => d.items.length === 0}
    >
      {(d) => <Latest items={d.items} />}
    </Pane>
  );
}

/** A section that has no data source yet: behind its own banner flag, and honest when it is on. */
function Later({ section, title, body }: { section: string; title: string; body: string }) {
  return (
    <Bannered screen="market" section={section}>
      <section className="pane" data-pane={`market-${section}`}>
        <h2>{title}</h2>
        <p className="pane-state empty" data-testid={`market-${section}-empty`}>
          {body}
        </p>
      </section>
    </Bannered>
  );
}

function MarketScreen() {
  const t = useWords();
  return (
    <section className="mk">
      <header className="k-head">
        <p className="k-eyebrow">{t("v2.market")}</p>
        <h1>{t("mk.title")}</h1>
        <p>{t("v3.every15")}</p>
      </header>
      <div className="mk-grid">
        <div className="mk-main">
          <News />
        </div>
        <aside className="mk-side">
          <IndicesStrip />
          <Later section="sector" title={t("v3.sectorMood")} body={t("mk.sectorLater")} />
          <Later section="funds" title={t("v2.mFlows")} body={t("mk.fundsLater")} />
          <Later section="exposure" title={t("v3.exposure")} body={t("mk.exposureLater")} />
        </aside>
      </div>
    </section>
  );
}

const pane: PaneDef = {
  id: "market",
  path: "/market",
  titleKey: "shell.nav.market",
  Component: MarketScreen,
};
export default pane;
