// Ideas (it was "Worth following"): the night's best candidates by price momentum, best first, each with one plain sentence. The screen holds the
// top 40 for everyone (red-flagged stocks are capped below them); the owner's held stocks are taken out here and 20 to 30 show.
// Read from the `ideas` screen, built by the rank Job. With no ranking yet the screen says it is being built.
import type { IdeasPayload, OwnerData } from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { shortDay } from "../../format";
import { Banner, Pane } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { ListPage } from "../_kit/ListPage";
import { OwnerGate } from "../_kit/OwnerGate";
import { useOwnerData } from "../_kit/ownerData";
import { meta } from "./meta";
import { ideaRows } from "./rows";

function Body({ d, owner }: { d: IdeasPayload; owner: OwnerData }) {
  const t = useWords();
  const lang = getLang() === "bn" ? "bn" : "en";
  const r = d.body.sections.ranking;
  if (!r || r.ranked === 0) return <Banner id="ideas" whole={false} />;
  const list = ideaRows(r, owner);
  const why = new Map(r.top.map((x) => [x.symbol, x.why[lang]]));
  return (
    <ListPage
      live
      plain
      keepOrder
      eyebrow={t("ideas.follow")}
      title={t("ideas.title")}
      sub={fill(t("ideas.funnel"), { ranked: String(r.ranked), universe: String(r.universe) })}
      top={
        <p className="k-note" data-testid="ideas-asof">
          {fill(t("ideas.asof"), {
            day: `${shortDay(r.as_of)} ${r.as_of?.slice(0, 4) ?? ""}`.trim(),
          })}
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
      reasonsOf={(s) => [why.get(s.id) ?? ""].filter(Boolean)}
      empty={t("ideas.empty")}
    />
  );
}

function Ideas() {
  const t = useWords();
  useOwnerData(); // starts beside the screen read; the rows share its answer
  return (
    <Pane<IdeasPayload>
      bare="titled"
      id="ideas"
      title={t("ideas.follow")}
      screen="ideas"
      // The ranking has no clock of its own: it is as fresh as the price day it was built from (the close).
      updatedAt={(d) => {
        const day = d.body.sections.ranking?.as_of;
        return day ? `${day}T15:30:00+05:30` : null;
      }}
      windowHours={96}
    >
      {(d) => <OwnerGate list={[]}>{(owner) => <Body d={d} owner={owner} />}</OwnerGate>}
    </Pane>
  );
}
const pane: PaneDef = { ...meta, Component: Ideas };
export default pane;
