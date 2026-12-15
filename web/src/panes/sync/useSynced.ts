import type { SyncStatus } from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { syncKey } from "../../panekit";
import { type T, useT, v } from "../../words";

export const syncQuery = {
  queryKey: syncKey,
  queryFn: async (): Promise<SyncStatus> => {
    const res = await fetch("/api/sync");
    if (!res.ok) throw new Error(`GET /api/sync failed: ${res.status}`);
    return (await res.json()) as SyncStatus;
  },
};

/** "28 Nov, 9:15 am" from an IST time text; undefined when there is none. */
export const shortTime = (t: T, ist: string | null | undefined): string | undefined =>
  ist ? t("fig.dayTime", { v: v.dayTime(ist) }) || undefined : undefined;

/** The shell's "Kite synced at" time, or undefined before the first Sync. */
export function useSyncedAt(): string | undefined {
  const t = useT();
  const q = useQuery({ ...syncQuery, staleTime: 60_000 });
  return shortTime(t, q.data?.synced_at);
}

/** The top bar's Sync button shows when the Worker says one is due (`sync_dot`), and on any day before the first Sync. */
export function useSyncNeeded(): boolean {
  const q = useQuery({ ...syncQuery, staleTime: 60_000 });
  return q.data?.sync_dot === true || q.data?.synced_at === null;
}
