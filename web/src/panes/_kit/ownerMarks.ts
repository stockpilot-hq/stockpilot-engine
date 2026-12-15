// Owner marks: the owner's star, snooze ("Hide for 30 days"), hold and "Never show", for every list and the stock head. The one source
// is the owner-data query; this module reads its marks from it and writes them to it first (optimistic), then to the API. A write that
// fails is taken back out of the same cache and a notice says so. Nothing else keeps a mark.
import { type OwnerData, ownerLens, type StockRef, stockIndex } from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { ownerDataKey } from "../../panekit";
import { useWords } from "../../words";
import { notice } from "./notice";
import { useOwnerData } from "./ownerData";

/** What an edit of the cached owner data does, and what takes it back. */
type Edit = { apply: (o: OwnerData) => OwnerData; revert: (o: OwnerData) => OwnerData };
const istNow = () => {
  const d = new Date(Date.now() + 330 * 60_000);
  return `${d.toISOString().slice(0, 19)}+05:30`;
};
const hit = (row: StockRef, ref: StockRef) => stockIndex([row]).find(ref) !== undefined;

/** Put `add` into the rows `key` of the owner data after dropping the rows that match; the revert drops the same rows and restores what was dropped. */
function swap<K extends "watch" | "not_now" | "never_show">(
  owner: OwnerData | undefined,
  key: K,
  matches: (row: OwnerData[K][number]) => boolean,
  add: OwnerData[K][number][],
): Edit {
  type R = OwnerData[K][number];
  const dropped = ((owner?.[key] ?? []) as R[]).filter(matches);
  const put = (o: OwnerData, drop: (row: R) => boolean, rows: R[]): OwnerData => ({
    ...o,
    [key]: [...rows, ...(o[key] as R[]).filter((r) => !drop(r))],
  });
  return {
    apply: (o) => put(o, matches, add),
    revert: (o) => put(o, matches, dropped),
  };
}

export type StarTarget = { id: string; name?: string; kind?: "stock" | "fund"; isin?: string };

export function useOwnerMarks() {
  const qc = useQueryClient();
  const t = useWords();
  const owner = useOwnerData();
  const data = owner.data;
  const read = () => qc.getQueryData<OwnerData>(ownerDataKey);

  const view = useMemo(() => {
    if (!data) return null;
    const lens = ownerLens(data);
    const never = stockIndex(data.never_show);
    const funds = new Set(data.watch.filter((w) => w.kind === "fund").map((w) => w.id));
    return {
      starred: (ref: StockRef) => lens.isWatched(ref) || funds.has(ref.symbol),
      snoozed: (ref: StockRef) => lens.isHidden(ref),
      never: (ref: StockRef) => never.find(ref) !== undefined,
      back: new Set(data.back_from_snooze),
    };
  }, [data]);

  /** Apply `edit` to the cache at once, send `request`, and take the edit back with a notice if it did not save. */
  const write = async (edit: Edit, request: () => Promise<Response>) => {
    void qc.cancelQueries({ queryKey: ownerDataKey });
    qc.setQueryData<OwnerData>(ownerDataKey, (o) => o && edit.apply(o));
    try {
      const res = await request();
      if (!res.ok) throw new Error(String(res.status));
      void qc.invalidateQueries({ queryKey: ownerDataKey });
    } catch (e) {
      qc.setQueryData<OwnerData>(ownerDataKey, (o) => o && edit.revert(o));
      // The answer's number rides on the words, so a failure on a real phone says what the server said.
      const code = e instanceof Error && /^\d{3}$/.test(e.message) ? ` (${e.message})` : "";
      notice.say(t("watchlist.saveFailed") + code);
    }
  };
  const send = (method: "POST" | "DELETE", url: string, body?: unknown) => () =>
    fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });

  /** Star or un-star; the notice (`msgOn`, `msgOff`) offers Undo. `isin` rides along so a symbol rename keeps the star. */
  const toggleStar = (target: StarTarget, msgOn: string, msgOff: string) => {
    const { id, name, kind = "stock", isin } = target;
    const key = kind === "stock" ? id.toUpperCase() : id;
    const ref = { symbol: id, isin: isin ?? null };
    const matches = (w: OwnerData["watch"][number]) =>
      kind === "fund"
        ? w.id === id
        : w.kind === "stock" && hit({ symbol: w.id, isin: w.isin }, ref);
    const was = (read()?.watch ?? []).some(matches);
    const added = { id: key, kind, name: name ?? null, isin: isin ?? null, added_at: istNow() };
    void write(
      swap(read(), "watch", matches, was ? [] : [added]),
      was
        ? send("DELETE", `/api/watchlist/${encodeURIComponent(id)}`)
        : send("POST", "/api/watchlist", {
            id,
            kind,
            ...(name ? { name } : {}),
            ...(isin ? { isin } : {}),
          }),
    );
    notice.say(was ? msgOff : msgOn, () => toggleStar(target, msgOn, msgOff));
  };

  /** Snooze (Hide for 30 days) on or off; `msg` is the notice that offers Undo when it goes on. */
  const setSnoozed = (ref: StockRef, on: boolean, msg?: string) => {
    const matches = (n: OwnerData["not_now"][number]) => hit(n, ref);
    const edit = swap(
      read(),
      "not_now",
      matches,
      on
        ? [
            {
              symbol: ref.symbol.toUpperCase(),
              isin: ref.isin ?? null,
              until: istNow(),
              created_at: istNow(),
            },
          ]
        : [],
    );
    if (on)
      qc.setQueryData<OwnerData>(
        ownerDataKey,
        (o) => o && { ...o, back_from_snooze: o.back_from_snooze.filter((s) => s !== ref.symbol) },
      );
    void write(
      edit,
      on
        ? send("POST", "/api/not-now", {
            symbol: ref.symbol,
            ...(ref.isin ? { isin: ref.isin } : {}),
            for: "month",
          })
        : send("DELETE", `/api/not-now/${encodeURIComponent(ref.symbol)}`),
    );
    if (on && msg) notice.say(msg, () => setSnoozed(ref, false));
    else if (!on) notice.clear();
  };

  /** "Never show" on or off; `msg` is the notice that offers Undo when it goes on. */
  const setNever = (ref: StockRef, on: boolean, msg?: string) => {
    const matches = (n: OwnerData["never_show"][number]) => hit(n, ref);
    void write(
      swap(
        read(),
        "never_show",
        matches,
        on
          ? [{ symbol: ref.symbol.toUpperCase(), isin: ref.isin ?? null, created_at: istNow() }]
          : [],
      ),
      on
        ? send("POST", "/api/never-show", {
            symbol: ref.symbol,
            ...(ref.isin ? { isin: ref.isin } : {}),
          })
        : send("DELETE", `/api/never-show/${encodeURIComponent(ref.symbol)}`),
    );
    if (on && msg) notice.say(msg, () => setNever(ref, false));
    else if (!on) notice.clear();
  };

  return {
    /** False until the owner-data call answers; every mark reads as off till then. */
    ready: view !== null,
    isStarred: (ref: StockRef) => view?.starred(ref) ?? false,
    isSnoozed: (ref: StockRef) => view?.snoozed(ref) ?? false,
    isNever: (ref: StockRef) => view?.never(ref) ?? false,
    /** A snooze that ended in the last week: the row says "back from snooze". */
    isBack: (symbol: string) => view?.back.has(symbol) ?? false,
    toggleStar,
    setSnoozed,
    setNever,
  };
}
