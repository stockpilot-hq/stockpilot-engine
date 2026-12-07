// The Limits card: today's KV and D1 use against the free daily limits, the time to the reset and today's model calls.
import type { AdminLimits } from "@stockpilot/contract";
import { useWords } from "../../words";

const METERS = ["kv_reads", "kv_writes", "d1_rows_read", "d1_rows_written"] as const;
const n = (v: number) => v.toLocaleString("en-IN");

export function Limits({ limits }: { limits: AdminLimits | undefined }) {
  const t = useWords();
  if (!limits) return null;
  const left = limits.resets_in_minutes;
  const reset =
    left >= 60
      ? t("console.lim.hm")
          .replace("{h}", String(Math.floor(left / 60)))
          .replace("{m}", String(left % 60))
      : t("console.lim.min").replace("{m}", String(left));
  return (
    <section className="ad-sec" data-testid="admin-limits">
      <h2 className="ad-h">
        {t("console.limits")} <span className="k-note">{t("console.limitsNote")}</span>
      </h2>
      <div className="card ad-limits">
        <dl>
          {limits.available ? (
            METERS.map((k) => {
              const m = limits[k];
              return m ? (
                <div key={k} className={m.used >= 0.9 * m.limit ? "near" : undefined}>
                  <dt>{t(`console.lim.${k}`)}</dt>
                  <dd className="num">
                    {t("console.lim.of").replace("{a}", n(m.used)).replace("{b}", n(m.limit))}
                  </dd>
                </div>
              ) : null;
            })
          ) : (
            <p className="k-note">{t("console.lim.none")}</p>
          )}
          <div>
            <dt>{t("console.lim.reset")}</dt>
            <dd className="num">{reset}</dd>
          </div>
          <div>
            <dt>{t("console.lim.model")}</dt>
            <dd className="num">{n(limits.model_calls)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
