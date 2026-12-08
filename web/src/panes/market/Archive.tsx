// The Archive: stories older than 2 trading days before the newest day, grouped by dated day (newest first), with search. The day
// list and each day's stories are overlays (a finished day never changes, so each is read once and kept). A day with no match for
// the search is left out; with none at all, one short line says so.
import { NEWS_DAYS_OVERLAY, NewsDay, NewsDays, newsDayOverlayName } from "@stockpilot/contract";
import { useQueries, useQuery } from "@tanstack/react-query";
import { shortDay } from "../../format";
import { readOverlay } from "../../panekit/overlay";
import { useWords } from "../../words";
import { archiveCutoff, searchStories } from "./newsview";
import { FeedStoryRow } from "./Story";

/** A finished day never changes; the day list changes once a day at most. */
const KEEP_MS = 15 * 60_000;
/** The newest archived days that are read; the search covers these. */
const MAX_DAYS = 30;

export function ArchiveList({ asOf, query }: { asOf: string | null; query: string }) {
  const t = useWords();
  const daysQ = useQuery({
    queryKey: ["overlay", NEWS_DAYS_OVERLAY],
    queryFn: () => readOverlay(NEWS_DAYS_OVERLAY, NewsDays),
    staleTime: KEEP_MS,
    retry: false,
  });
  const cutoff = asOf ? archiveCutoff(asOf) : null;
  const days = (daysQ.data?.days ?? [])
    .filter((d) => cutoff === null || d.day < cutoff)
    .slice(0, MAX_DAYS);
  const reads = useQueries({
    queries: days.map((d) => ({
      queryKey: ["overlay", newsDayOverlayName(d.day)],
      queryFn: () => readOverlay(newsDayOverlayName(d.day), NewsDay),
      staleTime: KEEP_MS,
      retry: false,
    })),
  });
  if (daysQ.isPending || reads.some((r) => r.isPending))
    return (
      <p className="pane-state loading" data-testid="archive-loading">
        {t("panes.loading")}
      </p>
    );
  const shown = days
    .map((d, i) => ({
      day: d.day,
      stories: searchStories(reads[i]?.data?.stories ?? [], query).sort(
        (a, b) => b.weight - a.weight || b.published_at.localeCompare(a.published_at),
      ),
    }))
    .filter((d) => d.stories.length > 0);
  if (!shown.length)
    return (
      <p className="mk-none" data-testid="archive-empty">
        {t(query.trim() ? "mk.news.archive.noMatch" : "mk.news.archive.none")}
      </p>
    );
  const count = (n: number) =>
    t(n === 1 ? "mk.news.archive.one" : "mk.news.archive.many").replace("{n}", String(n));
  return (
    <>
      {shown.map((d) => (
        <section key={d.day} className="mk-archday">
          <h3 data-testid="archive-day">
            {`${shortDay(d.day)} ${d.day.slice(0, 4)}`}{" "}
            <span className="k-note">{count(d.stories.length)}</span>
          </h3>
          <ul className="mk-stories">
            {d.stories.map((s) => (
              <FeedStoryRow
                key={s.id}
                s={s}
                region={t(s.region === "world" ? "mk.news.world" : "mk.news.india")}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
