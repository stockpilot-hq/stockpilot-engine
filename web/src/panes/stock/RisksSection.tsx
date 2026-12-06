// The risks: the plain-English red flags (the rank Job's `flags`) that hold this stock's rank down. Absent, title and all, while it has none.
import type { StockEntry } from "@stockpilot/contract";
import { shortDay } from "../../format";
import { Bannered } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { Section } from "./Section";
import { useStockEntry } from "./useStockEntry";

const dayYear = (day: string) => `${shortDay(day)} ${day.slice(0, 4)}`;

/** True when the stock carries a red flag. */
export const hasRisks = (e: StockEntry | undefined) => Boolean(e?.rank?.flags.length);

function Risks({ symbol }: { symbol: string }) {
  const t = useWords();
  if (!hasRisks(useStockEntry(symbol))) return null;
  return (
    <Sec icon="call" title={t("stock.risksH")} sub={t("stock.risksP")}>
      <Section
        bare
        id="stock-risks"
        title={t("stock.risksH")}
        symbol={symbol}
        updatedAt={(e) => (e?.rank ? `${e.rank.as_of}T15:30:00+05:30` : null)}
        windowHours={72}
      >
        {(e) =>
          e?.rank && hasRisks(e) ? (
            <div data-testid="stock-risks">
              <ul>
                {e.rank.flags.map((f) => (
                  <li key={f}>{t(`stock.risk.${f}`)}</li>
                ))}
              </ul>
              <p className="note">{fill(t("stock.n.asOf"), { day: dayYear(e.rank.as_of) })}</p>
            </div>
          ) : null
        }
      </Section>
    </Sec>
  );
}

export function RisksSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="risks" quiet>
      <Risks symbol={symbol} />
    </Bannered>
  );
}
