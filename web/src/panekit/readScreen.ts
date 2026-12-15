// The one typed read of a stored screen (ADR 0020). A screen never changes at its run address, so the client keeps it for
// good, keyed by its run; only the run pointer is looked at again (an ETag revalidation: a 304 when nothing is new). A
// second open of a tab therefore makes no screen request.
import {
  type AnyScreenName,
  isOwnerScreen,
  type OwnerScreenName,
  ownerScreenPath,
  RUN_POINTER_PATH,
  RunPointer,
  type ScreenOf,
  screenPath,
  screenRun,
  screenShape,
} from "@stockpilot/contract";
import type { QueryClient } from "@tanstack/react-query";
import { fetchPane, type PaneFetcher } from "./fetchPane";
import { runKey } from "./keys";

const readPointer = async (fetcher?: PaneFetcher) =>
  RunPointer.parse((await fetchPane<unknown>(RUN_POINTER_PATH, undefined, fetcher)).data);

/** The screen `name` of run `run`, or of the run the pointer lists for it now when no run is given (a publish writes only the screens that changed). Throws `PaneHttpError` when
 *  nothing is stored and a parse error when the screen breaks its contract shape. */
export async function readScreen<N extends AnyScreenName>(
  name: N,
  run?: string,
  fetcher?: PaneFetcher,
): Promise<ScreenOf<N>> {
  const at = run ?? screenRun(await readPointer(fetcher), name);
  const got = await fetchPane<unknown>(screenPath(at, name), undefined, fetcher);
  return screenShape(name).parse(got.data) as ScreenOf<N>;
}

/** A screen narrowed to this owner (Today, Watchlist, marks): the stocks they hold, watch or hid, not every stock of the day. It depends on
 *  the owner's stars, so it is asked for each time rather than kept for its run. */
export async function readOwnerScreen<N extends OwnerScreenName>(
  name: N,
  fetcher?: PaneFetcher,
): Promise<ScreenOf<N>> {
  const got = await fetchPane<unknown>(ownerScreenPath(name), undefined, fetcher);
  return screenShape(name).parse(got.data) as ScreenOf<N>;
}

/** The screen a pane draws for this owner: the narrowed read where the screen has one, else `readScreenKept`. */
export async function readScreenFor<N extends AnyScreenName>(
  client: QueryClient,
  name: N,
  fetcher?: PaneFetcher,
): Promise<ScreenOf<N>> {
  return isOwnerScreen(name)
    ? ((await readOwnerScreen(name, fetcher)) as ScreenOf<N>)
    : readScreenKept(client, name, fetcher);
}

/** `readScreen` through the client's cache: the pointer is asked every time, the screen only when this run's copy is not held. */
export async function readScreenKept<N extends AnyScreenName>(
  client: QueryClient,
  name: N,
  fetcher?: PaneFetcher,
): Promise<ScreenOf<N>> {
  const run = screenRun(await readPointer(fetcher), name);
  return client.fetchQuery({
    queryKey: runKey(name, run),
    queryFn: () => readScreen(name, run, fetcher),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
