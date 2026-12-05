// Today, "Events": the filings of the last three days that touch the stocks we hold or watch (results, board meeting
// outcome, orders, management change, analyst meet, dividend, buy-back), newest first, each with a link to the filing. The
// rows are the screen's filings, already kept to the stocks we hold or watch. With none, the section is not shown.
import type { EventRow } from "@stockpilot/contract";
import { useState } from "react";
import { shortDay, stamp } from "../../format";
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

export function EventsSection({ events }: { events: { as_of: string | null; rows: EventRow[] } }) {
  const t = useWords();
  const [all, setAll] = useState(false);
  if (events.rows.length === 0) return null;
  const shown = all ? events.rows : events.rows.slice(0, FIRST);
  return (
    <section className="pane td-evs" data-pane="events">
      <h2 className="k-eyebrow">{t("today.ev.title")}</h2>
      {events.as_of ? (
        <p className="k-note" data-testid="events-asof">
          {t("today.ev.asOf").replace(
            "{day}",
            `${shortDay(events.as_of)} ${events.as_of.slice(0, 4)}`,
          )}
        </p>
      ) : null}
      <ul className="td-evlist">
        {shown.map((e) => (
          <Row key={e.id} e={e} />
        ))}
      </ul>
      {events.rows.length > FIRST && !all ? (
        <button
          type="button"
          className="k-chipbtn"
          data-testid="events-more"
          onClick={() => setAll(true)}
        >
          {t("today.ev.more").replace("{n}", String(events.rows.length - FIRST))}
        </button>
      ) : null}
    </section>
  );
}
