import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Pane } from "../../areas";
import { syncKey } from "../../panekit/keys";
import { useWords } from "../../words";
import { meta } from "./meta";
import { SyncDot } from "./SyncDot";
import { shortTime, syncQuery } from "./useSynced";

export function SyncPane() {
  const t = useWords();
  const qc = useQueryClient();
  const status = useQuery(syncQuery);
  const refresh = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/refresh", { method: "POST" });
      if (!res.ok) throw new Error(String(res.status));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: syncKey }),
  });
  const data = status.data;
  return (
    <section>
      <h1>{t("sync.title")}</h1>
      <p>
        <a className="button" href="/kite/login" data-testid="sync-button">
          {t("sync.press")}
          <SyncDot />
        </a>
      </p>
      <p>
        {t("sync.last")}:{" "}
        <span data-testid="synced-at">{shortTime(data?.synced_at) ?? t("sync.never")}</span>
      </p>
      {data && data.steps.length > 0 && (
        <ol data-testid="steps">
          {data.steps.map((s) => (
            <li key={s.id} data-state={s.state}>
              {s.id === "done"
                ? `${t("sync.step.done")}, ${s.count ?? 0} ${t(s.count === 1 ? "sync.change" : "sync.changes")}`
                : `${t(`sync.step.${s.id}`)}${s.count === null ? "" : `: ${s.count}`}`}
            </li>
          ))}
        </ol>
      )}
      <h2>{t("sync.refresh.title")}</h2>
      <p>{t("sync.refresh.about")}</p>
      <button
        type="button"
        data-write
        disabled={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        {refresh.isPending ? t("sync.refresh.pressing") : t("sync.refresh.press")}
      </button>
      {refresh.isSuccess && <output>{t("sync.refresh.started")}</output>}
      {refresh.isError && <p role="alert">{t("sync.refresh.failed")}</p>}
      <p>
        <a href="/portfolio#upload-statement" data-testid="sync-add-statement">
          {t("documents.link")}
        </a>
      </p>
    </section>
  );
}

const pane: Pane = { ...meta, Component: SyncPane };
export default pane;
