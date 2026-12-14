// Screen reading: the one way the web reads a stored screen or a route. A hook reads by name (or route), a second refreshes either, and
// each read gives the data with its state. Every reader of one screen shares one request, one refresh updates all of them, and a
// failed refresh keeps the last answer and says stale.
import {
  type AnyScreenName,
  routePath,
  type ScreenOf,
  type ScreenRoute,
} from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type { z } from "zod";
import { fetchPane, type Held, type PaneFetcher, PaneUpdating } from "./fetchPane";
import { routeKey, screenKey } from "./keys";
import { readScreenFor } from "./readScreen";

/** loading: nothing yet. ready: an answer. updating: the server is changing version, so draw the calm note. stale: a refresh failed and
 *  the last answer stands. failed: nothing to show. */
export type ReadingState = "loading" | "ready" | "updating" | "stale" | "failed";

export type Reading<T> = { data: T | undefined; state: ReadingState };

export type ReadOptions = {
  fetcher?: PaneFetcher;
  /** Ask again this often (ms) while the page is open; an unchanged answer costs one 304. */
  refetchMs?: number;
  /** False reads nothing yet (e.g. until the owner is known). */
  enabled?: boolean;
};

/** Read only a part of the answer: the request and the cache are the whole one's. */
export type ReadSelect<T, U> = ReadOptions & { select?: (data: T) => U };

/** What a refresh names: a screen, or a route (with the params that fill its path). */
export type ReadTarget =
  | { screen: AnyScreenName }
  | { route: ScreenRoute | string; params?: Record<string, string> };

const pathOf = (route: ScreenRoute | string, params?: Record<string, string>) =>
  typeof route === "string" ? route : routePath(route, params);

const keyOf = (target: ReadTarget) =>
  "screen" in target ? screenKey(target.screen) : routeKey(pathOf(target.route, target.params));

function stateOf(q: { data: unknown; error: unknown; isError: boolean }): ReadingState {
  if (q.error instanceof PaneUpdating) return "updating";
  if (q.data === undefined) return q.isError ? "failed" : "loading";
  return q.isError ? "stale" : "ready";
}

const retryOnce = (n: number, err: unknown) => !(err instanceof PaneUpdating) && n < 1;

/** Read a screen or a route by its target: the one reader `useScreen`, `useRoute` and `Pane` all draw from. */
export function useReading<T, U = T>(target: ReadTarget, opts: ReadSelect<T, U> = {}): Reading<U> {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: keyOf(target),
    // The cache keeps the ETag next to the body, so a persisted answer can be revalidated too.
    queryFn: async (): Promise<Held<T>> => {
      if ("screen" in target)
        return { etag: null, data: (await readScreenFor(qc, target.screen, opts.fetcher)) as T };
      const { route, params } = target;
      const path = pathOf(route, params);
      const got = await fetchPane<T>(path, qc.getQueryData<Held<T>>(routeKey(path)), opts.fetcher);
      return typeof route === "string"
        ? got
        : { ...got, data: (route.response as z.ZodType).parse(got.data) as T };
    },
    select: (held) => (opts.select ? opts.select(held.data) : (held.data as unknown as U)),
    retry: retryOnce,
    retryDelay: 300,
    refetchInterval: opts.refetchMs,
    enabled: opts.enabled,
  });
  return { data: q.data, state: stateOf(q) };
}

/** The screen `name` as this owner draws it, with its state. */
export const useScreen = <N extends AnyScreenName, U = ScreenOf<N>>(
  name: N,
  opts?: ReadSelect<ScreenOf<N>, U>,
) => useReading<ScreenOf<N>, U>({ screen: name }, opts);

/** A route's answer, with its state. Given a contract route the answer is checked against it; a bare path is taken as it comes. */
export const useRoute = <T>(
  route: ScreenRoute | string,
  params?: Record<string, string>,
  opts?: ReadOptions,
) => useReading<T>({ route, params }, opts);

/** Refresh a screen or a route: one read, and every reader of it updates. A failed refresh does not throw; its readers show stale. */
export function useRefresh(): (target: ReadTarget) => Promise<void> {
  const qc = useQueryClient();
  return useCallback((target) => qc.refetchQueries({ queryKey: keyOf(target) }), [qc]);
}
