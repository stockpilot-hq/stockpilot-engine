// A tiny shared store so the star, "Hide for 30 days" and "Never show" agree on every screen. Star and Hide write to the API (/api/watchlist, /api/not-now); the Watchlist pane loads the saved sets.
import { useEffect, useSyncExternalStore } from "react";
import { useWords } from "../../words";

type S = {
  star: Set<string>;
  snooze: Set<string>;
  /** Stocks whose snooze ended in the last week (the row says "back from snooze"). */
  back: Set<string>;
  never: Set<string>;
  seen: Set<string>;
  /** True once the saved stars have been read (by `ensureLoaded` or the Watchlist pane). */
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
let loading: Promise<void> | null = null;
export const watch = {
  /** Read the saved stars and hidden stocks once, so a star is right on every screen that draws one, not only after
   * Watchlist has been opened. A second call, or a call after Watchlist's own load, does nothing. Rejects when the
   * read fails, so the caller can say the stars did not load. */
  ensureLoaded(): Promise<void> {
    if (s.loaded) return Promise.resolve();
    loading ??= fetch("/api/watchlist")
      .then((r) => {
        if (!r.ok) throw new Error(`GET /api/watchlist failed: ${r.status}`);
        return r.json();
      })
      .then(
        (j: {
          items?: { id: string }[];
          not_now?: { symbol: string }[];
          back_from_snooze?: string[];
        }) => {
          if (s.loaded) return;
          s.star = new Set((j.items ?? []).map((i) => i.id));
          s.snooze = new Set((j.not_now ?? []).map((n) => n.symbol));
          s.back = new Set(j.back_from_snooze ?? []);
          s.loaded = true;
          emit();
        },
      )
      .finally(() => {
        loading = null;
      });
    return loading;
  },
  /** The Watchlist pane gives the saved sets, a refresh to call after a write, and the words for a failed save. */
  hydrate(
    star: string[],
    snooze: string[],
    onSaved: () => void,
    failed: string,
    back: string[] = [],
  ) {
    s.star = new Set(star);
    s.snooze = new Set(snooze);
    s.back = new Set(back);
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

/** Call where a star is drawn: loads the saved stars once. */
export function useStarsLoaded() {
  const t = useWords();
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once; the words only matter if the read fails
  useEffect(() => {
    watch.ensureLoaded().catch(() => watch.say(t("watchlist.loadFailed")));
  }, []);
}
