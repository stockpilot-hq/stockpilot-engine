// Invented funds for the local database: made-up schemes with two years of made-up weekly NAVs, a Buy / Watch call on
// some, and a few held. Nothing here is real: names, codes, sizes and NAVs are all generated, the same every run.
import type { FundRow } from "@stockpilot/contract";

const HOUSES = ["Aster", "Banyan", "Cedar", "Deodar", "Elm", "Fir"];
const KINDS = [
  { name: "Flexi Cap", category: "Flexi Cap" },
  { name: "Large Cap", category: "Large Cap" },
  { name: "Mid Cap", category: "Mid Cap" },
  { name: "Small Cap", category: "Small Cap" },
  { name: "Index 50", category: "Index" },
  { name: "Short Debt", category: "Debt" },
] as const;

const r2 = (x: number) => Math.round(x * 100) / 100;
const dayText = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The Fridays going back `weeks` weeks from the last Friday on or before `last`. */
export function weeklyDays(last: string, weeks: number): string[] {
  let ms = Date.parse(`${last}T00:00:00Z`);
  while (new Date(ms).getUTCDay() !== 5) ms -= 86400000;
  const out: string[] = [];
  for (let i = 0; i < weeks; i++) out.unshift(dayText(ms - i * 7 * 86400000));
  return out;
}

/** The invented funds, as published rows (`funds` dataset). */
export function madeUpFunds(last: string): FundRow[] {
  const days = weeklyDays(last, 105);
  const rows: FundRow[] = [];
  HOUSES.forEach((amc, h) =>
    KINDS.forEach((kind, k) => {
      const i = h * KINDS.length + k;
      const drift = (kind.category === "Debt" ? 0.0012 : 0.0025) + ((i % 7) - 3) * 0.0004;
      const nav0 = 20 + ((i * 17) % 90);
      const navs = days.map((d, w) => {
        const wave = Math.sin(w * 0.21 + i) * 0.012 + Math.sin(w * 0.07 + i * 2) * 0.01;
        return [
          d,
          r2(nav0 * (1 + drift) ** w * (1 + wave * (kind.category === "Debt" ? 0.1 : 1))),
        ] as [string, number];
      });
      const nav = (navs.at(-1) as [string, number])[1];
      const back = (w: number) => (navs.at(-1 - w) as [string, number])[1];
      const r1 = r2((nav / back(52) - 1) * 100);
      const peak = navs.reduce((m, [, v]) => Math.max(m, v), 0);
      const callable = i % 3 !== 2 && kind.category !== "Debt";
      const buy = callable && i % 3 === 0;
      rows.push({
        id: `MADE${String(i).padStart(4, "0")}`,
        code: 900000 + i,
        name: `${amc} ${kind.name} Fund - Direct Growth`,
        amc: `${amc} Mutual Fund`,
        category: kind.category,
        nav,
        nav_date: last,
        ter: r2(0.2 + (i % 5) * 0.18),
        ter_regular: r2(1.1 + (i % 5) * 0.2),
        aum_cr: 800 + i * 410,
        r1,
        r3: r2(r1 * 0.9 + 2),
        r5: null,
        cat_r1: r2(r1 - 1.5 + (i % 4)),
        cat_r3: r2(r1 * 0.9 + 1),
        cat_r5: null,
        category_n: HOUSES.length,
        max_fall: r2(-((peak - Math.min(...navs.map((x) => x[1]))) / peak) * 40 - 4),
        roll_min: r2(r1 - 14),
        roll_median: r2(r1 * 0.8),
        roll_max: r2(r1 + 18),
        roll_loss_share: r2(0.05 + (i % 6) * 0.04),
        call: callable ? (buy ? "buy" : "watch") : null,
        call_chance: callable ? r2(buy ? 0.66 : 0.52) : null,
        call_cases: callable ? 90 + i : null,
        call_reasons: callable && !buy ? "Not enough past cases beat the middle fund yet." : "",
        fc_low: r2(nav * 0.94),
        fc_mid: r2(nav * 1.09),
        fc_high: r2(nav * 1.24),
        isins_json: JSON.stringify([`MADEIN${String(i).padStart(6, "0")}`]),
        navs_json: JSON.stringify(navs),
      });
    }),
  );
  return rows;
}

/** Which of them are held, with units and an average cost (invented). */
export const HELD_FUNDS = [
  { index: 0, units: 412.5, avg: 31.4 },
  { index: 7, units: 88.2, avg: 52.1 },
  { index: 14, units: 1500, avg: 24.8 },
  { index: 20, units: 260.4, avg: 40.9 },
];
