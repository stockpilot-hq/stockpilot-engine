import { z } from "zod";

export const FlagMap = z.object({ flags: z.record(z.string(), z.boolean()) });
export type FlagMap = z.infer<typeof FlagMap>;
export const FlagWrite = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  enabled: z.boolean(),
});
export const FlagWriteResponse = z.object({ key: z.string(), enabled: z.boolean() });

/** A flagged pane is hidden until its flag is switched on; an unflagged pane is always shown. */
export function paneVisible(pane: { flag?: string }, flags: Record<string, boolean>): boolean {
  return pane.flag === undefined || flags[pane.flag] === true;
}

/**
 * Banner flags: a screen, or one section of it, can be put "under maintenance" by the owner in Admin.
 * `banner.<screen>` or `banner.<screen>.<section>`; true shows only the banner. A screen with no row
 * follows the release plan below; an explicit row always wins. A bannered screen bannered whole
 * hides its sections too.
 */
export const BANNER_PREFIX = "banner.";
export const bannerKey = (screen: string, section?: string) =>
  section ? `${BANNER_PREFIX}${screen}.${section}` : `${BANNER_PREFIX}${screen}`;
/** The four tabs (Today, Watchlist, Ideas, Market & News), the stock pane, Feedback and Marks are live; every other screen starts bannered. */
export const LIVE_SCREENS = [
  "today",
  "watchlist",
  "ideas",
  "market",
  "stock",
  "feedback",
  "marks",
] as const;
/** Screens the owner needs to reach whatever the banners say, or that are plumbing: never bannered by default. */
export const ALWAYS_OPEN_SCREENS = ["admin", "signin", "sync", "ping", "more"] as const;
const OPEN: readonly string[] = [...LIVE_SCREENS, ...ALWAYS_OPEN_SCREENS];

/** Sections that start bannered inside a live screen (an explicit row still wins): the stock pane shows its header, chart, call and news and parks the rest until their tickets land. */
export const DEFAULT_BANNERED_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  portfolio: ["analysis", "tax", "plan"],
  stock: ["holding", "similar"],
};

/** The parts of a screen the owner can switch off on their own (Admin, Screens): the `section` of `banner.<screen>.<section>`. */
export const SCREEN_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  today: ["calls", "market"],
  portfolio: ["analysis", "tax", "plan"],
  market: ["funds", "exposure"],
  watchlist: ["added"],
  stock: [
    "head",
    "chart",
    "call",
    "analyse",
    "changed",
    "holding",
    "results",
    "numbers",
    "valuation",
    "risks",
    "promoters",
    "filings",
    "facts",
    "news",
    "similar",
  ],
};

export function isBannered(
  flags: Record<string, boolean>,
  screen: string,
  section?: string,
): boolean {
  const own = flags[bannerKey(screen)];
  const screenOn = own === undefined ? !OPEN.includes(screen) : own;
  if (screenOn || section === undefined) return screenOn;
  const row = flags[bannerKey(screen, section)];
  return row ?? DEFAULT_BANNERED_SECTIONS[screen]?.includes(section) === true;
}
