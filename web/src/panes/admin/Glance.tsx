// Glance: what needs you, one card per registry Job, keys, the morning email and the screen switches.
import type { AdminLimits, AdminOverview, AdminState } from "@stockpilot/contract";
import { useT, v } from "../../words";
import { Jobs } from "./Jobs";
import { Limits } from "./Limits";
import { Screens } from "./Screens";
import { Sources } from "./Sources";

function Needs({ d }: { d: AdminOverview }) {
  const t = useT();
  if (!d.needs_you.length)
    return (
      <p className="ad-allok k-up" data-testid="admin-nothing">
        <i /> {t("admin.nothing")}
      </p>
    );
  return (
    <ul className="ad-needs" data-testid="admin-needs">
      {d.needs_you.map((n, i) => (
        <li key={n.id} className="ad-need k-up" style={{ "--i": i } as React.CSSProperties}>
          <span className="ad-tag">{n.kind}</span>
          <span>{n.text}</span>
          {n.url ? (
            <a className="k-link" href={n.url} target="_blank" rel="noreferrer">
              {t("admin.open")}
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Key expiry: names and dates only, soonest first. */
function Keys({ d }: { d: AdminOverview }) {
  const t = useT();
  const keys = [...d.keys].sort(
    (a, b) => (a.days_left ?? Number.MAX_SAFE_INTEGER) - (b.days_left ?? Number.MAX_SAFE_INTEGER),
  );
  return (
    <section className="ad-sec">
      <h2 className="ad-h">
        {t("console.keys")} <span className="k-note">{t("console.keysNote")}</span>
      </h2>
      {keys.length ? (
        <ul className="ad-keys" data-testid="admin-keys">
          {keys.map((k) => (
            <li
              key={k.name}
              className={`ad-key${k.days_left !== null && k.days_left <= 14 ? " soon" : ""}`}
            >
              <b>{k.name}</b>
              <span className="k-note num">{k.expires_on ?? t("console.keyNoDate")}</span>
              <span className="ad-chip">
                {k.days_left === null
                  ? t("console.keyNoDate")
                  : k.days_left < 0
                    ? t("console.keyExpired")
                    : t("console.keyDays", { n: v.count(k.days_left) })}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="k-note">{t("console.keyNone")}</p>
      )}
    </section>
  );
}

/** The two copies of the morning email, each in English and Bengali, opened as the Apps Script gets them. */
function MorningEmail() {
  const t = useT();
  return (
    <section className="ad-sec" data-testid="admin-email">
      <h2 className="ad-h">
        {t("admin.email.heading")} <span className="k-note">{t("admin.email.note")}</span>
      </h2>
      <ul className="ad-keys">
        {(["owner", "reader"] as const).map((who) => (
          <li key={who} className="ad-key">
            <b>{t(`admin.email.${who}`)}</b>
            {(["en", "bn"] as const).map((lang) => (
              <a
                key={lang}
                className="k-link"
                href={`/api/email/preview/${who}?lang=${lang}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t(`admin.email.${lang}`)}
              </a>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Glance({
  d,
  state,
  limits,
  again,
}: {
  d: AdminOverview;
  state: AdminState | undefined;
  limits: AdminLimits | undefined;
  again: () => void;
}) {
  return (
    <div className="ad-glance">
      <Needs d={d} />
      <Jobs jobs={d.jobs} again={again} />
      <Sources sources={d.sources} />
      <Limits limits={limits} />
      <Keys d={d} />
      <MorningEmail />
      <Screens flags={state?.flags} again={again} />
    </div>
  );
}
