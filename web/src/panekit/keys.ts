// Every cache key of the screen-reading module, in one shape: `[kind, ...parts]`. Only `screenReading.ts` and the readers of the
// owner-data call and overlays name them; nothing else writes a key, so a typo cannot make a silent second request.
import type { AnyScreenName } from "@stockpilot/contract";

/** A stored screen read for its pane: shared by every reader of the screen. */
export const screenKey = (name: AnyScreenName) => ["pane", "screen", name] as const;
/** A route read for its pane (an owner-data route, a computed one): shared by every reader of the route. */
export const routeKey = (path: string) => ["pane", path] as const;
/** A screen's body at one run: never changes, so it is kept for good. */
export const runKey = (name: AnyScreenName, run: string) => ["screen", name, run] as const;
export const ownerDataKey = ["owner-data"] as const;
export const overlayKey = (name: string) => ["overlay", name] as const;
export const flagsKey = ["flags"] as const;

/** The persisted-cache rule: screen and route reads are saved for the next open; nothing else is. */
export const isPersistedKey = (key: readonly unknown[]) => key[0] === "pane";
