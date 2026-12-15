// Details: the lists behind the glance. Page errors the browser reported, and what the owners press.
import type { AdminOverview } from "@stockpilot/contract";
import { useState } from "react";
import { useT, v } from "../../words";
import type { Monitor } from "./useAdmin";

type DView = "problems" | "usage";

export function Details({ d, monitor }: { d: AdminOverview; monitor: Monitor | undefined }) {
  const t = useT();
  const [view, setView] = useState<DView>("problems");
  const counts: Record<DView, number> = { problems: d.problems.length, usage: d.usage.length };
  return (
    <section className="ad-details">
      <div className="k-bar">
        <div className="k-chips">
          {(["problems", "usage"] as const).map((x) => (
            <button
              key={x}
              type="button"
              className="k-chipbtn"
              aria-pressed={view === x}
              onClick={() => setView(x)}
            >
              {t(`console.d.${x}`)}
              <span className="num">{t("fig.count", { v: v.count(counts[x]) })}</span>
            </button>
          ))}
        </div>
      </div>
      {view === "problems" ? (
        <ul className="ad-dlist" data-testid="admin-problems">
          {d.problems.map((p) => (
            <li key={p.id} className="ad-drow">
              <span className="k-note num">{t("fig.dayTime", { v: v.dayTime(p.at) })}</span>{" "}
              <b>{p.pane ?? p.url ?? ""}</b> {p.message}
            </li>
          ))}
          {d.problems.length === 0 ? <li className="k-note">{t("admin.noproblems")}</li> : null}
        </ul>
      ) : null}
      {view === "usage" ? (
        <div className="ad-usage" data-testid="admin-usage">
          {monitor ? (
            <p className="k-note">
              {(["d1_reads", "d1_writes", "worker_requests", "build_minutes"] as const)
                .filter((k) => k in monitor)
                .map(
                  (k) =>
                    `${t(`console.m.${k}`)} ${t("fig.count", { v: v.count(Number(monitor[k])) })}`,
                )
                .join(" · ")}
            </p>
          ) : null}
          <ul className="ad-dlist">
            {d.usage.map((u) => (
              <li key={`${u.screen}-${u.button}`} className="ad-drow">
                {u.screen}
                {u.button ? ` / ${u.button}` : ""}{" "}
                <b className="num">{t("fig.count", { v: v.count(u.n) })}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
