import type { SyncStatus } from "@stockpilot/contract";
import { useQuery } from "@tanstack/react-query";
import { stamp } from "../../format";
import { syncKey } from "../../panekit/keys";

export const syncQuery = {
  queryKey: syncKey,
  queryFn: async (): Promise<SyncStatus> => {
    const res = await fetch("/api/sync");
    if (!res.ok) throw new Error(`GET /api/sync failed: ${res.status}`);
    return (await res.json()) as SyncStatus;
  },
};

/** "28 Nov, 9:15 am" from an IST time text; the owners read IST, so no zone maths. */
export const shortTime = (ist: string | null | undefined): string | undefined =>
  stamp(ist) || undefined;

/** The shell's "Kite synced at" time, or undefined before the first Sync. */
export function useSyncedAt(): string | undefined {
  const q = useQuery({ ...syncQuery, staleTime: 60_000 });
  return shortTime(q.data?.synced_at);
}

/** The top bar's Sync button shows when the Worker says one is due (`sync_dot`), and on any day before the first Sync. */
export function useSyncNeeded(): boolean {
  const q = useQuery({ ...syncQuery, staleTime: 60_000 });
  return q.data?.sync_dot === true || q.data?.synced_at === null;
}
