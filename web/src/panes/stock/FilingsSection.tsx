// The stock's own announcements to the exchange, newest first (the events Job's `filings` Part). Absent while there are none.
import { plainText } from "../../format";
import { Bannered } from "../../panekit";
import { useT, v } from "../../words";
import { Section, Titled } from "./Section";

function Filings({ symbol }: { symbol: string }) {
  const t = useT();
  return (
    <Titled title={t("stock.filingsH")}>
      <Section
        bare
        id="stock-filings"
        title={t("stock.filingsH")}
        symbol={symbol}
        updatedAt={(e) => e?.filings?.filings[0]?.disclosed_at ?? null}
        windowHours={24 * 30}
      >
        {(e) =>
          !e?.filings ? (
            <p className="pane-state empty" data-testid="stock-filings-none">
              {t("stock.none.filings")}
            </p>
          ) : (
            <ul className="k-ul k-newslist" data-testid="stock-filings">
              {e.filings.filings.map((f) => (
                <li key={f.id} className="k-news">
                  <span>
                    {f.url ? (
                      <a href={f.url} target="_blank" rel="noreferrer noopener">
                        <b>{plainText(f.headline)}</b>
                      </a>
                    ) : (
                      <b>{plainText(f.headline)}</b>
                    )}
                    <span className="k-note">
                      {" "}
                      {t("fig.dayTime", { v: v.dayTime(f.disclosed_at) })}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Section>
    </Titled>
  );
}

export function FilingsSection({ symbol }: { symbol: string }) {
  return (
    <Bannered screen="stock" section="filings" quiet>
      <Filings symbol={symbol} />
    </Bannered>
  );
}
