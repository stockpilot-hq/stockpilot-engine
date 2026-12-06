// What changed: every stock whose call, chance, results, announcements or news moved at the last runs. What this person has not
// opened comes first, each change one plain sentence; opening a stock, or "Mark all seen", clears it for this person only.
import { type MarkChange, type MarksScreen, unseenMarks } from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { Pane } from "../../panekit";
import { useWords } from "../../words";
import { StockLink } from "../_kit/StockLink";
import { MarkLine } from "./MarkLine";
import { byStock, useMarkSeen, useSeen } from "./useMarks";
import "./marks.css";
import { meta } from "./meta";

function Changes({ items }: { items: readonly MarkChange[] }) {
  const t = useWords();
  const seen = useSeen();
  const mark = useMarkSeen();
  if (!seen) return <p className="pane-state loading">{t("panes.loading")}</p>;
  if (items.length === 0) return <p className="k-note">{t("marks.none")}</p>;
  const open = new Set(unseenMarks(items, seen).map((m) => m.isin));
  const stocks = byStock(items, seen);
  const groups = [
    { id: "new", label: t("marks.new"), rows: stocks.filter((s) => open.has(s.isin)) },
    { id: "earlier", label: t("marks.earlier"), rows: stocks.filter((s) => !open.has(s.isin)) },
  ].filter((g) => g.rows.length > 0);
  return (
    <>
      {open.size > 0 ? (
        <button type="button" className="sk-btn sk-tonal mk-all" onClick={() => mark.all(items)}>
          {t("marks.markAll")}
        </button>
      ) : null}
      {groups.map((g) => (
        <section key={g.id} className="mk-group">
          <h2 className="k-eyebrow">{g.label}</h2>
          <ul className="mk-list">
            {g.rows.map((s) => (
              <li
                key={s.isin}
                className="card mk-stock"
                data-testid="mark-stock"
                data-isin={s.isin}
              >
                <StockLink symbol={s.symbol} onOpen={() => mark.stock(s.isin, items)}>
                  {open.has(s.isin) ? (
                    <i
                      className="change-mark"
                      role="img"
                      aria-label={t("marks.mark.label")}
                      data-testid="mark-unseen"
                    />
                  ) : null}
                  <b>{s.name}</b>
                </StockLink>
                <ul>
                  {s.marks.map((m) => (
                    <li key={`${m.kind}-${m.run}-${m.to}`}>
                      <MarkLine mark={m} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function MarksPane() {
  const t = useWords();
  return (
    <section className="mk-wrap">
      <header className="k-head">
        <p className="k-eyebrow">{t("marks.title")}</p>
        <h1>{t("marks.headline")}</h1>
        <p>{t("marks.intro")}</p>
      </header>
      <Pane<MarksScreen>
        bare="titled"
        id="marks"
        title={t("marks.title")}
        screen="marks"
        asOf="panes.asof.calls"
        updatedAt={(d) => {
          const day = d.body.sections.changes.as_of;
          return day ? `${day}T15:30:00+05:30` : null;
        }}
        windowHours={72}
      >
        {(screen) => <Changes items={screen.body.sections.changes.items} />}
      </Pane>
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: MarksPane };
export default pane;
