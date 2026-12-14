// The plan card (owner only, behind the portfolio "plan" switch): what we own by asset class against the target mix.
// It draws the `mix` of the Holdings screen's one read (GET /api/portfolio/overview); the father's answer has none.
import { isBannered, type PlanMix, screenRoutes } from "@stockpilot/contract";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useFlags } from "../../panekit/Banner";
import { useRefresh } from "../../panekit/screenReading";
import { useWords } from "../../words";

const CLASSES = ["stocks", "equity_funds", "debt_funds", "gold", "foreign", "other_funds"];
const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

function Mix({ mix }: { mix: PlanMix }) {
  const t = useWords();
  const refresh = useRefresh();
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const rows = mix.rows;
  const sum = CLASSES.reduce((a, k) => a + (draft[k] ?? 0), 0);
  const save = useMutation({
    mutationFn: async () => {
      const shares: Record<string, number> = {};
      for (const k of CLASSES) if ((draft[k] ?? 0) > 0) shares[k] = (draft[k] ?? 0) / 100;
      const r = await fetch("/api/portfolio/mix", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mix: shares }),
      });
      if (!r.ok) throw new Error(String(r.status));
    },
    onSuccess: () => {
      setEdit(false);
      return refresh({ route: screenRoutes.overview });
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
      {!mix.target_set ? <p className="k-note">{t("pf.mixNoTarget")}</p> : null}
      {mix.unpriced > 0 ? (
        <p className="k-note">{fill(t("pf.unpriced"), { n: mix.unpriced })}</p>
      ) : null}
    </>
  );
}

export function Plan({ mix }: { mix: PlanMix | null }) {
  const t = useWords();
  const flags = useFlags();
  if (isBannered(flags, "portfolio", "plan") || !mix) return null;
  return (
    <section className="card pf-month" data-testid="pf-plan">
      <header className="pf-ch">
        <h2>{t("pf.planTitle")}</h2>
      </header>
      <Mix mix={mix} />
    </section>
  );
}
