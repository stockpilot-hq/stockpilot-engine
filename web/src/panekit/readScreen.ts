// The one typed read of a stored screen (ADR 0020). A screen never changes at its run address, so the client keeps it for
// good, keyed by its run; only the run pointer is looked at again (an ETag revalidation: a 304 when nothing is new). A
// second open of a tab therefore makes no screen request.
import {
  type AnyScreenName,
  RUN_POINTER_PATH,
  RunPointer,
  type ScreenOf,
  screenPath,
  screenShape,
} from "@stockpilot/contract";
import type { QueryClient } from "@tanstack/react-query";
import { fetchPane, type PaneFetcher } from "./fetchPane";

/** The screen `name` of run `run`, or of the run the pointer names now when no run is given. Throws `PaneHttpError` when
 *  nothing is stored and a parse error when the screen breaks its contract shape. */
export async function readScreen<N extends AnyScreenName>(
  name: N,
  run?: string,
  fetcher?: PaneFetcher,
): Promise<ScreenOf<N>> {
  const at =
    run ??
    RunPointer.parse((await fetchPane<unknown>(RUN_POINTER_PATH, undefined, fetcher)).data).run;
  const got = await fetchPane<unknown>(screenPath(at, name), undefined, fetcher);
  return screenShape(name).parse(got.data) as ScreenOf<N>;
}

/** `readScreen` through the client's cache: the pointer is asked every time, the screen only when this run's copy is not held. */
export async function readScreenKept<N extends AnyScreenName>(
  client: QueryClient,
  name: N,
  fetcher?: PaneFetcher,
): Promise<ScreenOf<N>> {
  const { run } = RunPointer.parse(
    (await fetchPane<unknown>(RUN_POINTER_PATH, undefined, fetcher)).data,
  );
  return client.fetchQuery({
    queryKey: ["screen", name, run],
    queryFn: () => readScreen(name, run, fetcher),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
