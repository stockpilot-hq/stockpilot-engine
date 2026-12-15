// The one short notice at the foot of the screen: what a mark did (with Undo for eight seconds) or what went wrong.
import { useSyncExternalStore } from "react";

export type Notice = { text: string; undo?: () => void };

let current: Notice | null = null;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
const set = (n: Notice | null) => {
  current = n;
  clearTimeout(timer);
  if (n) timer = setTimeout(() => set(null), 8000);
  for (const f of subs) f();
};

export const notice = {
  /** Say `text`; with `undo`, the notice offers Undo. */
  say: (text: string, undo?: () => void) => set({ text, undo }),
  clear: () => set(null),
};

export const useNotice = (): Notice | null =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
  );
