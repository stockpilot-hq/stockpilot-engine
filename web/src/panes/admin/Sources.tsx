// The Sources card: one row per outside source (ADR 0030), coloured, with its state in plain words, when it last answered
// properly, today's answers, and what changed. A red row links to the issue about it. The Worker computes colour and counts;
// the words here are the app's own, so Bengali reads the same as English.
import type { AdminSource } from "@stockpilot/contract";
import { useT, v } from "../../words";

const ISSUES = "https://github.com/stockpilot-hq/stockpilot-engine/issues";
// Trouble first, so what needs a look is at the top; the Worker's order (the registry's) inside a colour.
const ORDER = { red: 0, amber: 1, unknown: 2, green: 3 } as const;

function SourceRow({ s, i }: { s: AdminSource; i: number }) {
  const t = useT();
  const refusedDays = s.refusals.filter((r) => r.refused > 0).length;
  return (
    <article
      className={`ad-source card k-up c-${s.colour}`}
      style={{ "--i": i } as React.CSSProperties}
      data-testid="admin-source"
      data-colour={s.colour}
    >
      <header>
        <i className="ad-dot" aria-hidden="true" />
        <h3>{t(`console.src.${s.source}`)}</h3>
        <span className="ad-jst">{t(`console.src.st.${s.colour}`)}</span>
      </header>
      <p className="k-note">{t(`console.src.why.${s.colour}`)}</p>
      <dl>
        <div>
          <dt>{t("console.src.lastGood")}</dt>
          <dd className="num">
            {s.last_good ? t("fig.dayTime", { v: v.dayTime(s.last_good) }) : t("console.src.never")}
          </dd>
        </div>
        <div>
          <dt>{t("console.src.today")}</dt>
          <dd className="num">
            {s.today.share === null
              ? t("console.src.todayNone")
              : t("console.src.todayOf", {
                  a: v.count(s.today.answered),
                  b: v.count(s.today.asked),
                  p: v.pct(100 * s.today.share, 0),
                })}
          </dd>
        </div>
      </dl>
      {refusedDays > 0 ? (
        <p className="k-note">{t("console.src.refused", { n: v.count(refusedDays) })}</p>
      ) : null}
      {s.changed ? (
        <p className="ad-err">
          {t("console.src.changed")}: <span className="ad-raw-text">{s.changed.what}</span>
        </p>
      ) : null}
      {s.colour === "red" && s.issue !== null ? (
        <a
          className="k-link"
          href={`${ISSUES}/${s.issue}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("console.src.issue", { n: v.count(s.issue) })}
        </a>
      ) : null}
    </article>
  );
}

export function Sources({ sources }: { sources: AdminSource[] | undefined }) {
  const t = useT();
  if (!sources?.length) return null;
  const sorted = [...sources].sort((a, b) => ORDER[a.colour] - ORDER[b.colour]);
  return (
    <section className="ad-sec" data-testid="admin-sources">
      <h2 className="ad-h">
        {t("console.sources")} <span className="k-note">{t("console.sourcesNote")}</span>
      </h2>
      <div className="ad-jobs">
        {sorted.map((s, i) => (
          <SourceRow key={s.source} s={s} i={i} />
        ))}
      </div>
    </section>
  );
}
