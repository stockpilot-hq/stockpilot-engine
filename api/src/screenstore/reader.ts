// The Worker's own typed read of a screen (ADR 0020): the run pointer, then the screen at that run's address, checked against its
// schema. The morning email reads Today through it, so the email and the app show the same stored screen. Both reads are store reads
// (one KV read each, or one D1 row each on the fallback); nothing is composed here.
import {
  RUN_POINTER_KEY,
  RunPointer,
  type ScreenName,
  type ScreenOf,
  screenKey,
  screenShape,
} from "@stockpilot/contract";
import type { Ctx } from "../app";
import { screenStoreOf } from "./store";

/** The newest run's screen, or null while no run is published or the screen is not in it (or does not match its schema). */
export async function readScreen<N extends ScreenName>(
  ctx: Pick<Ctx, "env" | "d1">,
  name: N,
): Promise<ScreenOf<N> | null> {
  const store = screenStoreOf(ctx);
  const pointer = await store.get(RUN_POINTER_KEY);
  if (pointer === null) return null;
  const run = RunPointer.safeParse(parseJson(pointer));
  if (!run.success) return null;
  const body = await store.get(screenKey(run.data.run, name));
  if (body === null) return null;
  const screen = screenShape(name).safeParse(parseJson(body));
  return screen.success ? (screen.data as ScreenOf<N>) : null;
}

/** A stored value that is not JSON reads as nothing, so the schema check rejects it instead of the read throwing. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
