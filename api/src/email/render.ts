// The morning email, rendered as HTML by the Worker from the Today build; the Apps Script only fetches and sends it. Two
// versions, each in English or Bengali: the owner's (every reason, the date of the holdings, the Jobs that did not run) and the
// reader's (plain words: the line, each call with its first reason, the market and the filings).
import { strengthOf, type TodayResponse } from "@stockpilot/contract";
import type { HealthLine } from "../admin/jobhealth";

export type Lang = "en" | "bn";
export type Who = "owner" | "reader";
export type EmailData = {
  /** The IST day the email is for. */
  date: string;
  today: TodayResponse;
  /** The morning Jobs' results from the controls store; the owner's copy names the ones that did not run well. */
  jobs: HealthLine[];
};

const WORDS = {
  en: {
    morning: "Morning",
    sell: "Sell",
    trim: "Trim",
    buy: "Buy",
    held: "held",
    watched: "watched",
    chance: (n: number) => `${n} in 100 chance of beating the Nifty`,
    price: (p: string, on: string) => `price ${p} on ${on}`,
    callsAsOf: (day: string) => `Calls made on ${day}.`,
    market: "The market",
    filings: "Filings on your stocks",
    holdingsAsOf: (day: string) => `Holdings as of ${day}.`,
    jobs: "Did the morning run work?",
    allJobs: "Every Job ran.",
    failed: "FAILED",
    skipped: "skipped",
    silent: "no result yet",
  },
  bn: {
    morning: "সুপ্রভাত",
    sell: "বিক্রি",
    trim: "কিছুটা বিক্রি",
    buy: "কেনা",
    held: "আছে",
    watched: "নজরে",
    chance: (n: number) => `নিফটিকে হারানোর সম্ভাবনা ১০০-তে ${n}`,
    price: (p: string, on: string) => `দাম ${p}, ${on} তারিখে`,
    callsAsOf: (day: string) => `${day} তারিখের পরামর্শ।`,
    market: "বাজার",
    filings: "আপনার শেয়ারের নথি",
    holdingsAsOf: (day: string) => `${day} পর্যন্ত থাকা শেয়ার।`,
    jobs: "সকালের কাজ ঠিকমতো হয়েছে?",
    allJobs: "সব কাজ হয়েছে।",
    failed: "ব্যর্থ",
    skipped: "বাদ গেছে",
    silent: "এখনও কোনো ফল নেই",
  },
} as const;

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string,
  );
const section = (title: string, body: string) => (body ? `<h2>${esc(title)}</h2>${body}` : "");
const list = (items: string[]) =>
  items.length ? `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>` : "";
const price = (n: number) => `₹${Number(n.toFixed(2)).toLocaleString("en-IN")}`;

const FILINGS_SHOWN = 5;

function calls(d: EmailData, who: Who, lang: Lang): string {
  const w = WORDS[lang];
  return list(
    d.today.calls.map((c) => {
      const reasons = who === "owner" ? c.why : c.why.slice(0, 1);
      const facts =
        who === "owner"
          ? `<br><small>${[
              c.chance === null ? null : w.chance(strengthOf(c.chance)),
              w.price(price(c.price), c.price_on),
              c.held ? w.held : w.watched,
            ]
              .filter(Boolean)
              .map((s) => esc(s as string))
              .join(" · ")}</small>`
          : "";
      return `<strong>${esc(w[c.action])}: ${esc(c.name)} (${esc(c.symbol)})</strong>${facts}${reasons
        .map((r) => `<br>${esc(r[lang])}`)
        .join("")}`;
    }),
  );
}

function filings(d: EmailData): string {
  return list(
    d.today.events.rows
      .slice(0, FILINGS_SHOWN)
      .map((e) => (e.url ? `<a href="${esc(e.url)}">${esc(e.headline)}</a>` : esc(e.headline))),
  );
}

/** The Jobs that did not run well, named; green ones stay out of the way. */
function jobs(d: EmailData, lang: Lang): string {
  const w = WORDS[lang];
  const bad = d.jobs.filter((j) => j.colour !== "green");
  if (!bad.length) return `<p>${esc(w.allJobs)}</p>`;
  return list(
    bad.map((j) => {
      const state = j.colour === "red" ? w.failed : j.colour === "amber" ? w.skipped : w.silent;
      return `${esc(j.job)}: <strong>${esc(state)}</strong>${j.colour === "unknown" ? "" : ` ${esc(j.text)}`}`;
    }),
  );
}

export function renderEmail(d: EmailData, who: Who, lang: Lang = "en"): string {
  const w = WORDS[lang];
  const owner = who === "owner";
  const t = d.today;
  const parts = [
    `<p><strong>${esc(t.line[lang])}</strong></p>`,
    calls(d, who, lang),
    t.as_of && t.calls.length ? `<p><small>${esc(w.callsAsOf(t.as_of))}</small></p>` : "",
    owner && t.holdings_as_of
      ? `<p><small>${esc(w.holdingsAsOf(t.holdings_as_of))}</small></p>`
      : "",
    section(w.market, t.market ? `<p>${esc(t.market[lang])}</p>` : ""),
    section(w.filings, filings(d)),
    owner ? section(w.jobs, jobs(d, lang)) : "",
  ];
  return `<!doctype html><html lang="${lang}"><body style="font-family:sans-serif;max-width:640px"><h1>${esc(w.morning)}, ${esc(d.date)}</h1>${parts.join("")}</body></html>`;
}
