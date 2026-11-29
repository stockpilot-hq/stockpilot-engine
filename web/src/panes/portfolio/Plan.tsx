// The plan card (owner only, behind the portfolio "plan" switch): this month's budget and money left, and what we own
// by asset class against the target mix. All from GET /api/portfolio/plan. The father gets a 403 there and sees nothing.
import { isBannered, PlanResponse, screenRoutes } from "@stockpilot/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { money } from "../../format";
import { useFlags } from "../../panekit/Banner";
import { useWords } from "../../words";

const CLASSES = ["stocks", "equity_funds", "debt_funds", "gold", "foreign", "other_funds"];
const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

function Mix({ plan }: { plan: PlanResponse }) {
  const t = useWords();
  const qc = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const rows = plan.mix.rows;
  const sum = CLASSES.reduce((a, k) => a + (draft[k] ?? 0), 0);
  const save = useMutation({
    mutationFn: async () => {
      const mix: Record<string, number> = {};
      for (const k of CLASSES) if ((draft[k] ?? 0) > 0) mix[k] = (draft[k] ?? 0) / 100;
      const r = await fetch("/api/portfolio/mix", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mix }),
      });
      if (!r.ok) throw new Error(String(r.status));
    },
    onSuccess: () => {
      setEdit(false);
      return qc.invalidateQueries({ queryKey: ["pane", screenRoutes.plan.path] });
    },
  });
  return (
    <>
      <div className="pf-mixh">
        <span className="k-eyebrow">{t("pf.mixTarget")}</span>
        <button
          type="button"
          className="k-link"
          onClick={() => {
            setDraft(
              Object.fromEntries(
                CLASSES.map((k) => [
                  k,
                  Math.round((rows.find((r) => r.class === k)?.target ?? 0) * 100),
                ]),
              ),
            );
            setEdit(!edit);
          }}
        >
          {t("pf.editMix")}
        </button>
      </div>
      {edit ? (
        <div className="pf-mixedit k-in">
          {CLASSES.map((k) => (
            <label key={k} className="pf-slider">
              <span>{t(`pf.class.${k}`)}</span>
              <input
                type="range"
                min={0}
                max={100}
                value={draft[k] ?? 0}
                onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })}
              />
              <b className="num">{draft[k] ?? 0}%</b>
            </label>
          ))}
          <p className="k-note">
            {fill(t("pf.mixSum"), { n: sum })}{" "}
            <button
              type="button"
              data-write
              className="sk-btn sk-tonal"
              disabled={sum !== 100 || save.isPending}
              onClick={() => save.mutate()}
            >
              {t("pf.save")}
            </button>
          </p>
          {save.isError ? <p className="k-note">{t("pf.mixFail")}</p> : null}
        </div>
      ) : rows.length === 0 ? (
        <p className="k-note">{t("pf.mixNoValue")}</p>
      ) : (
        <div className="pf-mix">
          {rows.map((r) => (
            <div key={r.class} className="pf-mixrow">
              <span className="trunc">{t(`pf.class.${r.class}`)}</span>
              <span className="pf-mixbar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, r.share * 100)}%` }} />
                {r.target === null ? null : (
                  <em style={{ left: `${Math.min(100, r.target * 100)}%` }} />
                )}
              </span>
              <b className="num">
                {(r.share * 100).toFixed(0)}%
                {r.target === null ? "" : ` / ${(r.target * 100).toFixed(0)}%`}
              </b>
            </div>
          ))}
        </div>
      )}
      {!plan.mix.target_set ? <p className="k-note">{t("pf.mixNoTarget")}</p> : null}
      {plan.mix.unpriced > 0 ? (
        <p className="k-note">{fill(t("pf.unpriced"), { n: plan.mix.unpriced })}</p>
      ) : null}
    </>
  );
}

export function Plan() {
  const t = useWords();
  const flags = useFlags();
  const off = isBannered(flags, "portfolio", "plan");
  const q = useQuery({
    queryKey: ["pane", screenRoutes.plan.path],
    queryFn: async () => {
      const r = await fetch(screenRoutes.plan.path);
      if (!r.ok) throw new Error(String(r.status));
      return PlanResponse.parse(await r.json());
    },
    enabled: !off,
    retry: false,
    staleTime: 15_000,
  });
  if (off || !q.data) return null;
  const p = q.data;
  return (
    <section className="card pf-month" data-testid="pf-plan">
      <header className="pf-ch">
        <h2>{t("pf.planTitle")}</h2>
      </header>
      <div className="pf-money">
        <div>
          <span className="k-eyebrow">{t("v2.tLeft")}</span>
          {p.left === null || p.budget === null ? (
            <span className="k-note">{t("pf.noBudget")}</span>
          ) : (
            <>
              <b className="pf-big num">{money(Math.round(p.left), 0)}</b>
              <span className="k-bar-h gain" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (p.left / (p.budget || 1)) * 100)}%` }} />
              </span>
              <span className="k-note">
                {fill(t("v3.spentOf"), { a: money(p.spent, 0), b: money(p.budget, 0) })}
              </span>
            </>
          )}
        </div>
        <div>
          <span className="k-eyebrow">{t("v2.setBudget")}</span>
          {p.budget === null ? (
            <span className="k-note">{t("pf.noBudget")}</span>
          ) : (
            <b className="pf-big num">{money(p.budget, 0)}</b>
          )}
          <span className="k-note">{t("pf.budgetP")}</span>
        </div>
      </div>
      <Mix plan={p} />
    </section>
  );
}
