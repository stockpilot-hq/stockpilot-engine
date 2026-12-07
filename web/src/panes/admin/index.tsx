// Admin: the console both owners open. Glance: what needs you and one card per registry Job with Try again.
// Details: page errors and usage. Each tab is its own file; useAdmin holds every read.
import "./admin.css";
import { useState } from "react";
import type { Pane as PaneDef } from "../../areas";
import { clock } from "../../format";
import { useWords } from "../../words";
import { Toast } from "../_kit/Toast";
import { Seg } from "../_kit/ui";
import { Details } from "./Details";
import { Glance } from "./Glance";
import { meta } from "./meta";
import { useAdmin } from "./useAdmin";

function AdminPane() {
  const t = useWords();
  const a = useAdmin();
  const [view, setView] = useState<"glance" | "details">("glance");
  const d = a.overview.data;
  return (
    <section className="admin">
      <header className="ad-head">
        <div>
          <p className="k-eyebrow">{t("shell.nav.admin")}</p>
          <h1>{t("admin.headline")}</h1>
          {d ? <p className="k-note">{t("console.updated").replace("{t}", clock(d.at))}</p> : null}
        </div>
      </header>
      <div className="ad-view">
        <Seg
          label={t("console.view")}
          value={view}
          onChange={setView}
          options={[
            { id: "glance", label: t("console.glance") },
            { id: "details", label: t("console.details") },
          ]}
        />
      </div>
      {a.overview.isError ? (
        <div role="alert" className="pane-state failed" data-testid="admin-failed">
          <p>{t("panes.failed")}</p>
          <button type="button" className="sk-btn" onClick={() => a.overview.refetch()}>
            {t("panes.retry")}
          </button>
        </div>
      ) : null}
      {!d && !a.overview.isError ? <span className="k-skel ad-skel" /> : null}
      {d && view === "glance" ? (
        <Glance
          d={d}
          asks={a.asks.data}
          tickets={a.tickets.data}
          state={a.state.data}
          limits={a.limits.data}
          again={a.again}
        />
      ) : null}
      {d && view === "details" ? <Details d={d} monitor={a.monitor.data} /> : null}
      <Toast />
    </section>
  );
}

const pane: PaneDef = { ...meta, Component: AdminPane };
export default pane;
