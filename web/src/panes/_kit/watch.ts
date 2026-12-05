// A tiny shared store so the star, "Hide for 30 days" and "Never show" agree on every screen. Star and Hide write to the API (/api/watchlist, /api/not-now); the Watchlist pane loads the saved sets.
import type { OwnerData, StockListRow } from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { useWords } from "../../words";
import { stockOf } from "./owner";
import { OWNER_KEY, useOwnerData } from "./ownerData";

type S = {
  star: Set<string>;
  snooze: Set<string>;
  /** Stocks whose snooze ended in the last week (the row says "back from snooze"). */
  back: Set<string>;
  never: Set<string>;
  seen: Set<string>;
  /** True once the saved stars have been read (by `useStarsLoaded` or a screen). */
  loaded: boolean;
  toast: { text: string; undo: () => void } | null;
};
let s: S = {
  star: new Set(),
  snooze: new Set(),
  back: new Set(),
  never: new Set(),
  seen: new Set(),
  loaded: false,
  toast: null,
};
const subs = new Set<() => void>();
const emit = () => {
  s = { ...s };
  for (const f of subs) f();
};
let timer: ReturnType<typeof setTimeout> | undefined;
const toast = (text: string, undo: () => void) => {
  s.toast = { text, undo };
  clearTimeout(timer);
  timer = setTimeout(() => {
    s.toast = null;
    emit();
  }, 8000);
};
let saved: () => void = () => {};
let failedText = "Could not save that. It was put back.";
/** One write to the API. A failed write puts the screen back as it was and says so. */
async function send(method: "POST" | "DELETE", url: string, body: unknown, undo: () => void) {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(String(res.status));
    saved();
  } catch {
    undo();
    s.toast = { text: failedText, undo: () => {} };
    emit();
  }
}
export const watch = {
  /** Take the owner's data into the store. A pane that has the screen's stock list gives it, so a star saved under an old symbol
   * is kept under the stock's current one (they join by ISIN). `onSaved` is a refresh to call after a write; `failed` the words
   * for a failed save. */
  load(
    owner: OwnerData,
    list: readonly StockListRow[],
    onSaved: () => void = saved,
    failed: string = failedText,
  ) {
    const current = (id: string, isin: string | null) =>
      stockOf(list, { symbol: id, isin })?.symbol ?? id;
    s.star = new Set(owner.watch.map((w) => (w.kind === "stock" ? current(w.id, w.isin) : w.id)));
    s.snooze = new Set(owner.not_now.map((n) => current(n.symbol, n.isin)));
    s.back = new Set(owner.back_from_snooze);
    s.loaded = true;
    saved = onSaved;
    failedText = failed;
    emit();
  },
  toggleStar(
    id: string,
    msgOn: string,
    msgOff: string,
    name?: string,
    kind: "stock" | "fund" = "stock",
  ) {
    const was = s.star.has(id);
    was ? s.star.delete(id) : s.star.add(id);
    toast(was ? msgOff : msgOn, () => this.toggleStar(id, msgOn, msgOff, name, kind));
    emit();
    const back = () => {
      was ? s.star.add(id) : s.star.delete(id);
      emit();
    };
    if (was) void send("DELETE", `/api/watchlist/${encodeURIComponent(id)}`, null, back);
    else void send("POST", "/api/watchlist", { id, kind, ...(name ? { name } : {}) }, back);
  },
  set(kind: "snooze" | "never", id: string, on: boolean, msg?: string) {
    const had = s[kind].has(id);
    on ? s[kind].add(id) : s[kind].delete(id);
    if (kind === "snooze" && on) s.back.delete(id);
    if (kind === "snooze" && had !== on) {
      const back = () => {
        had ? s.snooze.add(id) : s.snooze.delete(id);
        emit();
      };
      if (on) void send("POST", "/api/not-now", { symbol: id, for: "month" }, back);
      else void send("DELETE", `/api/not-now/${encodeURIComponent(id)}`, null, back);
    }
    if (on && msg) toast(msg, () => this.set(kind, id, false));
    else if (!on) s.toast = null;
    emit();
  },
  say(text: string) {
    toast(text, () => {});
    emit();
  },
  markSeen(ids: string[]) {
    for (const i of ids) s.seen.add(i);
    emit();
  },
  clearToast() {
    s.toast = null;
    emit();
  },
};
export function useWatch() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => s,
  );
}

/** Call where a star is drawn: reads the owner's data (one shared query) and loads the saved stars once, so a star is right on every
 * screen that draws one, not only after Today or Watchlist has been opened. A screen that has its stock list loads them itself, by
 * ISIN (`OwnerGate`). */
export function useStarsLoaded() {
  const t = useWords();
  const qc = useQueryClient();
  const q = useOwnerData();
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once; the words only matter if the read fails
  useEffect(() => {
    if (q.data && !s.loaded)
      watch.load(q.data, [], () => void qc.invalidateQueries({ queryKey: OWNER_KEY }));
  }, [q.data]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: say it once per failure
  useEffect(() => {
    if (q.isError && !s.loaded) watch.say(t("watchlist.loadFailed"));
  }, [q.isError]);
}
