// ETag-aware pane fetch. A 304 gives back the answer the browser already holds; a contract version
// that differs from this bundle's, or the server's own "updating" answer, raises PaneUpdating so
// the page shows the calm updating state instead of a broken pane.
import { CONTRACT_HEADER, CONTRACT_VERSION } from "@stockpilot/contract";

export class PaneUpdating extends Error {
  constructor() {
    super("updating");
  }
}
/** The database is at its daily limit and this read needs it: the pane says "Some data is paused until 5:30 am". */
export class PanePaused extends Error {
  constructor() {
    super("paused");
  }
}
export class PaneHttpError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`GET ${path} failed: ${status}`);
  }
}

/** `asOf` is the route's `x-data-as-of` time: set only when the answer was kept from earlier (the database refused). */
export type Held<T> = {
  etag: string | null;
  data: T;
  asOf?: string | null;
  /** The route answered with only what survives a refusing database: some of this screen is paused. */
  paused?: boolean;
  /** `data` is the last good answer this browser held, kept while the route's own answer is thin. */
  kept?: boolean;
};
export type PaneFetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** `held` is what the cache has now for this path (its ETag and body), or undefined. */
export async function fetchPane<T>(
  path: string,
  held?: Held<T>,
  fetcher: PaneFetcher = (u, i) => fetch(u, i),
  version: string = CONTRACT_VERSION,
): Promise<Held<T>> {
  const headers: Record<string, string> = {};
  if (held?.etag) headers["if-none-match"] = held.etag;
  const res = await fetcher(path, { headers });
  const theirs = res.headers.get(CONTRACT_HEADER);
  if (theirs && theirs !== version) throw new PaneUpdating();
  if (res.status === 304 && held) return held;
  if (res.status === 503) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (body.error === "updating") throw new PaneUpdating();
    if (body.error === "db_limit") throw new PanePaused();
  }
  if (!res.ok) throw new PaneHttpError(res.status, path);
  const asOf = res.headers.get("x-data-as-of");
  const paused = res.headers.get("x-sp-paused") === "1";
  // A paused answer is thin (what needs the database is missing): the last good answer this browser holds is shown instead.
  if (paused && held) return { ...held, paused: true, kept: true };
  return {
    etag: res.headers.get("etag"),
    data: (await res.json()) as T,
    ...(asOf ? { asOf } : {}),
    ...(paused ? { paused: true } : {}),
  };
}
