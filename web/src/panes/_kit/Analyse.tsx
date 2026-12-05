// Analyse on the stock pane: one button that starts the Analyse run for this stock (the Worker dispatches it at once), a bar that
// knows the usual time while it works, and the stored answer in the reader's language (English and Bengali come from one answer).
import {
  AnalyseOverlay,
  type AnalyseResponse,
  AnalyseRunResponse,
  analyseOverlayName,
  routePath,
  screenRoutes,
} from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { shortDay } from "../../format";
import { Pane } from "../../panekit";
import { useOverlay } from "../../panekit/overlay";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";

const USUAL_SECONDS = 240;
const POLL_MS = 5000;
const WORKING = new Set(["queued", "running", "dispatched"]);

type Stored = NonNullable<AnalyseResponse["call"]>;

function Answer({ c }: { c: Stored }) {
  const t = useWords();
  const bn = getLang() === "bn";
  const pick = (p: { text_en: string; text_bn: string }) => (bn ? p.text_bn : p.text_en);
  const summary = bn ? c.summary_bn : c.summary_en;
  return (
    <div className="k-call" data-testid="stock-analyse-call">
      <p>
        <span
          className={`chip v-${c.call === "buy" ? "buy" : c.call === "avoid" ? "sell" : "watch"}`}
        >
          {t(`v3.analyseCall.${c.call}`)}
        </span>{" "}
        <b className="num">{Math.round(c.chance_pct)}%</b> <span>{t("stock.chanceCap")}</span>
      </p>
      {summary ? <p data-testid="stock-analyse-summary">{summary}</p> : null}
      {c.source === "code" ? <p className="k-note">{t("v3.analyseCode")}</p> : null}
      {c.reasons.length ? (
        <>
          <p className="k-note">{t("v3.analyseWhy")}</p>
          <ul className="k-ul">
            {c.reasons.map((r) => (
              <li key={r.text_en}>{pick(r)}</li>
            ))}
          </ul>
        </>
      ) : null}
      {c.risks.length ? (
        <>
          <p className="k-note">{t("v3.analyseRisks")}</p>
          <ul className="k-ul">
            {c.risks.map((r) => (
              <li key={r.text_en}>{pick(r)}</li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="note" data-testid="stock-analyse-asof">
        {t("v3.analyseDay").replace("{day}", shortDay(c.day))}
      </p>
    </div>
  );
}

function Body({ symbol, d: read }: { symbol: string; d: AnalyseResponse }) {
  const t = useWords();
  const qc = useQueryClient();
  // The run's own answer, laid over the read as soon as it ends; an older day never replaces a newer stored answer.
  const overlayName = analyseOverlayName(symbol);
  const overlay = useOverlay(overlayName, AnalyseOverlay);
  const d: AnalyseResponse =
    overlay && (!read.call || overlay.day >= read.call.day) ? { ...read, call: overlay } : read;
  const path = routePath(screenRoutes.stockAnalyse, { symbol });
  const [started, setStarted] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const state = d.job?.state;
  const working = started !== null && !(state === "done" || state === "failed");
  const pending = working || (state !== undefined && WORKING.has(state));
  const usual = d.expected_seconds ?? USUAL_SECONDS;
  // A run that ended ends the wait; the answer it stored is already in this read.
  useEffect(() => {
    if (started !== null && (state === "done" || state === "failed")) setStarted(null);
  }, [started, state]);
  useEffect(() => {
    if (!pending) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => {
      qc.invalidateQueries({ queryKey: ["pane", path] });
      qc.invalidateQueries({ queryKey: ["overlay", overlayName] });
    }, POLL_MS);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pending, qc, path, overlayName]);
  const press = async () => {
    setError(null);
    setStarted(Date.now());
    setNow(Date.now());
    try {
      const res = await fetch(`${routePath(screenRoutes.stockAnalyse, { symbol })}/run`, {
        method: "POST",
      });
      const got = AnalyseRunResponse.parse(await res.json());
      if (!res.ok || got.state === "failed") throw new Error(got.error ?? String(res.status));
      qc.invalidateQueries({ queryKey: ["pane", path] });
    } catch (e) {
      setStarted(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const p = Math.min(0.95, (now - (started ?? now)) / 1000 / usual);
  const left = Math.max(1, Math.ceil((usual * (1 - p)) / 60));
  return (
    <div className="k-analyse" data-testid="stock-analyse-body">
      {d.call ? <Answer c={d.call} /> : null}
      <div className="k-bar">
        <button type="button" className="sk-btn sk-tonal" disabled={pending} onClick={press}>
          {pending ? t("v3.analysing") : d.call ? t("v3.analyseAgain") : t("v3.analyse")}
        </button>
      </div>
      {pending ? (
        <>
          <span
            className="k-bar-h"
            role="progressbar"
            aria-valuenow={Math.round(p * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${t("v3.analysing")} ${symbol}`}
          >
            <i style={{ width: `${p * 100}%`, transition: "none" }} />
          </span>
          <p className="k-note">
            {t("v3.analyseLeft")
              .replace("{m}", String(left))
              .replace("{u}", `${Math.max(1, Math.round(usual / 60))} min`)}
          </p>
        </>
      ) : null}
      {error ? (
        <p className="pane-state failed" role="alert">
          {t("v3.analyseFailed").replace("{e}", error)}
        </p>
      ) : null}
      <p className="k-note">{t("v3.analyseNote")}</p>
    </div>
  );
}

export function Analyse({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Pane<AnalyseResponse>
      bare
      id="stock-analyse"
      title={t("v3.analyseH")}
      route={screenRoutes.stockAnalyse}
      params={{ symbol }}
      // No answer yet: there is nothing old to flag, so the section is as fresh as the page.
      updatedAt={(d) => d.call?.stored_at ?? new Date().toISOString()}
      windowHours={24 * 30}
    >
      {(d) => <Body symbol={symbol} d={d} />}
    </Pane>
  );
}
