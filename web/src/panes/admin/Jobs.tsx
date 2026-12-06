// The Jobs card: the registry's Jobs, each with the summary it last posted, and Try again.
import type { AdminJob } from "@stockpilot/contract";
import { useMutation } from "@tanstack/react-query";
import { stamp } from "../../format";
import { useWords } from "../../words";
import { watch } from "../_kit/watch";
import { call } from "./useAdmin";

const stateOf = (j: AdminJob) =>
  j.requested_at ? "requested" : j.status === "none" ? "never" : j.status;
// Red first, then the ones that have not answered, so what needs a look is at the top; the registry's order otherwise.
const ORDER = { red: 0, requested: 1, skipped: 2, never: 3, ok: 4 } as const;

function JobCard({ j, i, again }: { j: AdminJob; i: number; again: () => void }) {
  const t = useWords();
  const retry = useMutation({
    mutationFn: () => call(`/api/admin/jobs/${j.job}/retry`, "POST"),
    onSuccess: () => {
      watch.say(t("console.did.retry"));
      again();
    },
    onError: (e) => watch.say(String((e as Error).message)),
  });
  const state = stateOf(j);
  return (
    <article
      className={`ad-job card k-up s-${state}`}
      style={{ "--i": i } as React.CSSProperties}
      data-testid="admin-job"
    >
      <header>
        <i className="ad-dot" aria-hidden="true" />
        <b>{t(`console.job.${j.job}`)}</b>
        <span className="ad-jst">{t(`console.js.${state === "red" ? "failed" : state}`)}</span>
      </header>
      <dl>
        <div>
          <dt>{t("console.last")}</dt>
          <dd className="num">
            {j.at ? stamp(j.at) : "–"}
            {j.rows !== null ? (
              <span className="k-note">
                {" "}
                · {t("console.rows").replace("{n}", j.rows.toLocaleString("en-IN"))}
              </span>
            ) : null}
          </dd>
        </div>
      </dl>
      {j.detail ? <p className={j.status === "red" ? "ad-err" : "k-note"}>{j.detail}</p> : null}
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
  const sorted = [...jobs].sort((a, b) => ORDER[stateOf(a)] - ORDER[stateOf(b)]);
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
