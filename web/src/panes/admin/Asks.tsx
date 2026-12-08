// The asks being worked on: the owners' feedback as a board that follows each ask's GitHub ticket.
import type { AdminTicket, FeedbackAsk } from "@stockpilot/contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { stamp } from "../../format";
import { useWords } from "../../words";
import { watch } from "../_kit/watch";
import { call } from "./useAdmin";

/** Where an ask's ticket lives (the same repo the API's ticket follower reads). */
const TICKET_REPO = "stockpilot-hq/stockpilot";

const COLS = [
  { id: "new", st: ["received"] },
  { id: "planned", st: ["reviewed", "planned"] },
  { id: "building", st: ["being_built"] },
  { id: "done", st: ["done"] },
] as const;

/** An ask on the board. New ones carry the owner's review: what we understood, Plan or Not planned. */
function TicketChips({ tk }: { tk: AdminTicket }) {
  const t = useWords();
  return (
    <p className="ad-tk" data-testid="admin-ticket">
      <span className="k-note">{tk.title}</span>
      {tk.state === "closed" ? <span className="ad-chip">{t("console.tk.closed")}</span> : null}
      {tk.pr ? (
        <>
          <a className="ad-chip" href={tk.pr.url} target="_blank" rel="noreferrer">
            #{tk.pr.number} · {t(`console.pr.${tk.pr.state}`)}
          </a>
          {tk.pr.state === "open" ? (
            <span className={`ad-chip chk-${tk.pr.checks}`}>
              {t(`console.chk.${tk.pr.checks}`)}
            </span>
          ) : null}
        </>
      ) : null}
    </p>
  );
}

function AskCard({
  a,
  owner,
  i,
  tk,
}: {
  a: FeedbackAsk;
  owner: boolean;
  i: number;
  tk?: AdminTicket;
}) {
  const t = useWords();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [u, setU] = useState(a.understanding ?? "");
  const save = useMutation({
    mutationFn: (decision: "reviewed" | "not_planned") =>
      call(`/api/feedback/${a.id}/review`, "POST", { understanding: u, decision }),
    onSuccess: () => {
      watch.say(t("console.reviewed"));
      return qc.invalidateQueries({ queryKey: ["feedback"] });
    },
    onError: (e) => watch.say(String((e as Error).message)),
  });
  const tidy = useMutation({
    mutationFn: (how: "archive" | "restore" | "delete") =>
      how === "delete"
        ? call(`/api/feedback/${a.id}`, "DELETE")
        : call(`/api/feedback/${a.id}/${how}`, "POST"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["feedback"] }),
    onError: (e) => watch.say(String((e as Error).message)),
  });
  return (
    <li className="ad-ask k-up k-lift" style={{ "--i": i } as React.CSSProperties}>
      <p className="ad-ask-t">{a.text}</p>
      {a.understanding ? <p className="k-note">↳ {a.understanding}</p> : null}
      {tk ? <TicketChips tk={tk} /> : null}
      <footer>
        <span className="k-note num">{stamp(a.created_at)}</span>
        {a.job ? (
          <a
            className="ad-ticket num"
            href={`https://github.com/${TICKET_REPO}/issues/${a.job}`}
            target="_blank"
            rel="noreferrer"
          >
            #{a.job}
          </a>
        ) : null}
        {owner && a.status === "received" && !open ? (
          <button type="button" className="k-link" onClick={() => setOpen(true)}>
            {t("console.review")}
          </button>
        ) : null}
        {owner ? (
          <button
            type="button"
            className="k-link"
            disabled={tidy.isPending}
            onClick={() => tidy.mutate(a.archived ? "restore" : "archive")}
          >
            {t(a.archived ? "console.restore" : "console.archive")}
          </button>
        ) : null}
        {owner && !confirming ? (
          <button type="button" className="k-link" onClick={() => setConfirming(true)}>
            {t("console.delete")}
          </button>
        ) : null}
      </footer>
      {confirming ? (
        <div className="ad-review k-in" role="alertdialog" aria-label={t("console.deleteAsk")}>
          <p className="k-note">{t("console.deleteAsk")}</p>
          <div className="ad-acts">
            <button
              type="button"
              className="sk-btn sk-tonal"
              disabled={tidy.isPending}
              onClick={() => tidy.mutate("delete")}
            >
              {t("console.deleteSure")}
            </button>
            <button type="button" className="sk-btn" onClick={() => setConfirming(false)}>
              {t("console.cancel")}
            </button>
          </div>
        </div>
      ) : null}
      {open ? (
        <div className="ad-review k-in">
          <label className="sr" htmlFor={`u-${a.id}`}>
            {t("feedback.understanding")}
          </label>
          <textarea
            id={`u-${a.id}`}
            rows={2}
            value={u}
            placeholder={t("feedback.understanding")}
            onChange={(e) => setU(e.target.value)}
          />
          <div className="ad-acts">
            <button
              type="button"
              className="sk-btn sk-tonal"
              disabled={!u.trim() || save.isPending}
              onClick={() => save.mutate("reviewed")}
            >
              {t("console.plan")}
            </button>
            <button
              type="button"
              className="sk-btn"
              disabled={!u.trim() || save.isPending}
              onClick={() => save.mutate("not_planned")}
            >
              {t("feedback.status.not_planned")}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function Board({
  asks,
  owner,
  tickets,
}: {
  asks: FeedbackAsk[];
  owner: boolean;
  tickets: AdminTicket[];
}) {
  const t = useWords();
  const [tab, setTab] = useState<"all" | "archived">("all");
  const kept = asks.filter((a) => !a.archived);
  const archived = asks.filter((a) => a.archived);
  const dropped = kept.filter((a) => a.status === "not_planned").length;
  return (
    <section className="ad-sec">
      <h2 className="ad-h">
        {t("console.asks")}
        {dropped ? (
          <span className="k-note">
            {" "}
            · {dropped} {t("feedback.status.not_planned").toLowerCase()}
          </span>
        ) : null}
      </h2>
      <div className="k-chips" role="tablist">
        {(["all", "archived"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            className="k-chipbtn"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
          >
            {t(`console.tab.${k}`)}{" "}
            <span className="num">{(k === "all" ? kept : archived).length}</span>
          </button>
        ))}
      </div>
      {tab === "archived" ? (
        <ul data-testid="admin-archived">
          {archived.map((a, i) => (
            <AskCard key={a.id} a={a} owner={owner} i={i} />
          ))}
          {archived.length === 0 ? <li className="ad-empty">{t("console.noneArchived")}</li> : null}
        </ul>
      ) : (
        <div className="ad-board" data-testid="admin-board">
          {COLS.map((c) => {
            const list = kept.filter((a) => (c.st as readonly string[]).includes(a.status));
            return (
              <section key={c.id} className={`ad-col c-${c.id}`}>
                <h3>
                  {t(`console.col.${c.id}`)} <span className="num">{list.length}</span>
                </h3>
                <ul>
                  {list.map((a, i) => (
                    <AskCard
                      key={a.id}
                      a={a}
                      owner={owner}
                      i={i}
                      tk={a.job ? tickets.find((x) => x.ticket === a.job) : undefined}
                    />
                  ))}
                  {list.length === 0 ? <li className="ad-empty">–</li> : null}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
