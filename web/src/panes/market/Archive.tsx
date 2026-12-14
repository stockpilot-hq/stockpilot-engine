// The Archive's data: stories older than 2 trading days before the newest day, by dated day (newest first), narrowed by the search. The day
// list and each day's stories are overlays (a finished day never changes, so each is read once and kept). A day with no match for the
// search is left out; the list draws them as groups of the list-and-pane frame.
import {
  NEWS_DAYS_OVERLAY,
  NewsDay,
  NewsDays,
  type NewsStory,
  newsDayOverlayName,
} from "@stockpilot/contract";
import { useQueries, useQuery } from "@tanstack/react-query";
import { overlayKey } from "../../panekit/keys";
import { readOverlay } from "../../panekit/overlay";
import { archiveCutoff, searchStories } from "./newsview";

/** A finished day never changes; the day list changes once a day at most. */
const KEEP_MS = 15 * 60_000;
/** The newest archived days that are read; the search covers these. */
const MAX_DAYS = 30;

export type ArchiveDay = { day: string; stories: NewsStory[] };

export function useArchive(
  asOf: string | null,
  query: string,
): { pending: boolean; days: ArchiveDay[] } {
  const daysQ = useQuery({
    queryKey: overlayKey(NEWS_DAYS_OVERLAY),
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
      queryKey: overlayKey(newsDayOverlayName(d.day)),
      queryFn: () => readOverlay(newsDayOverlayName(d.day), NewsDay),
      staleTime: KEEP_MS,
      retry: false,
    })),
  });
  if (daysQ.isPending || reads.some((r) => r.isPending)) return { pending: true, days: [] };
  return {
    pending: false,
    days: days
      .map((d, i) => ({
        day: d.day,
        stories: searchStories(reads[i]?.data?.stories ?? [], query).sort(
          (a, b) => b.weight - a.weight || b.published_at.localeCompare(a.published_at),
        ),
      }))
      .filter((d) => d.stories.length > 0),
  };
}
