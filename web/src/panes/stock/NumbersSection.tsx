// The key numbers (N2): a three-column grid of the rows that have data, each a label, a bar of the mark against its usual range and a
// right-aligned value. What we do not have is one muted line per block, never a blank row. Hovering a row says what it means.
import { useState } from "react";
import { Bannered } from "../../panekit";
import { fill } from "../../panekit/freshness";
import { priceNow, usePrices } from "../../panekit/overlay";
import { useWords } from "../../words";
import { Sec } from "../_kit/ui";
import { type Block, markAt, numberBlocks, type Row, zoneOf } from "./numbersgrid";
import { atClose, Section } from "./Section";

function RangeBar({ row }: { row: Row }) {
  const b = row.bar;
  if (!b) return <span className="rbw" />;
  const zone = zoneOf(b);
  return (
    <span className="rbw">
      <span className="rb">
        {zone ? (
          <i className="z" style={{ left: `${zone.left}%`, width: `${zone.width}%` }} />
        ) : null}
        <i
          className="m"
          data-testid={row.key === "range" ? "stock-range-marker" : undefined}
          style={{ left: `${markAt(b).toFixed(0)}%` }}
        />
      </span>
    </span>
  );
}

function BlockView({ b, onMean }: { b: Block; onMean: (text: string | null) => void }) {
  const t = useWords();
  return (
    <div className="kb" data-testid={`numbers-${b.id}`}>
      <h4>{b.title}</h4>
      {b.rows.map((r) => (
        // A button, so a keyboard reader can focus a row and hear its meaning as a mouse reader sees it.
        <button
          type="button"
          key={r.key}
          className="kr"
          onMouseEnter={() => onMean(`${r.label}. ${r.mean}`)}
          onMouseLeave={() => onMean(null)}
          onFocus={() => onMean(`${r.label}. ${r.mean}`)}
          onBlur={() => onMean(null)}
        >
          <span className="lb">{r.label}</span>
          <RangeBar row={r} />
          <span className="vv num">{r.value}</span>
        </button>
      ))}
      {b.missing.length ? (
        <p className="kmiss">{fill(t("stock.g.missing"), { list: b.missing.join(", ") })}</p>
      ) : null}
    </div>
  );
}

function Grid({ symbol }: { symbol: string }) {
  const t = useWords();
  const prices = usePrices();
  const [mean, setMean] = useState<string | null>(null);
  return (
    <Section
      bare
      id="stock-numbers"
      title={t("stock.numbersH")}
      symbol={symbol}
      updatedAt={(e) => (e?.head ? atClose(e.head.as_of) : null)}
      windowHours={72}
    >
      {(e) => {
        const price = e?.head ? priceNow(e.head, symbol, prices).close : null;
        return (
          <div data-testid="numbers-grid">
            <p className="kleg">{t("stock.g.legend")}</p>
            <div className="nk3">
              {numberBlocks(e, price, t).map((b) => (
                <BlockView key={b.id} b={b} onMean={setMean} />
              ))}
            </div>
            <p className="kmean" data-testid="numbers-meaning" aria-live="polite">
              {mean ?? t("stock.g.hover")}
            </p>
          </div>
        );
      }}
    </Section>
  );
}

export function NumbersSection({ symbol }: { symbol: string }) {
  const t = useWords();
  return (
    <Bannered screen="stock" section="numbers" quiet>
      <Sec icon="facts" title={t("stock.numbersH")} sub={t("stock.numbersP")}>
        <Grid symbol={symbol} />
      </Sec>
    </Bannered>
  );
}
