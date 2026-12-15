// The Jobs card: the registry's Jobs, each with a plain name, its last run, a count that means something, a failure in one plain
// sentence (the raw error behind a fold), what starts a Job that never ran, and Try again.
import type { AdminJob } from "@stockpilot/contract";
import { useMutation } from "@tanstack/react-query";
import { stamp } from "../../format";
import { useWords } from "../../words";
import { notice } from "../_kit/notice";
import { call } from "./useAdmin";

const stateOf = (j: AdminJob) =>
  j.requested_at ? "requested" : j.status === "none" ? "never" : j.status;
// Red first, then the ones that have not answered, so what needs a look is at the top; the registry's order otherwise.
const ORDER = { red: 0, requested: 1, skipped: 2, never: 3, ok: 4 } as const;
/** Inside a state the newest run comes first (an old failure no longer sits above a new one). */
const byNewest = (a: AdminJob, b: AdminJob) => (b.at ?? "").localeCompare(a.at ?? "");

/** What the last run did: "No change" for an unchanged run, never "0 rows". A failed run has no count. */
function countText(j: AdminJob, t: (k: string) => string): string | null {
  if (j.status !== "ok" || j.rows === null) return null;
  if (j.rows === 0) return t("console.noChange");
  if (j.rows === 1) return t("console.rows1");
  return t("console.rows").replace("{n}", j.rows.toLocaleString("en-IN"));
}

function JobCard({ j, i, again }: { j: AdminJob; i: number; again: () => void }) {
  const t = useWords();
  const retry = useMutation({
    mutationFn: () => call(`/api/admin/jobs/${j.job}/retry`, "POST"),
    onSuccess: () => {
      notice.say(t("console.did.retry"));
      again();
    },
    onError: (e) => notice.say(String((e as Error).message)),
  });
  const state = stateOf(j);
  const count = countText(j, t);
  return (
    <article
      className={`ad-job card k-up s-${state}`}
      style={{ "--i": i } as React.CSSProperties}
      data-testid="admin-job"
    >
      <header>
        <i className="ad-dot" aria-hidden="true" />
        <h3>{t(`console.job.${j.job}`)}</h3>
        <span className="ad-jst">{t(`console.js.${state === "red" ? "failed" : state}`)}</span>
      </header>
      {j.at ? (
        <dl>
          <div>
            <dt>{t("console.last")}</dt>
            <dd className="num">
              {stamp(j.at)}
              {count ? <span className="k-note"> · {count}</span> : null}
            </dd>
          </div>
        </dl>
      ) : null}
      {state === "never" ? (
        <p className="k-note" data-testid="job-starts">
          {t(`console.starts.${j.group}`)}
        </p>
      ) : null}
      {j.status === "red" ? (
        <>
          <p className="ad-err" data-testid="job-failure">
            {t("console.failed.plain")}
          </p>
          {j.detail ? (
            <details className="ad-raw">
              <summary>{t("console.details")}</summary>
              <p className="k-note">{j.detail}</p>
            </details>
          ) : null}
        </>
      ) : j.detail ? (
        <p className="k-note">{j.detail}</p>
      ) : null}
      <div className="ad-acts">
        <button
          type="button"
          className="sk-btn sk-tonal"
          disabled={retry.isPending || !!j.requested_at}
          onClick={() => retry.mutate()}
        >
          {t("console.tryAgain")}
        </button>
      </div>
    </article>
  );
}

export function Jobs({ jobs, again }: { jobs: AdminJob[]; again: () => void }) {
  const t = useWords();
  const sorted = [...jobs].sort((a, b) => ORDER[stateOf(a)] - ORDER[stateOf(b)] || byNewest(a, b));
  return (
    <section className="ad-sec">
      <h2 className="ad-h">{t("console.jobs")}</h2>
      <div className="ad-jobs">
        {sorted.map((j, i) => (
          <JobCard key={j.job} j={j} i={i} again={again} />
        ))}
      </div>
    </section>
  );
}
