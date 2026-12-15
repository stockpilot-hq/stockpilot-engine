// The one place that spells a store key (ADR 0020, 0023). The Jobs write these keys and the Worker reads them; the formats are
// data here, `pnpm gen` writes the same templates into `py/stockpilot/keys_generated.py`, and `vector.json` is the shared test that
// both languages make the same text. A new key format is added here and nowhere else (keys.test.ts scans for strays).
import screensConfig from "../../../config/screens.json" with { type: "json" };

/** `{name}` is filled by the caller. `stockShard` is the shard of a stock, 0 to 191: the name of its screen is `stock-NN`, or `stock-NNN` from shard 100. */
export const KEY_FORMATS = {
  screen: "screen:{run}:{name}",
  runPointer: "pointer:run",
  overlay: "pointer:overlay:{name}",
  stockShard: "stock-{shard}",
} as const;

const fill = (template: string, vars: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] as string);

/** A run, screen or overlay name is one safe token: no `/`, no `:`, no `..`. */
const TOKEN = "[A-Za-z0-9][A-Za-z0-9._-]{0,63}";
const pattern = (template: string) =>
  new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, TOKEN)}$`);

export const screenKey = (run: string, name: string) => fill(KEY_FORMATS.screen, { run, name });
export const RUN_POINTER_KEY: string = KEY_FORMATS.runPointer;
export const overlayPointerKey = (name: string) => fill(KEY_FORMATS.overlay, { name });

const SCREEN_KEY = pattern(KEY_FORMATS.screen);
const POINTER_KEYS = [pattern(KEY_FORMATS.runPointer), pattern(KEY_FORMATS.overlay)];
export const isScreenKey = (key: string) => SCREEN_KEY.test(key);
export const isPointerKey = (key: string) => POINTER_KEYS.some((p) => p.test(key));

/** The news archive (#458, by month since #650): one overlay holds one month's days of stories, `news.2026-12`, and one lists the days that have any, `news-days`. */
export const NEWS_DAYS_OVERLAY = "news-days";
/** The latest news, rewritten every 15 minutes in market hours (#446). */
export const NEWS_LATEST_OVERLAY = "news-latest";
/** The calls recomputed in market hours: one overlay holds them all, keyed by stock symbol (one KV write a run). */
export const CALLS_OVERLAY = "calls";
/** The overlay of one month of the archive: `news.2026-12`. */
export const newsMonthOverlayName = (month: string) => `news.${month}`;

/** The Analyse overlay of one stock: `analyse.TCS`; a symbol's `&` is spelled `-and-` (a store token has no `&`). */
export const analyseOverlayName = (symbol: string) =>
  `analyse.${symbol.toUpperCase().replace(/&/g, "-and-")}`;

/** How many bundles the stocks are hash-sharded into (spec #394; 192 since #426: a shard stays under 60% of the content check's 3 MB). One number in `config/screens.json`, read here and by the Jobs. */
export const STOCK_SHARDS: number = screensConfig.stock_shards;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (text: string) => {
  let c = 0xffffffff;
  for (const b of new TextEncoder().encode(text))
    c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** The shard a stock's screen lives in: crc32 of its upper-case symbol, modulo the shard count (as Python's `zlib.crc32`). */
export const stockShard = (symbol: string) => crc32(symbol.toUpperCase()) % STOCK_SHARDS;
export type StockScreenName = `stock-${string}`;
/** The screen holding a stock: `stock-07`, or `stock-118` (a shard from 100 on has three digits). */
export const stockScreenName = (symbol: string) =>
  fill(KEY_FORMATS.stockShard, {
    shard: String(stockShard(symbol)).padStart(2, "0"),
  }) as StockScreenName;
