// Every cache key of the screen-reading module, in one shape: `[kind, ...parts]`. Only this file writes a key (a reader names one
// through these); nothing else writes a key, so a typo cannot make a silent second request.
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
/** One Admin read: the overview, the state, the limits card, the monitor. */
export const adminKey = (part: "overview" | "state" | "limits" | "monitor") =>
  ["admin", part] as const;
export const feedbackKey = ["feedback"] as const;
export const syncKey = ["sync"] as const;

/** The persisted-cache rule: screen and route reads are saved for the next open; nothing else is. */
export const isPersistedKey = (key: readonly unknown[]) => key[0] === "pane";
