// One list page shape for Ideas, Watchlist and Today's siblings: heading, chips, filter, List/Table, list + detail pane.
import { type ReactNode, useEffect, useState } from "react";
import { AsOfLine } from "../../panekit/asof";
import { useWords } from "../../words";
import { Detail } from "../stock";
import { markChangeSeen } from "./changed";
import { Toast } from "./Toast";
import type { StockView } from "./types";
import { Seg, StockRow, StockTable } from "./ui";
import { useStarsLoaded, useWatch, watch } from "./watch";

export type Group = { id: string; label: string; sentence?: string; cls: string };
export type ChipDef = { id: string; label: string; test: (s: StockView) => boolean };

export function ListPage({
  eyebrow,
  title,
  sub,
  rows,
  chips,
  groupOf,
  groupOrder,
  reasonsOf,
  top,
  tableCols,
  empty,
  updated,
  rowExtra,
  live,
  actions,
  className,
  keepOrder,
  plain,
  tableView,
}: {
  eyebrow: string;
  title: string;
  sub: string;
  rows: StockView[];
  chips: ChipDef[];
  groupOf: (s: StockView) => Group;
  groupOrder: string[];
  reasonsOf?: (s: StockView) => string[];
  top?: ReactNode;
  tableCols?: ("sector" | "delivery")[];
  empty: string;
  updated?: string;
  rowExtra?: (s: StockView) => ReactNode;
  /** True when the rows come from the API: the prototype note is not shown. */
  live?: boolean;
  /** Sits at the right of the heading (Today's Print button). */
  actions?: ReactNode;
  /** Extra class on the page, for a screen's own spacing. */
  className?: string;
  /** Rows are already in the order to show inside each group: do not re-sort them by strength. */
  keepOrder?: boolean;
  /** No filter chips, no List / Table switch, no screener (Ideas). */
  plain?: boolean;
  /** The screen's own Table view (Ideas' screener): given a way to open a stock in the docked pane, draws the table. A page with
   * one keeps the List / Table switch even when `plain`, and the table may hold stocks that are not in `rows`. */
  tableView?: (open: (s: StockView) => void) => ReactNode;
}) {
  const t = useWords();
  useStarsLoaded();
  const w = useWatch();
  const [chip, setChip] = useState("all");
  const [q, _setQ] = useState("");
  const [view, setView] = useState<"list" | "table">("list");
  const [sel, setSel] = useState<string>("");
  const [full, setFull] = useState(false);
  const [sf, setSf] = useState<Record<string, string>>({});
  const def = chips.find((c) => c.id === chip);
  const vis = rows.filter(
    (s) =>
      !w.snooze.has(s.id) &&
      !w.never.has(s.id) &&
      (s.name + s.symbol).toLowerCase().includes(q.toLowerCase()) &&
      (!def || chip === "all" || def.test(s)),
  );
  const ordered = [...vis].sort(
    (a, b) =>
      groupOrder.indexOf(groupOf(a).id) - groupOrder.indexOf(groupOf(b).id) ||
      (keepOrder ? 0 : (b.strength ?? -1) - (a.strength ?? -1)),
  );
  // A stock opened from the screen's own table need not be one of the rows.
  const [opened, setOpened] = useState<StockView | null>(null);
  const cur =
    ordered.find((s) => s.id === sel) ?? (opened?.id === sel ? opened : undefined) ?? ordered[0];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.key === "Escape") setFull(false);
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const i = ordered.findIndex((x) => x.id === cur?.id);
      const n =
        ordered[Math.max(0, Math.min(ordered.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (n) {
        e.preventDefault();
        setSel(n.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const pick = (id: string, open = true) => {
    const ch = rows.find((r) => r.id === id)?.change;
    if (ch) {
      markChangeSeen(id, ch);
      watch.markSeen([id]);
    }
    setSel(id);
    if (open) setFull(true);
  };
  let last = "";
  return (
    <section className={`lp-page${className ? ` ${className}` : ""}`}>
      <header className={`k-head${actions ? " td-head" : ""}`}>
        <div>
          <p className="k-eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <AsOfLine />
          {sub ? <p>{sub}</p> : null}
          {updated ? <p className="k-note">{updated}</p> : null}
        </div>
        {actions}
      </header>
      {top}
      {plain && !tableView ? null : (
        <div className="k-bar">
          <div className="k-chips">
            {(plain ? [] : chips).map((c) => (
              <button
                key={c.id}
                type="button"
                className="k-chipbtn"
                aria-pressed={chip === c.id}
                onClick={() => setChip(c.id)}
              >
                {c.label}
                <span className="num">
                  {c.id === "all" ? rows.length : rows.filter(c.test).length}
                </span>
              </button>
            ))}
          </div>
          <Seg
            label={t("v3.listView")}
            value={view}
            onChange={setView}
            options={[
              { id: "list", label: t("v3.listView") },
              { id: "table", label: t("v3.tableView") },
            ]}
          />
        </div>
      )}
      {vis.length === 0 ? (
        <p className="k-note k-tile card">{empty}</p>
      ) : view === "table" && tableView ? (
        tableView((s) => {
          setOpened(s);
          setView("list");
          pick(s.id);
        })
      ) : view === "table" && !plain ? (
        <>
          <Screener sf={sf} setSf={setSf} total={vis.length} />
          <StockTable
            rows={vis.filter((s) => matchScreen(s, sf))}
            cols={tableCols}
            onPick={(id) => {
              setView("list");
              pick(id);
            }}
          />
        </>
      ) : (
        <div className="sk-lp" data-full={full ? "pane" : "list"}>
          <nav className="sk-list" aria-label={title}>
            {ordered.map((s) => {
              const g = groupOf(s);
              const head = g.id !== last;
              last = g.id;
              return (
                <div key={s.id}>
                  {head && (
                    <>
                      <div className={`lgh ${g.cls}`}>
                        <b>{g.label}</b>
                        <span className="n num">
                          {ordered.filter((x) => groupOf(x).id === g.id).length}
                        </span>
                      </div>
                      {g.sentence ? <p className="td-gp">{g.sentence}</p> : null}
                    </>
                  )}
                  <StockRow
                    st={w.back.has(s.id) ? { ...s, back: true } : s}
                    active={cur?.id === s.id}
                    onClick={() => pick(s.id)}
                    reasons={
                      reasonsOf ? (
                        <span className="k-why">
                          {reasonsOf(s).map((r) => (
                            <span key={r}>{r}</span>
                          ))}
                        </span>
                      ) : undefined
                    }
                    star={
                      <button
                        type="button"
                        className="k-star"
                        aria-pressed={w.star.has(s.id)}
                        aria-label={t("_kit.watchStar")}
                        onClick={() =>
                          watch.toggleStar(
                            { id: s.id, name: s.name, isin: s.isin },
                            t("_kit.added"),
                            t("_kit.removed"),
                          )
                        }
                      >
                        {w.star.has(s.id) ? "★" : "☆"}
                      </button>
                    }
                  />
                  {rowExtra?.(s)}
                </div>
              );
            })}
          </nav>
          <aside className="sk-pane">
            <button type="button" className="sk-back" onClick={() => setFull(false)}>
              ← {t("stock.back")}
            </button>
            {cur ? <Detail st={cur} /> : <p className="k-note">{t("v3.pickRow")}</p>}
          </aside>
        </div>
      )}
      <Toast />
      {live ? null : <p className="k-sample">{t("_kit.proto")}</p>}
    </section>
  );
}

const SCREEN: Record<
  string,
  { label: string; opts: { id: string; label: string; test: (s: StockView) => boolean }[] }
> = {
  verdict: {
    label: "v3.fVerdict",
    opts: (["sell", "weak", "buy", "keep", "watch"] as const).map((v) => ({
      id: v,
      label: `stock.verdict.${v}`,
      test: (s: StockView) => s.verdict === v,
    })),
  },
  chance: {
    label: "_kit.uChance",
    opts: [
      { id: "60", label: "_kit.uChP60", test: (s) => (s.strength ?? -1) >= 60 },
      {
        id: "50",
        label: "_kit.uChP50",
        test: (s) => (s.strength ?? -1) >= 50 && (s.strength ?? -1) < 60,
      },
      { id: "lo", label: "_kit.uChLow", test: (s) => s.strength !== null && s.strength < 50 },
    ],
  },
};
const matchScreen = (s: StockView, sf: Record<string, string>) =>
  Object.entries(sf).every(([k, v]) => !v || SCREEN[k]?.opts.find((o) => o.id === v)?.test(s));

function Screener({
  sf,
  setSf,
  total,
}: {
  sf: Record<string, string>;
  setSf: (v: Record<string, string>) => void;
  total: number;
}) {
  const t = useWords();
  const any = Object.values(sf).some(Boolean);
  return (
    <div className="k-screen card">
      {Object.entries(SCREEN).map(([k, g]) => (
        <div key={k} className="k-sgroup">
          <span className="k-eyebrow">{t(g.label)}</span>
          <div className="k-chips">
            {g.opts.map((o) => (
              <button
                key={o.id}
                type="button"
                className="k-chipbtn"
                aria-pressed={sf[k] === o.id}
                onClick={() => setSf({ ...sf, [k]: sf[k] === o.id ? "" : o.id })}
              >
                {t(o.label)}
              </button>
            ))}
          </div>
        </div>
      ))}
      {any && (
        <button type="button" className="k-link" onClick={() => setSf({})}>
          {t("_kit.uClear")}
        </button>
      )}
      <span className="k-note">
        {total} {t("_kit.uStocks")}
      </span>
    </div>
  );
}
