// `t(key, values)`: the one place a word is filled and a number, day or time is written for the reader.
// It owns the minus sign, the digits, the month and day names and lakh/crore, in English and Bengali.
import type { WordShapes } from "../generated/words";
import type { ValueKind } from "./shapes";

export type Lang = "en" | "bn";

const MINUS = "−";
const RS = "₹";
const MONTHS = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  bn: ["জানু", "ফেব্রু", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টে", "অক্টো", "নভে", "ডিসে"],
} as const;
const WEEKDAYS = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  bn: ["রবি", "সোম", "মঙ্গল", "বুধ", "বৃহ", "শুক্র", "শনি"],
} as const;
const BENGALI_DIGITS = "০১২৩৪৫৬৭৮৯";
const LAKH = { en: "lakh", bn: "লাখ" } as const;
const CRORE = { en: "crore", bn: "কোটি" } as const;

// The typed values a pane hands to `t`. Build them with `v`; a pane never formats one itself.
export type MoneyValue = { kind: "money"; amount: number };
export type PctValue = { kind: "pct"; ratio: number; dp: number };
export type SignedPctValue = { kind: "signedPct"; ratio: number; dp: number };
export type NumValue = { kind: "num"; n: number; dp: number };
export type CountValue = { kind: "count"; n: number };
export type DayValue = { kind: "day"; day: string; weekday: boolean; year: boolean };
export type TimeValue = { kind: "time"; at: string };
export type DaysValue = { kind: "days"; days: string[] };
export type DayTimeValue = { kind: "dayTime"; at: string; weekday: boolean };

export const v = {
  /** Rupees; a lakh or more is written in lakh or crore. */
  money: (amount: number): MoneyValue => ({ kind: "money", amount }),
  /** A percent as it is, e.g. a share: `12.3%`. */
  pct: (ratio: number, dp = 1): PctValue => ({ kind: "pct", ratio, dp }),
  /** A move in percent with its sign: `+1.3%`, `−1.3%`; zero has none. */
  signedPct: (ratio: number, dp = 1): SignedPctValue => ({ kind: "signedPct", ratio, dp }),
  /** A plain number to `dp` places, grouped the Indian way: a ratio, a multiple, a figure in crore. */
  num: (n: number, dp = 0): NumValue => ({ kind: "num", n, dp }),
  count: (n: number): CountValue => ({ kind: "count", n }),
  /** A day (YYYY-MM-DD, or an IST time); `weekday` adds its name, `year` its year. */
  day: (day: string, opts: { weekday?: boolean; year?: boolean } = {}): DayValue => ({
    kind: "day",
    day,
    weekday: opts.weekday ?? false,
    year: opts.year ?? false,
  }),
  /** The clock of an IST time (YYYY-MM-DDTHH:MM...), `3:30 pm`; nothing for a bare day. */
  time: (at: string): TimeValue => ({ kind: "time", at }),
  /** Several days, written one after another: `26 Nov, 27 Nov`. */
  days: (days: string[]): DaysValue => ({ kind: "days", days }),
  /** An IST time (YYYY-MM-DDTHH:MM...) as day and clock; a bare day has no clock. `weekday` adds the day's name. */
  dayTime: (at: string, opts: { weekday?: boolean } = {}): DayTimeValue => ({
    kind: "dayTime",
    at,
    weekday: opts.weekday ?? false,
  }),
};

type ValueOfKind = {
  text: string | number;
  money: MoneyValue;
  pct: PctValue;
  signedPct: SignedPctValue;
  count: CountValue;
  num: NumValue;
  day: DayValue;
  time: TimeValue;
  days: DaysValue;
  dayTime: DayTimeValue;
};

type Shapes = Record<string, Record<string, ValueKind>>;
/** `t(key, values)`: an unknown key, a missing or extra value or a wrong kind fails the type check. */
export type T<S extends Shapes = WordShapes> = <K extends keyof S & string>(
  key: K,
  ...values: keyof S[K] extends never ? [] : [values: { [N in keyof S[K]]: ValueOfKind[S[K][N]] }]
) => string;

const digits = (s: string, lang: Lang) =>
  lang === "bn" ? s.replace(/\d/g, (d) => BENGALI_DIGITS[Number(d)] ?? d) : s;
const signed = (negative: boolean, body: string) => (negative ? MINUS + body : body);
const grouped = (n: number, maxDp: number, minDp = 0) =>
  Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: minDp,
    maximumFractionDigits: maxDp,
  });
const fixed = (n: number, dp: number) => Math.abs(n).toFixed(dp);
/** Whether `n` shows as zero at `dp` places, so a tiny negative never reads `−0.0%`. */
const isZero = (n: number, dp: number) => Number(fixed(n, dp)) === 0;

function money(n: number, lang: Lang): string {
  const abs = Math.abs(n);
  if (abs >= 1e5) {
    const lakhs = Number((abs / 1e5).toFixed(2));
    const [amount, unit] = lakhs >= 100 ? [abs / 1e7, CRORE[lang]] : [abs / 1e5, LAKH[lang]];
    return signed(n < 0, `${RS}${digits(`${amount.toFixed(2)} ${unit}`, lang)}`);
  }
  return signed(
    n < 0 && !isZero(n, abs < 1000 ? 1 : 0),
    `${RS}${digits(grouped(n, abs < 1000 ? 1 : 0), lang)}`,
  );
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;
function day(value: string, weekday: boolean, lang: Lang, year = false): string {
  const m = DAY.exec(value);
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = `${digits(String(d), lang)} ${MONTHS[lang][mo - 1] ?? ""}${year ? ` ${digits(String(y), lang)}` : ""}`;
  return weekday
    ? `${WEEKDAYS[lang][new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]}, ${date}`
    : date;
}

function clock(at: string, lang: Lang): string {
  const m = /T(\d{2}):(\d{2})/.exec(at);
  if (!m) return "";
  const h = Number(m[1]);
  const time = digits(`${h % 12 || 12}:${m[2]}`, lang);
  if (lang === "bn") return `${h < 12 ? "সকাল" : h < 16 ? "দুপুর" : h < 18 ? "বিকেল" : "রাত"} ${time}`;
  return `${time} ${h < 12 ? "am" : "pm"}`;
}

function render(value: ValueOfKind[ValueKind], lang: Lang): string {
  if (typeof value !== "object") return String(value);
  switch (value.kind) {
    case "money":
      return money(value.amount, lang);
    case "pct":
      return signed(
        value.ratio < 0 && !isZero(value.ratio, value.dp),
        digits(`${fixed(value.ratio, value.dp)}%`, lang),
      );
    case "signedPct": {
      const sign = isZero(value.ratio, value.dp) ? "" : value.ratio < 0 ? MINUS : "+";
      return `${sign}${digits(`${fixed(value.ratio, value.dp)}%`, lang)}`;
    }
    case "count":
      return signed(value.n < 0, digits(grouped(value.n, 0), lang));
    case "num":
      return signed(
        value.n < 0 && !isZero(value.n, value.dp),
        digits(grouped(value.n, value.dp, value.dp), lang),
      );
    case "day":
      return day(value.day, value.weekday, lang, value.year);
    case "time":
      return clock(value.at, lang);
    case "days":
      return value.days.map((d) => day(d, false, lang)).join(", ");
    case "dayTime": {
      const d = day(value.at, value.weekday, lang);
      const c = clock(value.at, lang);
      return c ? `${d}, ${c}` : d;
    }
  }
}

/** Fills `{name}` and `{name:kind}` in a word's text. A word that is missing shows its key, never blank. */
export function makeT<S extends Shapes = WordShapes>(
  words: Record<string, string>,
  lang: Lang,
): T<S> {
  const t = (key: string, values: Record<string, ValueOfKind[ValueKind]> = {}): string => {
    const text = words[key];
    if (text === undefined) return key;
    return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)(?::[A-Za-z]+)?\}/g, (whole, name: string) => {
      const value = values[name];
      return value === undefined ? whole : render(value, lang);
    });
  };
  return t as unknown as T<S>;
}
