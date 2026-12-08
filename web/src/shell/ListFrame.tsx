// The one frame of every list screen (Today, Watchlist, Ideas, Market and News): the list column on the left, the stock pane on the right (30 / 70),
// both starting at the top edge of the page. The list column holds the screen's own head (title, as-of lines, banners), which scrolls with it,
// then its tools, which stay on top, then the rows. On a phone the list and the pane take turns. A `table` view takes the whole width.
// This is only the frame: what is chosen, and how the keys move it, is the screen's own (ListAndPane, ListPage).
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { useWords } from "../words";

export function ListFrame({
  label,
  open,
  onBack,
  head,
  top,
  pane,
  view = "list",
  listRef,
  children,
}: {
  /** The list's name for a screen reader. */
  label: string;
  open: "list" | "pane";
  onBack: () => void;
  /** The screen's title, as-of lines and banners: first in the list column, scrolls away with it. */
  head?: ReactNode;
  /** Sticks to the top of the list column under the head: toggles, filters, search. */
  top?: ReactNode;
  pane: ReactNode;
  view?: "list" | "table";
  listRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const t = useWords();
  const own = useRef<HTMLElement>(null);
  const list = listRef ?? own;
  const topRef = useRef<HTMLDivElement>(null);

  // The group heads stick just under the tools, whatever height the tools have.
  useLayoutEffect(() => {
    const bar = topRef.current;
    const col = list.current;
    if (!bar || !col) return;
    const set = () => col.style.setProperty("--lp-top-h", `${bar.offsetHeight}px`);
    set();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    return () => ro.disconnect();
  }, [list]);

  return (
    <div className="lp" data-open={open} data-view={view}>
      <nav className="lp-list" ref={list} aria-label={label}>
        {head}
        {top ? (
          <div className="lp-top" ref={topRef}>
            {top}
          </div>
        ) : null}
        {children}
      </nav>
      <section className="lp-pane" aria-label={t("shell.pane.label")}>
        <button type="button" className="lp-back" onClick={onBack}>
          ← {t("shell.pane.back")}
        </button>
        {pane}
        <p className="note lp-keys">{t("shell.keys")}</p>
      </section>
    </div>
  );
}
