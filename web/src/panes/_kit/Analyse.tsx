// Analyse on the stock pane: one button that starts the Analyse run for this stock (the Worker dispatches it at once), a bar that
// fills over the usual time while it works, and the answer in the reader's language (English and Bengali come from one answer).
// The answer comes from the stock's Analyse overlay only (ADR 0023): the pane reads no database row for it. The Worker keeps
// no run record, so the bar ends when an overlay stored after the press arrives (or after a while).
import {
  AnalyseOverlay,
  AnalyseRunResponse,
  analyseOverlayName,
  analyseRunPath,
} from "@stockpilot/contract";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { shortDay } from "../../format";
import { useOverlay } from "../../panekit/overlay";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";

const USUAL_SECONDS = 240;
const POLL_MS = 5000;
/** A run that stores nothing in this long has failed: the bar stops and the button is back (Admin shows the Job's failure). */
const GIVE_UP_MS = 15 * 60_000;
/** This device's clock may run a little behind the Worker's: an answer stored this close before the press still counts. */
const CLOCK_SLACK_MS = 60_000;

function Answer({ c }: { c: AnalyseOverlay }) {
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

export function Analyse({ symbol }: { symbol: string }) {
  const t = useWords();
  const qc = useQueryClient();
  // The stock's own overlay: `undefined` while it is read, `null` when no run has written one yet (the button then offers a first read).
  const overlayName = analyseOverlayName(symbol);
  const call = useOverlay(overlayName, AnalyseOverlay) ?? null;
  const [started, setStarted] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const answered =
    started !== null && call !== null && Date.parse(call.stored_at) >= started - CLOCK_SLACK_MS;
  const gaveUp = started !== null && now - started > GIVE_UP_MS;
  const pending = started !== null && !answered && !gaveUp;
  useEffect(() => {
    if (answered || gaveUp) setStarted(null);
  }, [answered, gaveUp]);
  useEffect(() => {
    if (!pending) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(
      () => qc.invalidateQueries({ queryKey: ["overlay", overlayName] }),
      POLL_MS,
    );
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pending, qc, overlayName]);
  const press = async () => {
    setError(null);
    setStarted(Date.now());
    setNow(Date.now());
    try {
      const res = await fetch(analyseRunPath(symbol), { method: "POST" });
      const got = AnalyseRunResponse.parse(await res.json());
      if (!res.ok || got.state === "failed") throw new Error(got.error ?? String(res.status));
    } catch (e) {
      setStarted(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const p = Math.min(0.95, (now - (started ?? now)) / 1000 / USUAL_SECONDS);
  const left = Math.max(1, Math.ceil((USUAL_SECONDS * (1 - p)) / 60));
  return (
    <div className="k-analyse" data-pane="stock-analyse" data-testid="stock-analyse-body">
      {call ? <Answer c={call} /> : null}
      <div className="k-bar">
        <button type="button" className="sk-btn sk-tonal" disabled={pending} onClick={press}>
          {pending ? t("v3.analysing") : call ? t("v3.analyseAgain") : t("v3.analyse")}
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
              .replace("{u}", `${Math.max(1, Math.round(USUAL_SECONDS / 60))} min`)}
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
