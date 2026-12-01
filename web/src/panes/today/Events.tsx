// Today, "Events": what companies filed in the last three days that matters (results, board meeting outcome, orders,
// management change, analyst meet, dividend, buy-back), newest first, each with a link to the filing. Read from the
// events payload (one read, ETag-revalidated). A source that gave nothing in the window, or no data at all, is said plainly.
import { type EventRow, type EventsPayload, screenRoutes } from "@stockpilot/contract";
import { useState } from "react";
import { shortDay, stamp } from "../../format";
import { Pane } from "../../panekit";
import { useWords } from "../../words";

/** The rows shown before the rest go behind "Show more". */
const FIRST = 8;
const SOURCE_NAME = { nse: "NSE", bse: "BSE" } as const;

function Row({ e }: { e: EventRow }) {
  const t = useWords();
  return (
    <li className="td-ev" data-testid="event-row">
      <p className="td-ev-meta k-note">
        <span className="k-pill">{t(`today.ev.kind.${e.kind}`)}</span> {stamp(e.disclosed_at)} ·{" "}
        {SOURCE_NAME[e.source]}
      </p>
      <p className="td-ev-head">
        <b>{e.headline}</b>
      </p>
      {e.summary ? <p className="k-note">{e.summary}</p> : null}
      {e.url ? (
        <a href={e.url} target="_blank" rel="noopener noreferrer">
          {t("today.ev.open")}
        </a>
      ) : null}
    </li>
  );
}

function Missing({ sources }: { sources: readonly ("nse" | "bse")[] }) {
  const t = useWords();
  if (sources.length === 0) return null;
  const names = sources.map((s) => SOURCE_NAME[s]).join(` ${t("today.ev.and")} `);
  return (
    <p className="pane-state stale" data-testid="events-missing">
      {t("today.ev.missing").replace("{sources}", names)}
    </p>
  );
}

function Body({ d }: { d: EventsPayload }) {
  const t = useWords();
  const [all, setAll] = useState(false);
  const s = d.body.sections.events;
  if (!s || s.events.length === 0)
    return (
      <>
        <p className="pane-state empty" data-testid="events-empty">
          {t("today.ev.none")}
        </p>
        <Missing sources={s?.missing_sources ?? ["nse", "bse"]} />
      </>
    );
  const shown = all ? s.events : s.events.slice(0, FIRST);
  return (
    <div className="td-evs">
      <p className="k-note" data-testid="events-asof">
        {t("today.ev.asOf").replace(
          "{day}",
          `${shortDay(s.as_of)} ${s.as_of?.slice(0, 4) ?? ""}`.trim(),
        )}
      </p>
      <Missing sources={s.missing_sources} />
      <ul className="td-evlist">
        {shown.map((e) => (
          <Row key={e.id} e={e} />
        ))}
      </ul>
      {s.events.length > FIRST && !all ? (
        <button
          type="button"
          className="k-chipbtn"
          data-testid="events-more"
          onClick={() => setAll(true)}
        >
          {t("today.ev.more").replace("{n}", String(s.events.length - FIRST))}
        </button>
      ) : null}
    </div>
  );
}

export function EventsSection() {
  const t = useWords();
  return (
    <Pane<EventsPayload>
      id="events"
      title={t("today.ev.title")}
      route={screenRoutes.eventsPayload}
      updatedAt={(d) => {
        const day = d.body.sections.events?.as_of;
        return day ? `${day}T23:59:00+05:30` : null;
      }}
      windowHours={96}
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}
