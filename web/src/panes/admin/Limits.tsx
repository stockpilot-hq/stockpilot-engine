// The Limits card: today's KV and D1 use against the free daily limits, the time to the reset and today's model calls.
import type { AdminLimits } from "@stockpilot/contract";
import { useT, v } from "../../words";

const METERS = ["kv_reads", "kv_writes", "d1_rows_read", "d1_rows_written"] as const;

export function Limits({ limits }: { limits: AdminLimits | undefined }) {
  const t = useT();
  if (!limits) return null;
  const left = limits.resets_in_minutes;
  const reset =
    left >= 60
      ? t("console.lim.hm", { h: v.count(Math.floor(left / 60)), m: v.count(left % 60) })
      : t("console.lim.min", { m: v.count(left) });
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
                    {t("console.lim.of", { a: v.count(m.used), b: v.count(m.limit) })}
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
            <dd className="num">{t("fig.count", { v: v.count(limits.model_calls) })}</dd>
          </div>
        </dl>
        {limits.kv_writes_by_kind.length > 0 && (
          <div className="ad-kinds">
            <h3 className="k-note">{t("console.lim.kinds")}</h3>
            <ul>
              {limits.kv_writes_by_kind.map((k) => (
                <li key={k.kind} data-testid="admin-kv-kind">
                  <span>{t(`console.kind.${k.kind}`)}</span>
                  <span className="num">
                    {t("fig.count", { v: v.count(k.used) })} (
                    {Math.round((100 * k.used) / limits.kv_writes.limit)}%)
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
