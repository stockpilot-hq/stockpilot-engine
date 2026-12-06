// Folding of the groups on a list page: which are open, remembered in this browser only (a convenience, never state that must
// survive). A group the owner has not touched is open or folded as the page says; one the owner touched stays as left.
import { useState } from "react";

export type Fold = {
  /** The browser storage key the page's fold state lives under. */
  key: string;
  /** The groups that start open; every other group starts folded. */
  open: readonly string[];
};

const read = (key: string): Record<string, boolean> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "boolean"));
  } catch {
    return {};
  }
};

/** `isOpen(id)` and `toggle(id)` for a page's groups; with no `fold`, every group is open and toggling does nothing. */
export function useFold(fold: Fold | undefined) {
  const [left, setLeft] = useState<Record<string, boolean>>(() => (fold ? read(fold.key) : {}));
  const isOpen = (id: string) => !fold || (left[id] ?? fold.open.includes(id));
  const toggle = (id: string) => {
    if (!fold) return;
    const next = { ...left, [id]: !isOpen(id) };
    setLeft(next);
    try {
      localStorage.setItem(fold.key, JSON.stringify(next));
    } catch {
      /* private window: the group simply starts as the page says next visit */
    }
  };
  return { isOpen, toggle, foldable: fold !== undefined };
}
