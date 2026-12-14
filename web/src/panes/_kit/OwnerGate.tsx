// A screen's second read: the owner-data call. `OwnerGate` draws its children once the owner's data is in, the way a pane draws its
// answer: a loading line, or a failed one with Try again. The same data fills the star store, so a star on any row is right.
import type { OwnerData, StockListRow } from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ownerDataKey } from "../../panekit/keys";
import { useWords } from "../../words";
import { useOwnerData } from "./ownerData";
import { watch } from "./watch";

export function OwnerGate({
  list,
  children,
}: {
  /** The screen's stock list, so a star saved under an old symbol is kept under the stock's current one. */
  list: readonly StockListRow[];
  children: (owner: OwnerData) => ReactNode;
}) {
  const t = useWords();
  const qc = useQueryClient();
  const q = useOwnerData();
  // `t` is a new function each render; the effect must run once per answer, not once per render.
  const say = useRef(t);
  say.current = t;
  // The rows draw only after the store holds the stars, so a row's own `ensureLoaded` finds them and asks for nothing.
  const [stored, setStored] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    watch.load(
      q.data,
      list,
      () => void qc.invalidateQueries({ queryKey: ownerDataKey }),
      say.current("watchlist.saveFailed"),
    );
    setStored(true);
  }, [q.data, list, qc]);
  if (q.data && stored) return <>{children(q.data)}</>;
  if (q.isError)
    return (
      <div role="alert" className="pane-state failed" data-testid="owner-failed">
        <p>{t("panes.failed")}</p>
        <button type="button" onClick={() => void q.refetch()}>
          {t("panes.retry")}
        </button>
      </div>
    );
  return (
    <p className="pane-state loading" data-testid="owner-loading">
      {t("panes.loading")}
    </p>
  );
}
