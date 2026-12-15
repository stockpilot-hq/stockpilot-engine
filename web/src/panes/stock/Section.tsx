// A section of the stock pane: a <Pane> over the stock's shard that hands its body the stock's entry.
import {
  joinStock,
  type StockEntry,
  type StockShardScreen,
  stockScreenName,
} from "@stockpilot/contract";
import type { ReactNode } from "react";
import { Pane, type PaneProps } from "../../panekit";
import { emptyShard, useBundleLine, useFreshCall, withFreshCall } from "./useStockEntry";

/** The close of a trading day, the time a day's figures are as fresh as. */
export const atClose = (day: string) => `${day}T15:30:00+05:30`;

type SectionProps = Omit<PaneProps<StockEntry | undefined>, "screen" | "children" | "title"> & {
  title: string;
  symbol: string;
  children: (entry: StockEntry | undefined) => ReactNode;
};

/** Undefined entry means the shard has no such stock. The shard's slow content comes joined with the stock's line of the every-stock bundle. */
export function Section({ symbol, children, updatedAt, isEmpty, ...rest }: SectionProps) {
  const fresh = useFreshCall(symbol);
  const line = useBundleLine(symbol);
  const pick = (shard: StockShardScreen) =>
    withFreshCall(joinStock(shard.body.stocks[symbol], line.data), fresh);
  return (
    <Pane<StockShardScreen>
      {...(rest as Omit<PaneProps<StockShardScreen>, "children" | "updatedAt">)}
      screen={stockScreenName(symbol)}
      fetcher={emptyShard}
      ready={line.state !== "loading"}
      updatedAt={(d) => updatedAt(pick(d))}
      isEmpty={isEmpty && ((d) => isEmpty(pick(d)))}
    >
      {(d) => children(pick(d))}
    </Pane>
  );
}

/** A titled block of the pane: a 15px title, then its body. No icon tile, no sub-line (RULES 22). */
export function Titled({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="sk-sec">
      <h3>{title}</h3>
      {children}
    </section>
  );
}
