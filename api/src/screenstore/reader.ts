// The Worker's own typed read of a screen (ADR 0020): the run pointer, then the screen at that run's address, checked against its
// schema. The morning email reads Today through it, so the email and the app show the same stored screen. Both reads are store reads
// (one KV read each, or one D1 row each on the fallback); nothing is composed here.
import {
  BUNDLE_SCREEN,
  EveryStockBundle,
  joinStock,
  RUN_POINTER_KEY,
  RunPointer,
  type ScreenName,
  type ScreenOf,
  type StockEntry,
  type StockScreenName,
  StockShardScreen,
  screenKey,
  screenRun,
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
  const pointer = await currentPointer(store);
  if (pointer === null) return null;
  const body = await store.get(screenKey(screenRun(pointer, name), name));
  if (body === null) return null;
  const screen = screenShape(name).safeParse(parseJson(body));
  return screen.success ? (screen.data as ScreenOf<N>) : null;
}

/** The newest run's screen as stored, parsed and given only a frame check, not its schema: for the owner's narrowed read, which a Worker answers within
 * its CPU limit (checking 5,900 rows costs more than narrowing them). A Job's publish checks the shape before it writes (`content_check`). */
export async function readStoredScreen<N extends ScreenName>(
  ctx: Pick<Ctx, "env" | "d1">,
  name: N,
): Promise<ScreenOf<N> | null> {
  const store = screenStoreOf(ctx);
  const pointer = await currentPointer(store);
  if (pointer === null) return null;
  const body = await store.get(screenKey(screenRun(pointer, name), name));
  const screen = body === null ? undefined : parseJson(body);
  return hasScreenFrame(screen, name) ? (screen as ScreenOf<N>) : null;
}

/** The cheap check of a screen's frame (its key and a sections object), enough for a reader that narrows it to take its parts by name;
 * the rows inside are the Job's publish check's and the client's. */
function hasScreenFrame(screen: unknown, name: string): boolean {
  if (typeof screen !== "object" || screen === null) return false;
  const { key, body } = screen as { key?: unknown; body?: { sections?: unknown } | null };
  return key === name && typeof body?.sections === "object" && body.sections !== null;
}

/** The entries of these stocks by symbol, each its shard's slow content (`stock-NN`) joined with its line of the every-stock bundle: one pointer read,
 * one read of the bundle, then one read per shard the stocks hash into. A stock no shard holds, or a shard that is not stored, is left out. */
export async function readStockEntries(
  ctx: Pick<Ctx, "env" | "d1">,
  symbols: string[],
): Promise<Map<string, StockEntry>> {
  const out = new Map<string, StockEntry>();
  const store = screenStoreOf(ctx);
  const pointer = await currentPointer(store);
  if (pointer === null) return out;
  const shards = new Map<StockScreenName, string[]>();
  for (const s of new Set(symbols)) {
    const name = stockScreenName(s);
    shards.set(name, [...(shards.get(name) ?? []), s]);
  }
  const bundle = readBundleLines(store, pointer); // read beside the shards, not before them: one trip
  await Promise.all(
    [...shards].map(async ([name, wanted]) => {
      const [body, lines] = await Promise.all([
        store.get(screenKey(screenRun(pointer, name), name)),
        bundle,
      ]);
      const screen = body === null ? null : StockShardScreen.safeParse(parseJson(body));
      for (const s of wanted) {
        const entry = joinStock(screen?.success ? screen.data.body.stocks[s] : undefined, lines[s]);
        if (entry) out.set(s, entry);
      }
    }),
  );
  return out;
}

/** The every-stock bundle's lines of the newest run by symbol; none while it is not stored. */
async function readBundleLines(
  store: ReturnType<typeof screenStoreOf>,
  pointer: RunPointer,
): Promise<EveryStockBundle["body"]["stocks"]> {
  const body = await store.get(screenKey(screenRun(pointer, BUNDLE_SCREEN), BUNDLE_SCREEN));
  const screen = body === null ? null : EveryStockBundle.safeParse(parseJson(body));
  return screen?.success ? screen.data.body.stocks : {};
}

/** The run pointer, or null while none is published (or the pointer is corrupt). A screen is at `screenRun(pointer, name)`, not always at the pointer's run (#502). */
async function currentPointer(store: ReturnType<typeof screenStoreOf>): Promise<RunPointer | null> {
  const text = await store.get(RUN_POINTER_KEY);
  if (text === null) return null;
  const pointer = RunPointer.safeParse(parseJson(text));
  return pointer.success ? pointer.data : null;
}

/** A stored value that is not JSON reads as nothing, so the schema check rejects it instead of the read throwing. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
