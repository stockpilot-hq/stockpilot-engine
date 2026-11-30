// Worth following: the top 10 of our analysis in two groups (closest to a buy, worth watching), with the funnel on
// top: the real count of stocks analysed and the count that passed our checks (GET /api/lists, from the screen run).
// No chips, no table: the top search reaches any other stock. With no lists yet the screen says it is being built.
import { type ListsResponse, listReasons, screenRoutes } from "@stockpilot/contract";
import type { Pane as PaneDef } from "../../areas";
import { Banner, Pane } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { getLang } from "../../theme/theme";
import { useWords } from "../../words";
import { ListPage } from "../_kit/ListPage";
import type { StockView, Verdict } from "../_kit/types";
import { verdictOf } from "../watchlist/rows";

type Item = ListsResponse["lists"][number]["rows"][number];
const GROUPS = ["buy", "watch"] as const satisfies readonly Verdict[];

/** One stock of the top 10. A stock whose call is Buy sits under "closest to a buy"; the rest are worth watching. */
export function rowOf(r: Item): StockView {
  const v = verdictOf(r.call);
  return {
    id: r.symbol,
    name: r.name ?? r.symbol,
    symbol: r.symbol,
    sector: r.sector ?? "",
    exchange: r.exchange,
    verdict: v === "buy" ? "buy" : "watch",
    strength: r.call?.chance == null ? 0 : Math.round(r.call.chance * 100),
    price: r.price,
    prev: r.prev_close,
    priceOn: r.price_on,
    spark: r.spark,
    change: r.call?.change ?? null,
  };
}

function Body({ d }: { d: ListsResponse }) {
  const t = useWords();
  const lang = getLang() === "bn" ? "bn" : "en";
  const top = d.lists.find((l) => l.list === "top10")?.rows ?? [];
  if (!top.length && !d.counts) return <Banner id="worth" whole={false} />;
  const reasons = new Map(
    top.map((r) => [r.symbol, listReasons(r.reasons_json).map((x) => x[lang])]),
  );
  const rows = [...top].sort((a, b) => a.position - b.position).map(rowOf);
  return (
    <ListPage
      live
      plain
      keepOrder
      eyebrow={t("v2.follow")}
      title={t("worth.title")}
      sub={
        d.counts
          ? fill(t("worth.funnel"), {
              analysed: d.counts.analysed.toLocaleString("en-IN"),
              passed: d.counts.passed.toLocaleString("en-IN"),
              shown: String(rows.length),
            })
          : ""
      }
      rows={rows}
      chips={[]}
      groupOf={(s) => ({
        id: s.verdict,
        label: t(`worth.g.${s.verdict}`),
        sentence: t(`worth.g.${s.verdict}P`),
        cls: `r-${s.verdict}`,
      })}
      groupOrder={[...GROUPS]}
      reasonsOf={(s) => (reasons.get(s.id) ?? []).slice(0, 1)}
      empty={t("worth.empty")}
    />
  );
}

function Worth() {
  const t = useWords();
  return (
    <Pane<ListsResponse>
      bare="titled"
      id="worth"
      title={t("v2.follow")}
      route={screenRoutes.lists}
      asOf="panes.asof.list"
      updatedAt={(d) => d.lists.find((l) => l.list === "top10")?.updated_at ?? null}
      hideWhenPaused={(d) => !d.lists.some((l) => l.rows.length) && !d.counts}
      windowHours={72}
    >
      {(d) => <Body d={d} />}
    </Pane>
  );
}
const pane: PaneDef = {
  id: "worth",
  path: "/worth",
  titleKey: "shell.nav.worth",
  Component: Worth,
};
export default pane;
