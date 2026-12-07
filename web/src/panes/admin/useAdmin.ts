// Admin's data: one hook for every read and the one write helper the cards share.
import {
  AdminLimits,
  type AdminOverview,
  type AdminState,
  AdminTickets,
  FeedbackList,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export type Monitor = Record<string, number | string>;

export async function call<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? `HTTP ${r.status}`);
  }
  return (await r.json()) as T;
}

export function useAdmin() {
  const qc = useQueryClient();
  const again = () => {
    qc.invalidateQueries({ queryKey: ["admin"] });
    qc.invalidateQueries({ queryKey: ["admin-state"] });
    qc.invalidateQueries({ queryKey: ["feedback"] });
  };
  return {
    overview: useQuery({
      queryKey: ["admin"],
      queryFn: () => call<AdminOverview>("/api/admin"),
      refetchInterval: 15_000,
    }),
    state: useQuery({
      queryKey: ["admin-state"],
      queryFn: () => call<AdminState>("/api/admin/state"),
      retry: false,
    }),
    asks: useQuery({
      queryKey: ["feedback"],
      queryFn: async () => FeedbackList.parse(await call("/api/feedback")),
      refetchInterval: 30_000,
      retry: false,
    }),
    tickets: useQuery({
      queryKey: ["admin-tickets"],
      queryFn: async () => AdminTickets.parse(await call("/api/admin/tickets")),
      refetchInterval: 60_000,
      retry: false,
    }),
    // The Worker caches the analytics read for 10 minutes; opening Admin asks once and the card does not poll.
    limits: useQuery({
      queryKey: ["admin-limits"],
      queryFn: async () => AdminLimits.parse(await call("/api/admin/limits")),
      retry: false,
    }),
    monitor: useQuery({
      queryKey: ["monitor"],
      queryFn: () => call<Monitor>("/api/monitor"),
      retry: false,
    }),
    again,
  };
}
