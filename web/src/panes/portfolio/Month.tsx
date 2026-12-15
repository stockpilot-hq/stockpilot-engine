// This month: money left against the budget (from the Holdings screen's one read: the budget and what was bought this
// month), and what we own by sector (holdings with their prices). The budget changes in place. No target mix or sample
// figure: with no budget the card says so, and for anyone but the owners it says the budget is theirs alone.
import type { OverviewResponse } from "@stockpilot/contract";
import { screenRoutes } from "@stockpilot/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useRefresh } from "../../panekit";
import { useT, v } from "../../words";
import { notice } from "../_kit/notice";
import { SyncDot } from "../sync/SyncDot";
import { syncQuery } from "../sync/useSynced";

export function Month({
  budgetOf,
  sectors,
  total,
}: {
  /** This month's money, or null when the reader is not an owner. */
  budgetOf: OverviewResponse["money"];
  sectors: Map<string, number>;
  total: number;
}) {
  const t = useT();
  const refresh = useRefresh();
  const sync = useQuery({ ...syncQuery, retry: false });
  const month = budgetOf?.month ?? "";
  const real = budgetOf?.budget ?? null;
  const [draft, setDraft] = useState<number | null>(null);
  const [edit, setEdit] = useState(false);
  const budget = draft ?? real;
  const left = budgetOf && real !== null ? Math.max(0, real - budgetOf.spent) : null;
  const save = useMutation({
    mutationFn: async (v: number) => {
      if (!budgetOf) return;
      const r = await fetch("/api/portfolio/budget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          default: budgetOf.default ?? v,
          months: { ...budgetOf.months, [month]: v },
        }),
      });
      if (!r.ok) throw new Error(String(r.status));
    },
    onSuccess: () => refresh({ route: screenRoutes.overview }),
  });
  const mix = [...sectors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  // A blank budget always says why: not the reader's to see, or not set yet.
  const noBudget = (
    <span className="k-note">{t(budgetOf ? "pf.noBudget" : "pf.budgetOwners")}</span>
  );
  return (
    <section className="card pf-month" data-testid="pf-month">
      <header className="pf-ch">
        <h2>{t("pf.month")}</h2>
        <span className="k-note">
          {t("sync.last")}:{" "}
          {sync.data?.synced_at
            ? t("fig.dayTime", { v: v.dayTime(sync.data.synced_at) })
            : t("sync.never")}
        </span>
        <a className="sk-btn" href="/kite/login" data-testid="sync-button">
          {t("sync.press")}
          <SyncDot />
        </a>
      </header>
      <div className="pf-money">
        <div>
          <span className="k-eyebrow">{t("pf.tLeft")}</span>
          {left === null || budget === null ? (
            noBudget
          ) : (
            <>
              <b className="pf-big num">{t("fig.money", { v: v.money(Math.round(left)) })}</b>
              <span className="k-bar-h gain" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (left / (budget || 1)) * 100)}%` }} />
              </span>
              <span className="k-note">
                {t("v3.spentOf", {
                  a: v.money(Math.max(0, budget - left)),
                  b: v.money(budget),
                })}
              </span>
            </>
          )}
        </div>
        <div>
          <span className="k-eyebrow">{t("pf.setBudget")}</span>
          {edit ? (
            <div className="pf-edit k-in">
              <input
                className="k-input"
                type="number"
                step={1000}
                value={budget ?? 0}
                aria-label={t("pf.setBudget")}
                onChange={(e) => setDraft(Number(e.target.value))}
              />
              <button
                type="button"
                data-write
                className="sk-btn sk-tonal"
                onClick={() => {
                  setEdit(false);
                  if (budgetOf && budget !== null) save.mutate(budget);
                  notice.say(t("pf.budgetSet"));
                }}
              >
                {t("pf.save")}
              </button>
            </div>
          ) : (
            <p className="pf-line">
              {budget === null ? (
                noBudget
              ) : (
                <b className="pf-big num">{t("fig.money", { v: v.money(budget) })}</b>
              )}
              {budgetOf ? (
                <button type="button" className="k-link" onClick={() => setEdit(true)}>
                  {t("pf.change")}
                </button>
              ) : null}
            </p>
          )}
          <span className="k-note">{t("pf.budgetP")}</span>
          {save.isError ? <span className="k-note">{t("pf.budgetFail")}</span> : null}
        </div>
      </div>
      <div className="pf-mixh">
        <span className="k-eyebrow">{t("pf.pMix")}</span>
      </div>
      {mix.length === 0 ? (
        <p className="k-note">{t("pf.mixNone")}</p>
      ) : (
        <div className="pf-mix">
          {mix.map(([s, worth]) => (
            <div key={s} className="pf-mixrow">
              <span className="trunc">{s}</span>
              <span className="pf-mixbar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (worth / (total || 1)) * 100 * 2)}%` }} />
              </span>
              <b className="num">{t("fig.pct", { v: v.pct((worth / (total || 1)) * 100, 0) })}</b>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
