// A screen's second read: the owner-data call. `OwnerGate` draws its children once the owner's data is in, the way a pane draws its
// answer: a loading line, or a failed one with Try again.
import type { OwnerData } from "@stockpilot/contract";
import type { ReactNode } from "react";
import { useWords } from "../../words";
import { useOwnerData } from "./ownerData";

export function OwnerGate({ children }: { children: (owner: OwnerData) => ReactNode }) {
  const t = useWords();
  const q = useOwnerData();
  if (q.data) return <>{children(q.data)}</>;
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
