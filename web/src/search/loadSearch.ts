// The `search` screen: every instrument on the master list as [isin, symbol, name, kind, board], read once per run (the client keeps
// a screen for good, keyed by its run) and searched in the browser with `findInSearch`.
import type { SearchRow } from "@stockpilot/contract";
import type { QueryClient } from "@tanstack/react-query";
import { type PaneFetcher, readScreenKept } from "../panekit";

/** Every master row, or null when the screen is not published yet or cannot be read. */
export async function loadSearch(
  client: QueryClient,
  fetcher?: PaneFetcher,
): Promise<SearchRow[] | null> {
  try {
    const screen = await readScreenKept(client, "search", fetcher);
    return screen.body.sections.rows?.rows ?? null;
  } catch {
    return null;
  }
}
