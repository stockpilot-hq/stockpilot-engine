// One compact story row, the same everywhere in the list: a direction dot, a headline clamped to 2 lines, then source, time and
// direction. The card row sits in a stock's card; the feed row (India, World, Archive) adds a topic tile, a "Region · Topic" label and chips
// for stocks of ours.
import type { NewsStory, StoryStock } from "@stockpilot/contract";
import { plainText } from "../../format";
import { useT, v } from "../../words";
import { StockLink } from "../_kit/StockLink";

type Direction = StoryStock["direction"];

function Meta({ s, direction, big }: { s: NewsStory; direction: Direction | null; big: boolean }) {
  const t = useT();
  return (
    <p className="mk-meta">
      <span>{s.source}</span>
      <span>{t("fig.dayTime", { v: v.dayTime(s.published_at) })}</span>
      {direction ? (
        <span className={`mk-dir ${direction}`}>{t(`mk.news.dir.${direction}`)}</span>
      ) : null}
      {big ? <span className="mk-big">{t("mk.news.big")}</span> : null}
    </p>
  );
}

/** The headline is the control that picks the row (the pane then shows the stock, or the story with its link out). */
function Title({ s, onPick }: { s: NewsStory; onPick: () => void }) {
  return (
    <button type="button" className="mk-title" data-testid="story-title" onClick={onPick}>
      {plainText(s.title)}
    </button>
  );
}

/** A story in a stock's card: a dot for which way it moves the stock, the headline (2 lines at most), then source, time and direction. */
export function CardStoryRow({
  s,
  direction,
  big,
  onPick,
}: {
  s: NewsStory;
  direction: Direction;
  big: boolean;
  onPick: () => void;
}) {
  return (
    <li className="mk-story" data-testid="card-story-row">
      <i className={`mk-dot ${direction}`} aria-hidden="true" />
      <div className="mk-sbody">
        <button type="button" className="mk-title" data-testid="card-story" onClick={onPick}>
          {plainText(s.title)}
        </button>
        <Meta s={s} direction={direction} big={big} />
      </div>
    </li>
  );
}

/** A story in India, World or the Archive. `ours` are the stocks of ours it names (empty in the Archive). */
export function FeedStoryRow({
  s,
  region,
  ours = [],
  roleOf,
  big = false,
  onPick,
}: {
  s: NewsStory;
  region: string;
  ours?: StoryStock[];
  roleOf?: (x: StoryStock) => "hold" | "watch";
  big?: boolean;
  onPick: () => void;
}) {
  const t = useT();
  const topic = s.sector ?? t(`mk.news.kind.${s.kind}`);
  const direction = ours[0]?.direction ?? null;
  return (
    <li className="mk-story feed">
      <span className="mk-tile" aria-hidden="true">
        {topic.slice(0, 1).toUpperCase()}
      </span>
      <div className="mk-sbody">
        <p className="mk-label">{`${region} · ${topic}`}</p>
        <Title s={s} onPick={onPick} />
        <Meta s={s} direction={direction} big={big} />
        {ours.length ? (
          <p className="mk-chips">
            {ours.map((x) => (
              <StockLink
                key={x.symbol}
                symbol={x.symbol}
                className={`mk-chip ${roleOf?.(x) ?? "watch"}`}
              >
                <span data-testid="story-chip">{x.name}</span>
              </StockLink>
            ))}
          </p>
        ) : null}
      </div>
    </li>
  );
}
