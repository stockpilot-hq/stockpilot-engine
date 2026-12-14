import "../_kit/kit.css";
import "./feedback.css";
import { type FeedbackAsk, FeedbackList } from "@stockpilot/contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Pane } from "../../areas";
import { feedbackKey } from "../../panekit/keys";
import { PageHead } from "../../shell/PageHead";
import { useWords } from "../../words";
import { meta } from "./meta";

async function send<T>(
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: unknown,
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

const TONE: Record<FeedbackAsk["status"], string> = {
  received: "v-keep",
  reviewed: "v-keep",
  planned: "v-keep",
  being_built: "v-weak",
  done: "v-buy",
  not_planned: "v-sell",
};

const STEPS: FeedbackAsk["status"][] = ["received", "reviewed", "planned", "being_built", "done"];
const MAX = 2000;

/** Where an ask stands: five steps, the reached ones filled. Not planned is its own end, shown plainly. */
function Track({ status }: { status: FeedbackAsk["status"] }) {
  const t = useWords();
  const at = STEPS.indexOf(status);
  if (at < 0) return <p className="fb-np">{t("feedback.status.not_planned")}</p>;
  return (
    <ol className="fb-track" aria-label={t(`feedback.status.${status}`)}>
      {STEPS.map((x, i) => (
        <li key={x} className={i <= at ? "on" : ""} aria-current={i === at ? "step" : undefined}>
          <i />
          <span>{t(`feedback.status.${x}`)}</span>
        </li>
      ))}
    </ol>
  );
}

const when = (at: string) => at.replace("T", " ").slice(5, 16);

/** The owner's own buttons on an ask: Archive (or Restore on the Archived tab) and Delete, which asks once more before it deletes. */
function OwnerActions({
  ask,
  act,
}: {
  ask: FeedbackAsk;
  act: (path: string, method: "POST" | "DELETE") => void;
}) {
  const t = useWords();
  const [asking, setAsking] = useState(false);
  const base = `/api/feedback/${encodeURIComponent(ask.id)}`;
  if (asking)
    return (
      <div className="fb-acts fb-confirm">
        <span>{t("feedback.delete.ask")}</span>
        <button type="button" className="sk-btn fb-danger" onClick={() => act(base, "DELETE")}>
          {t("feedback.delete.yes")}
        </button>
        <button type="button" className="sk-btn" onClick={() => setAsking(false)}>
          {t("feedback.delete.no")}
        </button>
      </div>
    );
  return (
    <div className="fb-acts">
      <button
        type="button"
        className="sk-btn"
        onClick={() => act(`${base}/${ask.archived ? "restore" : "archive"}`, "POST")}
      >
        {t(ask.archived ? "feedback.restore" : "feedback.archive")}
      </button>
      <button type="button" className="sk-btn" onClick={() => setAsking(true)}>
        {t("feedback.delete")}
      </button>
    </div>
  );
}

export function FeedbackPane() {
  const t = useWords();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [tab, setTab] = useState<"all" | "archived">("all");
  const list = useQuery({
    queryKey: feedbackKey,
    queryFn: async () => FeedbackList.parse(await send("/api/feedback", "GET")),
    refetchInterval: 30_000,
  });
  const post = useMutation({
    mutationFn: (value: string) => send("/api/feedback", "POST", { text: value }),
    onSuccess: () => {
      setText("");
      return qc.invalidateQueries({ queryKey: feedbackKey });
    },
  });
  const act = useMutation({
    mutationFn: ({ path, method }: { path: string; method: "POST" | "DELETE" }) =>
      send(path, method),
    onSettled: () => qc.invalidateQueries({ queryKey: feedbackKey }),
  });
  const all = list.data?.asks ?? [];
  const asks = all.filter((a) => !a.archived);
  const archived = all.filter((a) => a.archived);
  const shown = tab === "all" ? asks : archived;
  const owner = list.data?.person === "owner";
  return (
    <section className="fb" data-pane="feedback">
      <PageHead
        eyebrow={t("feedback.title")}
        title={t("feedback.headline")}
        notes={<p>{t("feedback.intro")}</p>}
      />
      <form
        className="card fb-box"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) post.mutate(text.trim());
        }}
      >
        <label className="sr" htmlFor="fb-text">
          {t("feedback.prompt")}
        </label>
        <textarea
          id="fb-text"
          rows={4}
          maxLength={MAX}
          value={text}
          placeholder={t("feedback.prompt")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim())
              post.mutate(text.trim());
          }}
        />
        <div className="fb-send">
          <span className="k-note">{t("feedback.hint")}</span>
          <span className="k-note num">
            {text.length}/{MAX}
          </span>
          <button
            type="submit"
            data-write
            className="sk-btn sk-tonal"
            disabled={!text.trim() || post.isPending}
          >
            {post.isPending ? t("feedback.sending") : t("feedback.send")}
          </button>
        </div>
        {post.isSuccess && (
          <output className="fb-ok k-in" data-testid="received">
            {t("feedback.status.received")}
          </output>
        )}
        {post.isError && <p role="alert">{t("feedback.notSent")}</p>}
      </form>
      <div className="k-bar fb-bar">
        <h2>
          {t("feedback.asked")} <span className="num">{asks.length}</span>
        </h2>
        <div className="k-chips" role="toolbar" aria-label={t("feedback.asked")}>
          {(["all", "archived"] as const).map((k) => (
            <button
              key={k}
              type="button"
              className="k-chipbtn"
              aria-pressed={tab === k}
              onClick={() => setTab(k)}
            >
              {t(`feedback.f.${k}`)}
              <span className="num">{k === "all" ? asks.length : archived.length}</span>
            </button>
          ))}
        </div>
      </div>
      {list.isError && <p role="alert">{t("feedback.failed")}</p>}
      {list.data && shown.length === 0 && (
        <p className="k-note">{t(tab === "all" ? "feedback.none" : "feedback.noneArchived")}</p>
      )}
      <ul className="fb-list">
        {shown.map((a, i) => (
          <li
            key={a.id}
            className="card fb-ask k-up"
            data-status={a.status}
            style={{ "--i": i } as React.CSSProperties}
          >
            <p className="fb-meta">
              <span className={`chip ${TONE[a.status]}`} data-testid="status">
                {t(`feedback.status.${a.status}`)}
              </span>
              <span className="k-note num">{when(a.created_at)}</span>
              <span className="k-note fb-job" data-testid="job">
                {t("feedback.job")} {a.job ? `#${a.job}` : t("feedback.noJob")}
              </span>
            </p>
            <p className="fb-said">{a.text}</p>
            {a.understanding && (
              <p className="fb-und">
                <b>{t("feedback.understood")}:</b> {a.understanding}
              </p>
            )}
            <Track status={a.status} />
            {owner ? (
              <OwnerActions ask={a} act={(path, method) => act.mutate({ path, method })} />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

const pane: Pane = { ...meta, Component: FeedbackPane };
export default pane;
