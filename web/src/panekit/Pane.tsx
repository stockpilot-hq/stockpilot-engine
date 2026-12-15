// The pane wrapper: its own query and boundary; loading, empty, stale and failed states; the
// freshness chip; the calm updating state. A pane gives a route, a way to read the updated time
// and its rows, and how to draw them.
import type { AnyScreenName, ScreenRoute } from "@stockpilot/contract";
import type { ReactNode } from "react";
import { useT, useWords, v } from "../words";
import { AsOfContext } from "./asof";
import { Boundary } from "./Boundary";
import type { PaneFetcher } from "./fetchPane";
import { asOfAt, isStale } from "./freshness";
import { FreshnessChip } from "./parts";
import { type ReadTarget, useReading, useRefresh } from "./screenReading";

export type PaneProps<T> = {
  id: string;
  title: string;
  /** The pane's one API route, as a path. Give this or `route`. */
  path?: string;
  /** The pane's one route from the contract's `screenRoutes` (typed: the answer is checked against it). */
  route?: ScreenRoute;
  /** A stored screen (ADR 0020) to read through `readScreen` instead of a route: every pane of a screen shares the one read. */
  screen?: AnyScreenName;
  /** Fills `:name` in the route's path, e.g. { symbol }. */
  params?: Record<string, string>;
  /** The dataset's updated time (IST text) in an answer. */
  updatedAt: (data: T) => string | null | undefined;
  /** Words key of the small grey "<Label> as of <Day time>" line a screen draws under its title with `AsOfLine`. */
  asOf?: "panes.asof.prices" | "panes.asof.calls" | "panes.asof.list";
  /** How long the dataset may go before the chip turns amber. */
  windowHours: number;
  isEmpty?: (data: T) => boolean;
  /** When `isEmpty` says so, draw nothing at all (no box, no title, no note): a section without data is absent. */
  hideWhenEmpty?: boolean;
  /** Ask again this often (ms) while the page is open; the answer is revalidated by ETag, so a quiet feed costs one 304. */
  refetchMs?: number;
  /** False draws the loading state though the pane's own answer is in: a part the pane joins to it is still on its way. */
  ready?: boolean;
  children: (data: T) => ReactNode;
  fetcher?: PaneFetcher;
  /** Sits inside a screen that has its own heading and card (the Stock pane's header and chart): no title when it
   * has data, no wrapper box, and the freshness chip only when the data is past its window. Loading, empty and failed states stay. */
  bare?: boolean | "titled";
};

function Failed({ id, retry }: { id: string; retry: () => void }) {
  const t = useWords();
  return (
    <div role="alert" className="pane-state failed" data-testid={`${id}-failed`}>
      <p>{t("panes.failed")}</p>
      <button type="button" onClick={retry}>
        {t("panes.retry")}
      </button>
    </div>
  );
}

function Inner<T>(p: PaneProps<T>) {
  const t = useT();
  const target: ReadTarget = p.screen
    ? { screen: p.screen }
    : { route: p.route ?? p.path ?? "", params: p.params };
  const { data: held, state } = useReading<T>(target, {
    fetcher: p.fetcher,
    refetchMs: p.refetchMs,
  });
  const refresh = useRefresh();
  // "titled" (a whole screen): loading, updating and failed states keep the title, so a screen that fails says which one.
  const title = p.bare === true ? null : <h2>{p.title}</h2>;
  const Wrap = p.bare ? "div" : "section";
  const cls = p.bare ? "pane-bare" : "pane";
  if (state === "updating")
    return (
      <Wrap className={cls} data-pane={p.id}>
        {title}
        <p className="pane-state updating" data-testid="updating">
          {t("panes.updating")}
        </p>
      </Wrap>
    );
  if (held === undefined || p.ready === false) {
    if (held === undefined && state === "failed")
      return (
        <Wrap className={cls} data-pane={p.id}>
          {title}
          <Failed id={p.id} retry={() => void refresh(target)} />
        </Wrap>
      );
    return (
      <Wrap className={cls} data-pane={p.id} aria-busy="true">
        {title}
        <p className="pane-state loading" data-testid={`${p.id}-loading`}>
          {t("panes.loading")}
        </p>
      </Wrap>
    );
  }
  const data = held as T;
  if (p.hideWhenEmpty && p.isEmpty?.(data)) return null;
  const when = p.asOf ? asOfAt(p.updatedAt(data)) : undefined;
  const asOfText = p.asOf && when ? t(p.asOf, { when: v.dayTime(when, { weekday: true }) }) : null;
  return (
    <Wrap className={cls} data-pane={p.id}>
      <AsOfContext.Provider value={asOfText}>
        {p.bare ? (
          isStale(p.updatedAt(data), p.windowHours) ? (
            <FreshnessChip updatedAt={p.updatedAt(data)} windowHours={p.windowHours} />
          ) : null
        ) : (
          <header className="pane-head">
            {title}
            <FreshnessChip updatedAt={p.updatedAt(data)} windowHours={p.windowHours} />
          </header>
        )}
        {state === "stale" ? (
          <output className="pane-state stale" data-testid={`${p.id}-stale`}>
            {t("panes.stale")}
          </output>
        ) : null}
        {p.isEmpty?.(data) ? (
          <p className="pane-state empty" data-testid={`${p.id}-empty`}>
            {t("panes.empty")}
          </p>
        ) : (
          p.children(data)
        )}
      </AsOfContext.Provider>
    </Wrap>
  );
}

export function Pane<T>(p: PaneProps<T>) {
  const t = useWords();
  return (
    <Boundary
      pane={p.id}
      fallback={
        <section className="pane" data-pane={p.id}>
          <div role="alert" className="pane-state failed" data-testid={`${p.id}-failed`}>
            <p>{t("panes.failed")}</p>
          </div>
        </section>
      }
    >
      <Inner {...p} />
    </Boundary>
  );
}
