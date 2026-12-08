// What moved since the call before: verdict, chance, the two levels, in the call's own horizon.
import { type CallLine, pickCall, type StockChart as StockChartBody } from "@stockpilot/contract";
import { money, pct, shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { useWords } from "../../words";
import { verdictOf } from "../_kit/stockbits";
import { Sec } from "../_kit/ui";
import { atClose, Section } from "./Section";
import { useShownCall } from "./useShownCall";

export function changesOf(calls: CallLine[]) {
  const cur = pickCall(calls);
  if (!cur) return null;
  const prev = calls
    .filter((c) => c.horizon_days === cur.horizon_days && c.made_on < cur.made_on)
    .sort((a, b) => (a.made_on < b.made_on ? 1 : -1))[0];
  return { cur, prev: prev ?? null };
}

function ChangedBody({
  symbol,
  calls,
  chart,
}: {
  symbol: string;
  calls: CallLine[];
  chart: StockChartBody | undefined;
}) {
  const t = useWords();
  const rule = useShownCall(symbol);
  const ch = changesOf(calls);
  if (!ch || ch.cur.chance === null)
    return <p className="pane-state empty">{t("stock.chg.none")}</p>;
  const { cur, prev } = ch;
  if (!prev)
    return <p className="note">{t("stock.chg.first").replace("{day}", shortDay(cur.made_on))}</p>;
  const word = (verdict: string) => {
    const v = verdictOf(verdict);
    return v ? t(`stock.verdict.${v}`) : t("stock.nv.title"); // a day with no view says so, never "Watch"
  };
  // The word the row and the pane show: a portfolio rule's word replaces today's call word.
  const nowWord = word(rule?.why && rule.word ? rule.word : cur.verdict);
  const p = (x: number | null) => (x === null ? 0 : Math.round(x * 100));
  const lines: string[] = [];
  if (cur.verdict !== prev.verdict)
    lines.push(t("stock.chg.verdict").replace("{a}", word(prev.verdict)).replace("{b}", nowWord));
  else
    lines.push(
      t("stock.chg.same")
        .replace("{v}", nowWord)
        .replace("{p}", String(p(cur.chance))),
    );
  if (p(cur.chance) !== p(prev.chance))
    lines.push(
      t("stock.chg.chance")
        .replace("{a}", String(p(prev.chance)))
        .replace("{b}", String(p(cur.chance))),
    );
  const lv = (k: "could_rise_to" | "sell_at_once_at", key: string) => {
    const a = prev[k];
    const b = cur[k];
    if (a !== null && b !== null && Math.round(a) !== Math.round(b))
      lines.push(t(key).replace("{a}", money(a, 0)).replace("{b}", money(b, 0)));
  };
  lv("could_rise_to", "stock.chg.rise");
  lv("sell_at_once_at", "stock.chg.fall");
  const at = chart?.d.indexOf(prev.made_on) ?? -1;
  const idx = at >= 0 ? at : (chart?.d.findIndex((d) => d >= prev.made_on) ?? -1);
  const was = idx >= 0 ? chart?.c[idx] : undefined;
  const now = chart?.c[chart.c.length - 1];
  if (was && now)
    lines.push(
      t("stock.chg.price")
        .replace("{day}", shortDay(prev.made_on))
        .replace("{p}", pct(((now - was) / was) * 100)),
    );
  return (
    <div data-testid="stock-changed">
      <p className="note">{t("stock.chg.since").replace("{day}", shortDay(prev.made_on))}</p>
      <ul className="k-ul">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

export function ChangedSection({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Bannered screen="stock" section="changed" quiet>
      <Sec icon="call" title={t("stock.changedH")}>
        <Section
          bare
          id="stock-changed"
          title={t("stock.changedH")}
          symbol={symbol}
          updatedAt={(e) => {
            const c = pickCall(e?.calls ?? []);
            return c ? atClose(c.made_on) : null;
          }}
          windowHours={48}
        >
          {(e) => <ChangedBody symbol={symbol} calls={e?.calls ?? []} chart={e?.chart} />}
        </Section>
      </Sec>
    </Bannered>
  );
}
