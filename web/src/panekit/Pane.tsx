// The pane wrapper: its own query and boundary; loading, empty, stale and failed states; the
// freshness chip; the calm updating state. A pane gives a route, a way to read the updated time
// and its rows, and how to draw them.
import { routePath, type ScreenRoute } from "@stockpilot/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useWords } from "../words";
import { AsOfContext, AsOfLine } from "./asof";
import { Boundary } from "./Boundary";
import { fetchPane, type Held, type PaneFetcher, PanePaused, PaneUpdating } from "./fetchPane";
import { asOfWhen, fill, isStale } from "./freshness";
import { FreshnessChip } from "./parts";

export type PaneProps<T> = {
  id: string;
  title: string;
  /** The pane's one API route, as a path. Give this or `route`. */
  path?: string;
  /** The pane's one route from the contract's `screenRoutes` (typed: the answer is checked against it). */
  route?: ScreenRoute;
  /** Fills `:name` in the route's path, e.g. { symbol }. */
  params?: Record<string, string>;
  /** The dataset's updated time (IST text) in an answer. */
  updatedAt: (data: T) => string | null | undefined;
  /** Words key of the small grey "<Label> as of <Day time>" line a screen draws under its title with `AsOfLine`. */
  asOf?: string;
  /** How long the dataset may go before the chip turns amber. */
  windowHours: number;
  isEmpty?: (data: T) => boolean;
  /** Ask again this often (ms) while the page is open; the answer is revalidated by ETag, so a quiet feed costs one 304. */
  refetchMs?: number;
  children: (data: T) => ReactNode;
  fetcher?: PaneFetcher;
  /** Sits inside a screen that has its own heading and card (the Stock pane's header and chart): no title when it
   * has data, no wrapper box, and the freshness chip only when the data is past its window. Loading, empty and failed states stay. */
  bare?: boolean | "titled";
  /** While the database refuses, the route answers with only what survives (no calls, no per-person lists): a screen
   * made only of those says "Some data is paused until 5:30 am" instead of drawing its empty body. A function decides
   * from the answer (Worth: only when the part it could draw is missing). */
  hideWhenPaused?: boolean | ((data: T) => boolean);
};

function PausedNote() {
  const t = useWords();
  return (
    <p className="pane-state paused k-note" data-testid="paused" role="status">
      {t("panes.paused")}
    </p>
  );
}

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
  const t = useWords();
  const qc = useQueryClient();
  const path = p.path ?? (p.route ? routePath(p.route, p.params) : "");
  const q = useQuery({
    queryKey: ["pane", path],
    // The cache keeps the ETag next to the body, so a persisted answer can be revalidated too.
    queryFn: async () => {
      const got = await fetchPane<T>(path, qc.getQueryData<Held<T>>(["pane", path]), p.fetcher);
      return p.route ? { ...got, data: p.route.response.parse(got.data) as T } : got;
    },
    retry: (n, err) => !(err instanceof PaneUpdating) && !(err instanceof PanePaused) && n < 1,
    retryDelay: 300,
    staleTime: 15_000,
    refetchInterval: p.refetchMs,
  });
  // "titled" (a whole screen): loading, updating and failed states keep the title, so a screen that fails says which one.
  const title = p.bare === true ? null : <h2>{p.title}</h2>;
  const Wrap = p.bare ? "div" : "section";
  const cls = p.bare ? "pane-bare" : "pane";
  if (q.error instanceof PaneUpdating)
    return (
      <Wrap className={cls} data-pane={p.id}>
        {title}
        <p className="pane-state updating" data-testid="updating">
          {t("panes.updating")}
        </p>
      </Wrap>
    );
  if (!q.data) {
    if (q.error instanceof PanePaused)
      return (
        <Wrap className={cls} data-pane={p.id}>
          {title}
          <PausedNote />
        </Wrap>
      );
    if (q.isError)
      return (
        <Wrap className={cls} data-pane={p.id}>
          {title}
          <Failed id={p.id} retry={() => void q.refetch()} />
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
  const data = q.data.data;
  const when = p.asOf ? asOfWhen(q.data.asOf || p.updatedAt(data)) : undefined;
  const asOfText = p.asOf && when ? fill(t(p.asOf), { when }) : null;
  // A screen made only of what the refusing database cannot give: its title, the as-of line and the paused words.
  if (
    q.data.paused &&
    !q.data.kept &&
    (typeof p.hideWhenPaused === "function" ? p.hideWhenPaused(data) : p.hideWhenPaused)
  )
    return (
      <Wrap className={cls} data-pane={p.id}>
        <AsOfContext.Provider value={asOfText}>
          <h2>{p.title}</h2>
          <AsOfLine />
          <PausedNote />
        </AsOfContext.Provider>
      </Wrap>
    );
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
        {q.data.paused || q.error instanceof PanePaused ? <PausedNote /> : null}
        {q.isError && !(q.error instanceof PanePaused) ? (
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
