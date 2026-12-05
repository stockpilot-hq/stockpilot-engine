// The `search` payload: Parts of master rows [isin, symbol, name, kind, exchange], read once per visit (the browser's
// HTTP cache and the payload's ETag keep a repeat visit cheap) and searched in the browser with `findInSearch`.
import { SearchPart, type SearchRow } from "@stockpilot/contract";

export const SEARCH_URL = "/api/payload/search";

async function part(fetcher: typeof fetch, n: number): Promise<SearchPart | null> {
  const res = await fetcher(n === 0 ? SEARCH_URL : `${SEARCH_URL}?part=${n}`);
  if (!res.ok) return null;
  const got = SearchPart.safeParse(((await res.json()) as { body?: unknown }).body);
  return got.success ? got.data : null;
}

/** Every master row, or null when the payload is not published yet or cannot be read. */
export async function loadSearch(
  fetcher: typeof fetch = (u, i) => fetch(u, i),
): Promise<SearchRow[] | null> {
  try {
    const first = await part(fetcher, 0);
    if (!first) return null;
    const rest = await Promise.all(
      Array.from({ length: first.parts - 1 }, (_, i) => part(fetcher, i + 1)),
    );
    if (rest.some((p) => !p)) return null;
    return [first, ...(rest as SearchPart[])].flatMap((p) => p.rows);
  } catch {
    return null;
  }
}
