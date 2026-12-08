// One list page shape for Ideas, Watchlist and Today's siblings: heading, chips, filter, List/Table, list + detail pane.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { clock, shortDay } from "../../format";
import { AsOfLine } from "../../panekit/asof";
import { usePrices } from "../../panekit/overlay";
import { useWords } from "../../words";
import { Detail } from "../stock";
import { StockDetail } from "../stock/StockDetail";
import { markChangeSeen } from "./changed";
import { type Fold, useFold } from "./fold";
import { priceNote, withPricesNow } from "./pricesnow";
import { Toast } from "./Toast";
import type { StockView } from "./types";
import { Seg, StockRow, StockTable } from "./ui";
import { isPhone, useUrlStock } from "./urlstock";
import { useStarsLoaded, useWatch, watch } from "./watch";

export type Group = { id: string; label: string; sentence?: string; cls: string };
/** A sort menu beside the chips: the page keeps the choice and orders the rows it passes in (with `keepOrder`). */
export type SortMenu = {
  label: string;
  value: string;
  onChange: (id: string) => void;
  options: { id: string; label: string }[];
};
export type ChipDef = { id: string; label: string; test: (s: StockView) => boolean };

/** The keys that step the selected row: arrows, and j / k as in a mail client. */
const STEP: Record<string, 1 | -1 | undefined> = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 };

export function ListPage({
  eyebrow,
  title,
  sub,
  rows: screenRows,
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
  fold,
  sort,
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
  /** A page's own quiet facts about a stock, drawn inside its row on the second line (phrasing content: spans, not paragraphs). */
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
  /** Groups the owner can fold: a folded group shows its header and count only. The state is kept in this browser. */
  fold?: Fold;
  sort?: SortMenu;
}) {
  const t = useWords();
  useStarsLoaded();
  const w = useWatch();
  const prices = usePrices();
  const rows = useMemo(() => withPricesNow(screenRows, prices), [screenRows, prices]);
  const note = priceNote(rows);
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
  const folds = useFold(fold);
  // The rows on screen: a folded group has none, so neither the pane nor the arrow keys land on it.
  const shown = ordered.filter((s) => folds.isOpen(groupOf(s).id));
  const cur = shown.find((s) => s.id === sel) ?? shown[0];
  // A stock named in the address (search keeps the tab and sets it): selected and scrolled to if listed, else shown beside the list.
  const urlSym = useUrlStock();
  const [outside, setOutside] = useState("");
  const applied = useRef("");
  const listRef = useRef<HTMLElement>(null);
  const hit = urlSym ? ordered.find((s) => s.symbol === urlSym) : undefined;
  const hitId = hit?.id;
  const hitGroup = hit ? groupOf(hit).id : "";
  const listed = ordered.length > 0;
  useEffect(() => {
    if (!urlSym) {
      applied.current = "";
      setOutside("");
    } else if (hitId) {
      if (applied.current === urlSym && !outside) return;
      applied.current = urlSym;
      setOutside("");
      setSel(hitId);
      setFull(isPhone());
      if (!folds.isOpen(hitGroup)) folds.toggle(hitGroup);
    } else if (listed) {
      applied.current = urlSym;
      setOutside(urlSym);
      setFull(isPhone());
    }
  });
  const curId = outside ? "" : cur?.id;
  useEffect(() => {
    if (curId) {
      const row = listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(curId)}"]`);
      row?.scrollIntoView?.({ block: "nearest" });
    }
  }, [curId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (e.key === "Escape") setFull(false);
      const dir = STEP[e.key];
      if (!dir || e.ctrlKey || e.metaKey || e.altKey) return;
      const i = shown.findIndex((x) => x.id === cur?.id);
      const n = shown[Math.max(0, Math.min(shown.length - 1, i + dir))];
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
    setOutside("");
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
          {note.liveAt ? (
            <p className="k-note" data-testid="prices-live">
              {t("_kit.pricesLive").replace("{time}", clock(note.liveAt).replace(" ", "\u00a0"))}
            </p>
          ) : null}
          {note.closeOn ? (
            <p className="k-note" data-testid="prices-close">
              {t(note.liveAt ? "_kit.pricesCloseSome" : "_kit.pricesClose").replace(
                "{day}",
                shortDay(note.closeOn),
              )}
            </p>
          ) : null}
        </div>
        {actions}
      </header>
      {top}
      {plain ? null : (
        <div className="k-bar">
          <div className="k-chips">
            {chips.map((c) => (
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
          {sort ? (
            <label className="k-sort">
              <span className="k-eyebrow">{sort.label}</span>
              <select
                aria-label={sort.label}
                value={sort.value}
                onChange={(e) => sort.onChange(e.target.value)}
              >
                {sort.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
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
      ) : view === "table" ? (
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
          <nav className="sk-list" aria-label={title} ref={listRef}>
            {ordered.map((s) => {
              const g = groupOf(s);
              const head = g.id !== last;
              last = g.id;
              const open = folds.isOpen(g.id);
              const count = ordered.filter((x) => groupOf(x).id === g.id).length;
              return (
                <div key={s.id}>
                  {head && (
                    <>
                      <div className={`lgh ${g.cls}`}>
                        {folds.foldable ? (
                          <button
                            type="button"
                            className="lgh-fold"
                            aria-expanded={open}
                            onClick={() => folds.toggle(g.id)}
                          >
                            <span className="lgh-caret" aria-hidden="true">
                              {open ? "▾" : "▸"}
                            </span>
                            <b>{g.label}</b>
                            <span className="n num">{count}</span>
                          </button>
                        ) : (
                          <>
                            <b>{g.label}</b>
                            <span className="n num">{count}</span>
                          </>
                        )}
                      </div>
                      {open && g.sentence ? <p className="td-gp">{g.sentence}</p> : null}
                    </>
                  )}
                  {open && (
                    <StockRow
                      st={w.back.has(s.id) ? { ...s, back: true } : s}
                      active={!outside && cur?.id === s.id}
                      onClick={() => pick(s.id)}
                      meta={rowExtra?.(s)}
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
                  )}
                </div>
              );
            })}
          </nav>
          <aside className="sk-pane">
            <button type="button" className="sk-back" onClick={() => setFull(false)}>
              ← {t("stock.back")}
            </button>
            {outside ? (
              <>
                <p className="k-note sk-outside" data-testid="not-in-list">
                  {t("_kit.notInList")} ·{" "}
                  <button
                    type="button"
                    className="k-link"
                    onClick={() =>
                      watch.toggleStar({ id: outside }, t("_kit.added"), t("_kit.removed"))
                    }
                  >
                    {t("stock.addWl")}
                  </button>
                </p>
                <StockDetail key={outside} symbol={outside} />
              </>
            ) : cur ? (
              <Detail st={cur} />
            ) : (
              <p className="k-note">{t("v3.pickRow")}</p>
            )}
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
