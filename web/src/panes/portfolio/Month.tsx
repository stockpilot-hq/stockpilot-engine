// This month: money left against the budget (real: settings and trades), and what we own by sector (real: holdings with
// their prices). The budget changes in place. No target mix or sample figure: with no budget the card says so.
import type { SettingsResponse, TradesResponse } from "@stockpilot/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { money } from "../../format";
import { useWords } from "../../words";
import { budgetFor, istMonth, spentIn } from "../_kit/plan";
import { watch } from "../_kit/watch";
import { SyncDot } from "../sync/SyncDot";
import { shortTime, syncQuery } from "../sync/useSynced";

const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
const get = async <T,>(path: string): Promise<T> => {
  const r = await fetch(path);
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
};

export function Month({ sectors, total }: { sectors: Map<string, number>; total: number }) {
  const t = useWords();
  const qc = useQueryClient();
  const sync = useQuery({ ...syncQuery, retry: false });
  const settings = useQuery({
    queryKey: ["portfolio", "settings"],
    queryFn: () => get<SettingsResponse>("/api/portfolio/settings"),
    retry: false,
  });
  const trades = useQuery({
    queryKey: ["portfolio", "trades"],
    queryFn: () => get<TradesResponse>("/api/portfolio/trades"),
    retry: false,
  });
  const month = istMonth();
  const real = budgetFor(settings.data?.budget, month);
  const [draft, setDraft] = useState<number | null>(null);
  const [edit, setEdit] = useState(false);
  const budget = draft ?? real;
  const left =
    trades.data && real !== null ? Math.max(0, real - spentIn(trades.data.trades, month)) : null;
  const save = useMutation({
    mutationFn: async (v: number) => {
      const b = settings.data?.budget;
      const r = await fetch("/api/portfolio/budget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          default: b?.default ?? v,
          months: { ...(b?.months ?? {}), [month]: v },
        }),
      });
      if (!r.ok) throw new Error(String(r.status));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["portfolio"] }),
  });
  const mix = [...sectors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  return (
    <section className="card pf-month" data-testid="pf-month">
      <header className="pf-ch">
        <h2>{t("pf.month")}</h2>
        <span className="k-note">
          {t("sync.last")}: {shortTime(sync.data?.synced_at) ?? t("sync.never")}
        </span>
        <a className="sk-btn" href="/kite/login" data-testid="sync-button">
          {t("sync.press")}
          <SyncDot />
        </a>
      </header>
      <div className="pf-money">
        <div>
          <span className="k-eyebrow">{t("v2.tLeft")}</span>
          {left === null || budget === null ? (
            <span className="k-note">{t("pf.noBudget")}</span>
          ) : (
            <>
              <b className="pf-big num">{money(Math.round(left), 0)}</b>
              <span className="k-bar-h gain" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (left / (budget || 1)) * 100)}%` }} />
              </span>
              <span className="k-note">
                {fill(t("v3.spentOf"), {
                  a: money(Math.max(0, budget - left), 0),
                  b: money(budget, 0),
                })}
              </span>
            </>
          )}
        </div>
        <div>
          <span className="k-eyebrow">{t("v2.setBudget")}</span>
          {edit ? (
            <div className="pf-edit k-in">
              <input
                className="k-input"
                type="number"
                step={1000}
                value={budget ?? 0}
                aria-label={t("v2.setBudget")}
                onChange={(e) => setDraft(Number(e.target.value))}
              />
              <button
                type="button"
                data-write
                className="sk-btn sk-tonal"
                onClick={() => {
                  setEdit(false);
                  if (settings.data && budget !== null) save.mutate(budget);
                  watch.say(t("v2.budgetSet"));
                }}
              >
                {t("pf.save")}
              </button>
            </div>
          ) : (
            <p className="pf-line">
              {budget === null ? (
                <span className="k-note">{t("pf.noBudget")}</span>
              ) : (
                <b className="pf-big num">{money(budget, 0)}</b>
              )}
              <button type="button" className="k-link" onClick={() => setEdit(true)}>
                {t("v2.change")}
              </button>
            </p>
          )}
          <span className="k-note">{t("pf.budgetP")}</span>
        </div>
      </div>
      <div className="pf-mixh">
        <span className="k-eyebrow">{t("v2.pMix")}</span>
      </div>
      {mix.length === 0 ? (
        <p className="k-note">{t("pf.mixNone")}</p>
      ) : (
        <div className="pf-mix">
          {mix.map(([s, v]) => (
            <div key={s} className="pf-mixrow">
              <span className="trunc">{s}</span>
              <span className="pf-mixbar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (v / (total || 1)) * 100 * 2)}%` }} />
              </span>
              <b className="num">{((v / (total || 1)) * 100).toFixed(0)}%</b>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
