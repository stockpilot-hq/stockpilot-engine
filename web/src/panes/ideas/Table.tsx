// Ideas' screener table: every ranked stock with its momentum figures, sorted by clicking a heading (rank by default).
import { useState } from "react";
import { dayMove, money, pct } from "../../format";
import { useWords } from "../../words";
import type { StockView } from "../_kit/types";
import type { IdeaRow } from "./rows";

type Key = "rank" | "name" | "sector" | "price" | "day" | "m6" | "m12" | "gap";
/** The sort value of a row; a missing figure sorts last whichever way the column runs. */
const value = (r: IdeaRow, k: Key): string | number | null =>
  k === "rank"
    ? (r.rank ?? null)
    : k === "name"
      ? r.name
      : k === "sector"
        ? r.sector
        : k === "price"
          ? r.price
          : k === "day"
            ? dayMove(r.price, r.prev)
            : r[k];

const figure = (v: number | null) => (v === null ? "–" : pct(v));

export function IdeasTable({ rows, onOpen }: { rows: IdeaRow[]; onOpen: (s: StockView) => void }) {
  const t = useWords();
  // Rank runs best first (up); every figure runs biggest first, the first click on a heading.
  const [sort, setSort] = useState<{ k: Key; dir: 1 | -1 }>({ k: "rank", dir: 1 });
  const sorted = [...rows].sort((a, b) => {
    const x = value(a, sort.k);
    const y = value(b, sort.k);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (x > y ? 1 : x < y ? -1 : 0) * sort.dir;
  });
  const th = (k: Key, label: string, right = false, first: 1 | -1 = -1) => (
    <th
      className={right ? "r" : ""}
      aria-sort={sort.k === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        className="k-th"
        onClick={() => setSort({ k, dir: sort.k === k ? (sort.dir === 1 ? -1 : 1) : first })}
      >
        {label}
        {sort.k === k ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
  return (
    <>
      <div className="k-scroll card k-tablewrap">
        <table className="k-table" aria-label={t("ideas.tableLabel")}>
          <thead>
            <tr>
              {th("rank", t("ideas.col.rank"), false, 1)}
              {th("name", t("v3.colStock"), false, 1)}
              {th("sector", t("v3.colSector"), false, 1)}
              {th("price", t("v3.colPrice"), true)}
              {th("day", t("v3.colToday"), true)}
              {th("m6", t("ideas.col.m6"), true)}
              {th("m12", t("ideas.col.m12"), true)}
              {th("gap", t("ideas.col.gap"), true, 1)}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const day = dayMove(r.price, r.prev);
              return (
                <tr key={r.id} className="k-tr">
                  <td className="num">{r.rank}</td>
                  <td>
                    <button type="button" className="k-th" onClick={() => onOpen(r)}>
                      <b>{r.name}</b> <span className="k-note">{r.symbol}</span>
                    </button>
                  </td>
                  <td>{r.sector}</td>
                  <td className="r num">{r.price === null ? "–" : money(r.price)}</td>
                  <td className="r num">{day === null ? "–" : pct(day)}</td>
                  <td className="r num">{figure(r.m6)}</td>
                  <td className="r num">{figure(r.m12)}</td>
                  <td className="r num">{r.gap === null ? "–" : `${r.gap.toFixed(1)}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="k-note">{t("ideas.col.note")}</p>
    </>
  );
}
