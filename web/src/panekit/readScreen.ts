// The one typed read of a stored screen (ADR 0020). A screen never changes at its run address, so the browser keeps it for
// good; the run pointer is revalidated by ETag, so a warm open is one 304 and no screen request at all.
import {
  type AnyScreenName,
  RUN_POINTER_PATH,
  RunPointer,
  type ScreenOf,
  screenPath,
  screenShape,
} from "@stockpilot/contract";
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
