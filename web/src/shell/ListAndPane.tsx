// The list-and-pane screen of Market and News: what is chosen and how the keys move it, drawn in the shared ListFrame (30 / 70, one column from 760px).
// Arrows step the selection, Esc goes back; on a phone the list and the full pane take turns, and nothing opens until a row is chosen.
// A row is a button by default. A `bare` row holds its own controls (a card with a header and headlines) and gets `choose` to wire them;
// an `inert` row is a line (a group with nothing in it) that is shown but never chosen.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ListFrame } from "./ListFrame";

export type Row = {
  id: string;
  group?: string;
  groupLabel?: string;
  /** Small muted line after the group label, e.g. how the group is ordered. */
  groupNote?: string;
  bare?: boolean;
  inert?: boolean;
};
export type RowContext = { selected: boolean; choose: () => void };

function selFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get("s");
}

export function ListAndPane<T extends Row>(props: {
  items: T[];
  renderRow: (item: T, ctx: RowContext) => ReactNode;
  renderPane: (item: T) => ReactNode;
  label: string;
  /** First in the list column, scrolls away with it: the screen's title, as-of lines, banners. */
  head?: ReactNode;
  /** Sticks to the top of the list column: toggles, search. */
  top?: ReactNode;
}) {
  const { items, renderRow, renderPane, label, head, top } = props;
  const [sel, setSel] = useState<string | null>(selFromUrl);
  const [open, setOpen] = useState(() => selFromUrl() !== null);
  const listRef = useRef<HTMLElement>(null);
  const choosable = items.filter((i) => !i.inert);
  const current = choosable.find((i) => i.id === sel) ?? choosable[0];

  const choose = useCallback((id: string, opts?: { open?: boolean; push?: boolean }) => {
    setSel(id);
    if (opts?.open) setOpen(true);
    const url = new URL(window.location.href);
    url.searchParams.set("s", id);
    if (opts?.push) window.history.pushState({}, "", url);
    else window.history.replaceState({}, "", url);
  }, []);

  useEffect(() => {
    const onPop = () => {
      setSel(selFromUrl());
      setOpen(selFromUrl() !== null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA");
      if (e.key === "Escape") {
        if (typing) (el as HTMLElement).blur();
        if (open) {
          setOpen(false);
          window.history.back();
        }
        listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
        return;
      }
      if (typing || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      e.preventDefault();
      const i = choosable.findIndex((x) => x.id === current?.id);
      const next =
        choosable[
          Math.max(0, Math.min(choosable.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))
        ];
      if (!next) return;
      choose(next.id);
      requestAnimationFrame(() => {
        const row = listRef.current?.querySelector<HTMLElement>(
          `[data-id="${CSS.escape(next.id)}"]`,
        );
        row?.focus({ preventScroll: true });
        row?.scrollIntoView?.({ block: "nearest" });
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choosable, current, open, choose]);

  let lastGroup: string | undefined;
  const leave = () => {
    setOpen(false);
    window.history.back();
  };
  return (
    <ListFrame
      label={label}
      open={open ? "pane" : "list"}
      onBack={leave}
      head={head}
      top={top}
      listRef={listRef}
      pane={current ? renderPane(current) : null}
    >
      {items.map((it) => {
        const header = it.group !== lastGroup && it.groupLabel;
        lastGroup = it.group;
        const selected = current?.id === it.id;
        const pick = () => choose(it.id, { open: true, push: true });
        return (
          <div key={it.id} className="lp-item">
            {header ? (
              <div className="lp-group">
                {it.groupLabel}
                {it.groupNote ? <span className="lp-gnote">{it.groupNote}</span> : null}
              </div>
            ) : null}
            {it.bare ? (
              <div
                className={it.inert ? "lp-line" : "lp-bare"}
                data-id={it.id}
                tabIndex={it.inert ? undefined : -1}
                aria-current={selected ? "true" : undefined}
              >
                {renderRow(it, { selected, choose: pick })}
              </div>
            ) : (
              <button
                type="button"
                className="lp-row"
                data-id={it.id}
                aria-current={selected ? "true" : undefined}
                onClick={pick}
              >
                {renderRow(it, { selected, choose: pick })}
              </button>
            )}
          </div>
        );
      })}
    </ListFrame>
  );
}
