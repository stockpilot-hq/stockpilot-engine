// Ideas (it was "Worth following"): the Forecast's best stocks the owner does not hold, best first, each with one plain sentence. The screen holds the
// top 60 for everyone (SME and surveillance-listed stocks already out); the owner's held stocks are taken out here and 25 show, a watchlist stock marked.
// Read from the `ideas` screen, built by the Forecast Job. With no ranking yet the screen says it is being built.
import { type IdeasPayload, ideasFor, type OwnerData } from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { Banner, Pane } from "../../panekit";
import { getLang } from "../../theme/theme";
import { useT, v } from "../../words";
import { ListPage } from "../_kit/ListPage";
import { OwnerGate } from "../_kit/OwnerGate";
import { useOwnerData } from "../_kit/ownerData";
import { listRow } from "../_kit/rowof";
import { stockDetail } from "../stock";
import { meta } from "./meta";

function Body({ d, owner }: { d: IdeasPayload; owner: OwnerData }) {
  const t = useT();
  const lang = getLang() === "bn" ? "bn" : "en";
  const r = d.body.sections.ranking;
  if (!r || r.ranked === 0) return <Banner id="ideas" whole={false} />;
  const shown = ideasFor(r.top, owner);
  const list = shown.map((idea, i) => listRow({ kind: "idea", idea, place: i + 1, asOf: r.as_of }));
  const line = new Map(
    shown.map((x) => [
      x.symbol,
      x.watched ? `${t("ideas.watching")} · ${x.why[lang]}` : x.why[lang],
    ]),
  );
  return (
    <ListPage
      detail={stockDetail}
      live
      plain
      keepOrder
      eyebrow={t("ideas.follow")}
      title={t("ideas.title")}
      sub={t("ideas.funnel", { ranked: v.count(r.ranked), universe: v.count(r.universe) })}
      banners={
        <p className="k-note" data-testid="ideas-asof">
          {t("ideas.asof", { day: v.day(r.as_of ?? "", { year: true }) })}
        </p>
      }
      rows={list}
      chips={[]}
      groupOf={() => ({
        id: "rank",
        label: t("ideas.g.rank"),
        sentence: t("ideas.g.rankP"),
        cls: "r-watch",
      })}
      groupOrder={["rank"]}
      lineOf={(s) => line.get(s.id) ?? null}
      empty={t("ideas.empty")}
    />
  );
}

function Ideas() {
  const t = useT();
  useOwnerData(); // starts beside the screen read; the rows share its answer
  return (
    <Pane<IdeasPayload>
      bare="titled"
      id="ideas"
      title={t("ideas.follow")}
      screen="ideas"
      // The ranking has no clock of its own: it is as fresh as the price day it was built from (the close).
      updatedAt={(d) => d.body.sections.ranking?.as_of}
      windowHours={96}
    >
      {(d) => <OwnerGate>{(owner) => <Body d={d} owner={owner} />}</OwnerGate>}
    </Pane>
  );
}
const pane: PaneDef = { ...meta, Component: Ideas };
export default pane;
