// What the Ideas screen reads: the night's ranked candidates.
import { z } from "zod";
import { IsoDate } from "../core/time";
import { PayloadEnvelope } from "./envelope";

/** The reason a stock is on the Ideas list: one plain sentence in both languages. */
const IdeaWhy = z.object({
  key: z.string().min(1),
  en: z.string().min(1),
  bn: z.string().min(1),
});

/** A rank Family's past-data result (ADR 0016): `counted` when it has an evidence grade and has not failed; `status` "untested" is too little
 * history to say. `ic` is the mean rank correlation of its score with the next three months' return, `hit` the share of months it was positive,
 * `spread` the best fifth of stocks minus the worst fifth in percent, `t` the IC over its standard error. */
const RankFamily = z.object({
  name: z.string().min(1),
  grade: z.string(),
  status: z.enum(["passed", "failed", "untested"]),
  counted: z.boolean(),
  months: z.number().int().min(0),
  ic: z.number().nullable(),
  hit: z.number().nullable(),
  spread: z.number().nullable(),
  t: z.number().nullable(),
});

/** The sector indices against the Nifty 50, a point a week: `rs` is the index over the Nifty 50, 100 at the first day (null before the index
 * began), `m6` the six-month rise past the Nifty 50's in percentage points. Strongest first. */
const SectorStrength = z.object({
  dates: z.array(IsoDate),
  series: z.array(
    z.object({
      name: z.string().min(1),
      m6: z.number().nullable(),
      rs: z.array(z.number().nullable()),
    }),
  ),
});

/** The red flags that cap a stock's rank (the rank Job's `flags`): little traded, on the exchange's surveillance list, a heavy share of the promoters'
 * holding pledged, a volume spike, an extreme share of the day's volume taken for delivery. */
const RED_FLAGS = ["thin", "surveillance", "pledge", "volume", "delivery"] as const;
export const RedFlag = z.enum(RED_FLAGS);
export type RedFlag = z.infer<typeof RedFlag>;

/** One Ideas candidate: the stock, its closes, its figures (percent) and the one plain sentence on why. `m6` and `m12` are the rise from six and twelve
 * months ago to a month ago, `gap` the distance below the 1-year high; `shadow` is the stock's place in the shadow rank (every Family, counted
 * or not; 0: none). `isin` joins the owner's holdings. */
export const IdeaCandidate = z.object({
  symbol: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  sector: z.string(),
  close: z.number(),
  /** The close before `close`, exact; null when the stock has none. */
  prev_close: z.number().nullable(),
  m6: z.number().nullable(),
  m12: z.number().nullable(),
  gap: z.number().nullable(),
  shadow: z.number().int(),
  why: IdeaWhy,
});
export type IdeaCandidate = z.infer<typeof IdeaCandidate>;

/** `ideas.ranking`: the top candidates of the night's rank, best first, with `ranked` of `universe` stocks ranked. A red-flagged stock is
 * capped below them. Public Jobs never see what the owner holds, so the browser removes held stocks and shows 20 to 30 (`ideasFor`).
 * `families` is each Family's past-data result. */
export const IdeasRanking = z.object({
  as_of: IsoDate.nullable(),
  universe: z.number().int().min(0),
  ranked: z.number().int().min(0),
  families: z.array(RankFamily),
  sector_strength: SectorStrength,
  top: z.array(IdeaCandidate),
});
export type IdeasRanking = z.infer<typeof IdeasRanking>;

/** What `GET /api/payload/ideas` answers: the envelope with the Ideas ranking typed. */
export const IdeasPayload = PayloadEnvelope.extend({
  key: z.literal("ideas"),
  body: z.object({
    version: z.literal(1),
    sections: z.object({ ranking: IdeasRanking.optional() }),
  }),
});
export type IdeasPayload = z.infer<typeof IdeasPayload>;
