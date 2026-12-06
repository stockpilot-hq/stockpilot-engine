// The Worker's own typed read of a screen (ADR 0020): the run pointer, then the screen at that run's address, checked against its
// schema. The morning email reads Today through it, so the email and the app show the same stored screen. Both reads are store reads
// (one KV read each, or one D1 row each on the fallback); nothing is composed here.
import {
  RUN_POINTER_KEY,
  RunPointer,
  type ScreenName,
  type ScreenOf,
  type StockEntry,
  type StockScreenName,
  StockShardScreen,
  screenKey,
  screenShape,
  stockScreenName,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { screenStoreOf } from "./store";

/** The newest run's screen, or null while no run is published or the screen is not in it (or does not match its schema). */
export async function readScreen<N extends ScreenName>(
  ctx: Pick<Ctx, "env" | "d1">,
  name: N,
): Promise<ScreenOf<N> | null> {
  const store = screenStoreOf(ctx);
  const run = await currentRun(store);
  if (run === null) return null;
  const body = await store.get(screenKey(run, name));
  if (body === null) return null;
  const screen = screenShape(name).safeParse(parseJson(body));
  return screen.success ? (screen.data as ScreenOf<N>) : null;
}

/** The entries of these stocks in their shard screens (`stock-NN`) of the newest run, by symbol: one pointer read, then one read
 * per shard the stocks hash into. A stock no shard holds, or a shard that is not stored, is left out. */
export async function readStockEntries(
  ctx: Pick<Ctx, "env" | "d1">,
  symbols: string[],
): Promise<Map<string, StockEntry>> {
  const out = new Map<string, StockEntry>();
  const store = screenStoreOf(ctx);
  const run = await currentRun(store);
  if (run === null) return out;
  const shards = new Map<StockScreenName, string[]>();
  for (const s of new Set(symbols)) {
    const name = stockScreenName(s);
    shards.set(name, [...(shards.get(name) ?? []), s]);
  }
  await Promise.all(
    [...shards].map(async ([name, wanted]) => {
      const body = await store.get(screenKey(run, name));
      const screen = body === null ? null : StockShardScreen.safeParse(parseJson(body));
      for (const s of wanted) {
        const entry = screen?.success ? screen.data.body.stocks[s] : undefined;
        if (entry) out.set(s, entry);
      }
    }),
  );
  return out;
}

/** The run the pointer names, or null while none is published (or the pointer is corrupt). */
async function currentRun(store: ReturnType<typeof screenStoreOf>): Promise<string | null> {
  const pointer = await store.get(RUN_POINTER_KEY);
  if (pointer === null) return null;
  const run = RunPointer.safeParse(parseJson(pointer));
  return run.success ? run.data.run : null;
}

/** A stored value that is not JSON reads as nothing, so the schema check rejects it instead of the read throwing. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
