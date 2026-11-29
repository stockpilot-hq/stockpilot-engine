// The stock list the search box searches: one published file, loaded once a day, searched in the browser.
// Reads the pointer (`/api/data/stocklist`, one small answer) at most once a day; the file itself is named by its
// content hash and cached for a year, so a repeat visit costs no request that reaches the database.
import { StockListFile, type StockListRow } from "@stockpilot/contract";

export const POINTER_URL = "/api/data/stocklist";
const KEY = "sp.stocklist";

type Kept = { day: string; file: string };
type Store = Pick<Storage, "getItem" | "setItem">;

const today = (now: Date) => now.toISOString().slice(0, 10);

function keep(store: Store | undefined, v: Kept) {
  try {
    store?.setItem(KEY, JSON.stringify(v));
  } catch {
    // storage blocked or full: the next visit asks again
  }
}
function kept(store: Store | undefined): Kept | null {
  try {
    const v = JSON.parse(store?.getItem(KEY) ?? "null") as Kept | null;
    return v && typeof v.day === "string" && typeof v.file === "string" ? v : null;
  } catch {
    return null;
  }
}

/** The published stock list, or null when none is published yet (or it cannot be read). */
export async function loadStockList(
  fetcher: typeof fetch = (u, i) => fetch(u, i),
  store: Store | undefined = safeStorage(),
  now: Date = new Date(),
): Promise<StockListRow[] | null> {
  try {
    let at = kept(store);
    if (at?.day !== today(now)) {
      const res = await fetcher(POINTER_URL);
      if (!res.ok) return null;
      const j = (await res.json()) as { file?: string | null };
      if (!j.file) return null;
      at = { day: today(now), file: j.file };
      keep(store, at);
    }
    const res = await fetcher(at.file);
    if (!res.ok) return null;
    const file = StockListFile.safeParse(await res.json());
    return file.success ? file.data.rows : null;
  } catch {
    return null;
  }
}

function safeStorage(): Store | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
