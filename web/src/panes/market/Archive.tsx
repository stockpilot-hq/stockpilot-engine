// Past news: every day that holds news, newest first. Picking a day reads that day's overlay (`news.<day>`) and draws it in the same
// three sections as the latest news (your stocks, Indian market, world), ranked the same way. Both reads are overlays, not the market
// screen: a finished day never changes, so it is read once and kept. Absent while no day is kept.
import {
  type MarketNews,
  NEWS_DAYS_OVERLAY,
  NewsDay,
  NewsDays,
  newsDayOverlayName,
  newsSections,
  type StockListRow,
} from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { shortDay } from "../../format";
import { readOverlay } from "../../panekit/overlay";
import { useWords } from "../../words";
import { OwnerGate } from "../_kit/OwnerGate";
import { PARTS, Part } from "./News";

/** The newest days drawn as buttons; every other day is in the list beside them. */
const BUTTON_DAYS = 14;
/** The days list changes once a day at most; a day already kept never changes. */
const KEEP_MS = 15 * 60_000;
const NO_STOCKS: StockListRow[] = [];

function Day({ day }: { day: string }) {
  const t = useWords();
  const q = useQuery({
    queryKey: ["overlay", newsDayOverlayName(day)],
    queryFn: () => readOverlay(newsDayOverlayName(day), NewsDay),
    staleTime: KEEP_MS,
    retry: false,
  });
  if (q.isPending)
    return (
      <p className="pane-state loading" data-testid="archive-loading">
        {t("panes.loading")}
      </p>
    );
  if (q.isError || !q.data?.stories.length)
    return (
      <p className="k-note" data-testid="archive-empty">
        {t("mk.news.archive.empty")}
      </p>
    );
  const news: MarketNews = q.data;
  return (
    <OwnerGate list={NO_STOCKS}>
      {(owner) => {
        const parts = newsSections(news, owner);
        return PARTS.map((id) => <Part key={id} id={id} stories={parts[id]} />);
      }}
    </OwnerGate>
  );
}

export function ArchiveSection() {
  const t = useWords();
  const [picked, setPicked] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["overlay", NEWS_DAYS_OVERLAY],
    queryFn: () => readOverlay(NEWS_DAYS_OVERLAY, NewsDays),
    staleTime: KEEP_MS,
    retry: false,
  });
  const days = q.data?.days ?? [];
  if (q.isPending)
    return (
      <p className="pane-state loading" data-testid="archive-loading">
        {t("panes.loading")}
      </p>
    );
  if (!days.length) return null;
  const count = (n: number) =>
    t(n === 1 ? "mk.news.archive.one" : "mk.news.archive.many").replace("{n}", String(n));
  const older = days.slice(BUTTON_DAYS);
  return (
    <section className="card mk-archive" data-testid="news-archive">
      <h2>{t("mk.news.archive.title")}</h2>
      <p className="k-note">{t("mk.news.archive.sub")}</p>
      <div className="mk-days">
        {days.slice(0, BUTTON_DAYS).map((d) => (
          <button
            key={d.day}
            type="button"
            className={`mk-day${picked === d.day ? " on" : ""}`}
            aria-pressed={picked === d.day}
            data-testid="archive-day"
            onClick={() => setPicked(d.day)}
          >
            <b>{shortDay(d.day)}</b>
            <span className="k-note">{count(d.count)}</span>
          </button>
        ))}
        {older.length ? (
          <select
            className="mk-daypick"
            data-testid="archive-pick"
            aria-label={t("mk.news.archive.pick")}
            value={older.some((d) => d.day === picked) ? (picked ?? "") : ""}
            onChange={(e) => setPicked(e.target.value || null)}
          >
            <option value="">{t("mk.news.archive.pick")}</option>
            {older.map((d) => (
              <option key={d.day} value={d.day}>
                {`${shortDay(d.day)} ${d.day.slice(0, 4)} · ${count(d.count)}`}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {picked ? <Day key={picked} day={picked} /> : null}
    </section>
  );
}
