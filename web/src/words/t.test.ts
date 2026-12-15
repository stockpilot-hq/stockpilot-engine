// `t` renders typed values in the current language: one table per value kind x language.
import { describe, expect, it } from "vitest";
import { type Lang, makeT, v } from "./t";

const words = {
  "demo.money": "Value {x:money}",
  "demo.pct": "Share {x:pct}",
  "demo.signed": "Move {x:signedPct}",
  "demo.count": "{x:count} stocks",
  "demo.num": "Ratio {x:num}",
  "demo.day": "From {x:day}",
  "demo.dayTime": "At {x:dayTime}",
  "demo.time": "At {x:time}",
  "demo.days": "No close for {x:days}",
  "demo.text": "Hello {name}",
  "demo.plain": "No values",
  "demo.twice": "{a:money} then {b:money}",
};
type Demo = {
  "demo.money": { x: "money" };
  "demo.pct": { x: "pct" };
  "demo.signed": { x: "signedPct" };
  "demo.count": { x: "count" };
  "demo.num": { x: "num" };
  "demo.day": { x: "day" };
  "demo.dayTime": { x: "dayTime" };
  "demo.time": { x: "time" };
  "demo.days": { x: "days" };
  "demo.text": { name: "text" };
  "demo.plain": Record<never, never>;
  "demo.twice": { a: "money"; b: "money" };
};
// The loose call shape lets one table drive every kind; the type check below pins the strict one.
const render = (lang: Lang, key: keyof typeof words, values?: Record<string, unknown>) =>
  (makeT<Demo>(words, lang) as unknown as (k: string, vals?: unknown) => string)(key, values);

type Row = [label: string, value: unknown, en: string, bn: string];

function table(key: keyof typeof words, rows: Row[]) {
  for (const [label, value, en, bn] of rows) {
    it(`${key}: ${label}`, () => {
      expect(render("en", key, { x: value })).toBe(en);
      expect(render("bn", key, { x: value })).toBe(bn);
    });
  }
}

describe("money", () => {
  table("demo.money", [
    ["zero", v.money(0), "Value ₹0", "Value ₹০"],
    ["small keeps one decimal", v.money(12.5), "Value ₹12.5", "Value ₹১২.৫"],
    ["thousands group the Indian way", v.money(1234.56), "Value ₹1,235", "Value ₹১,২৩৫"],
    ["negative uses the minus sign", v.money(-1500), "Value −₹1,500", "Value −₹১,৫০০"],
    ["just under a lakh", v.money(99999), "Value ₹99,999", "Value ₹৯৯,৯৯৯"],
    ["a lakh", v.money(100000), "Value ₹1.00 lakh", "Value ₹১.০০ লাখ"],
    ["lakhs", v.money(-1234567), "Value −₹12.35 lakh", "Value −₹১২.৩৫ লাখ"],
    ["just under a crore rolls up", v.money(9999999), "Value ₹1.00 crore", "Value ₹১.০০ কোটি"],
    ["a crore", v.money(10000000), "Value ₹1.00 crore", "Value ₹১.০০ কোটি"],
    ["crores", v.money(256000000), "Value ₹25.60 crore", "Value ₹২৫.৬০ কোটি"],
  ]);
});

describe("pct", () => {
  table("demo.pct", [
    ["zero", v.pct(0), "Share 0.0%", "Share ০.০%"],
    ["plain", v.pct(12.34), "Share 12.3%", "Share ১২.৩%"],
    ["negative uses the minus sign", v.pct(-2.5), "Share −2.5%", "Share −২.৫%"],
    ["more places", v.pct(12.345, 2), "Share 12.35%", "Share ১২.৩৫%"],
  ]);
});

describe("signedPct", () => {
  table("demo.signed", [
    ["positive", v.signedPct(1.26), "Move +1.3%", "Move +১.৩%"],
    ["negative", v.signedPct(-1.26), "Move −1.3%", "Move −১.৩%"],
    ["zero has no sign", v.signedPct(0), "Move 0.0%", "Move ০.০%"],
    ["rounds to zero without a minus", v.signedPct(-0.04), "Move 0.0%", "Move ০.০%"],
    ["more places", v.signedPct(5, 2), "Move +5.00%", "Move +৫.০০%"],
  ]);
});

describe("count", () => {
  table("demo.count", [
    ["zero", v.count(0), "0 stocks", "০ stocks"],
    ["small", v.count(7), "7 stocks", "৭ stocks"],
    ["lakh grouping", v.count(1234567), "12,34,567 stocks", "১২,৩৪,৫৬৭ stocks"],
    ["negative uses the minus sign", v.count(-3), "−3 stocks", "−৩ stocks"],
  ]);
});

describe("num", () => {
  table("demo.num", [
    ["whole by default", v.num(12.6), "Ratio 13", "Ratio ১৩"],
    ["places", v.num(12.345, 2), "Ratio 12.35", "Ratio ১২.৩৫"],
    ["Indian grouping", v.num(1234567.4), "Ratio 12,34,567", "Ratio ১২,৩৪,৫৬৭"],
    ["negative uses the minus sign", v.num(-1.5, 1), "Ratio −1.5", "Ratio −১.৫"],
    ["rounds to zero without a minus", v.num(-0.04, 1), "Ratio 0.0", "Ratio ০.০"],
  ]);
});

describe("day", () => {
  table("demo.day", [
    ["a day", v.day("2026-11-27"), "From 27 Nov", "From ২৭ নভে"],
    ["from a time", v.day("2026-01-05T15:30:00+05:30"), "From 5 Jan", "From ৫ জানু"],
    [
      "with the day name (Friday)",
      v.day("2026-11-27", { weekday: true }),
      "From Fri, 27 Nov",
      "From শুক্র, ২৭ নভে",
    ],
    [
      "day name Sunday",
      v.day("2026-11-29", { weekday: true }),
      "From Sun, 29 Nov",
      "From রবি, ২৯ নভে",
    ],
    [
      "day name Monday",
      v.day("2026-11-30", { weekday: true }),
      "From Mon, 30 Nov",
      "From সোম, ৩০ নভে",
    ],
    [
      "day name Saturday",
      v.day("2026-12-05", { weekday: true }),
      "From Sat, 5 Dec",
      "From শনি, ৫ ডিসে",
    ],
    ["with the year", v.day("2026-11-27", { year: true }), "From 27 Nov 2026", "From ২৭ নভে ২০২৬"],
    [
      "with the day name and year",
      v.day("2026-11-27", { weekday: true, year: true }),
      "From Fri, 27 Nov 2026",
      "From শুক্র, ২৭ নভে ২০২৬",
    ],
    ["not a day is empty", v.day("soon"), "From ", "From "],
  ]);
});

describe("dayTime", () => {
  table("demo.dayTime", [
    [
      "afternoon",
      v.dayTime("2026-11-27T15:30:00+05:30"),
      "At 27 Nov, 3:30 pm",
      "At ২৭ নভে, দুপুর ৩:৩০",
    ],
    ["morning", v.dayTime("2026-11-27T09:15"), "At 27 Nov, 9:15 am", "At ২৭ নভে, সকাল ৯:১৫"],
    ["noon", v.dayTime("2026-11-27T12:00"), "At 27 Nov, 12:00 pm", "At ২৭ নভে, দুপুর ১২:০০"],
    ["midnight", v.dayTime("2026-11-27T00:05"), "At 27 Nov, 12:05 am", "At ২৭ নভে, সকাল ১২:০৫"],
    [
      "late afternoon",
      v.dayTime("2026-11-27T16:30"),
      "At 27 Nov, 4:30 pm",
      "At ২৭ নভে, বিকেল ৪:৩০",
    ],
    ["night", v.dayTime("2026-11-27T21:00"), "At 27 Nov, 9:00 pm", "At ২৭ নভে, রাত ৯:০০"],
    ["a bare day has no clock", v.dayTime("2026-11-27"), "At 27 Nov", "At ২৭ নভে"],
    [
      "with its weekday",
      v.dayTime("2026-11-27T15:30:00+05:30", { weekday: true }),
      "At Fri, 27 Nov, 3:30 pm",
      "At শুক্র, ২৭ নভে, দুপুর ৩:৩০",
    ],
  ]);
});

describe("time", () => {
  table("demo.time", [
    ["afternoon", v.time("2026-11-27T15:30:00+05:30"), "At 3:30 pm", "At দুপুর ৩:৩০"],
    ["morning", v.time("2026-11-27T09:15"), "At 9:15 am", "At সকাল ৯:১৫"],
    ["a bare day has no clock", v.time("2026-11-27"), "At ", "At "],
  ]);
});

describe("days", () => {
  table("demo.days", [
    ["none", v.days([]), "No close for ", "No close for "],
    ["one", v.days(["2026-11-27"]), "No close for 27 Nov", "No close for ২৭ নভে"],
    [
      "several",
      v.days(["2026-11-26", "2026-11-27"]),
      "No close for 26 Nov, 27 Nov",
      "No close for ২৬ নভে, ২৭ নভে",
    ],
  ]);
});

describe("t", () => {
  it("fills plain text and number values as they are", () => {
    expect(render("en", "demo.text", { name: "Asha" })).toBe("Hello Asha");
    expect(render("bn", "demo.text", { name: 5 })).toBe("Hello 5");
  });
  it("needs no values for a plain word", () => {
    expect(render("en", "demo.plain")).toBe("No values");
  });
  it("fills the same kind twice", () => {
    expect(render("en", "demo.twice", { a: v.money(5), b: v.money(-6) })).toBe("₹5 then −₹6");
  });
  it("shows the key for an unknown word", () => {
    expect(makeT<Demo>({}, "en")("demo.plain")).toBe("demo.plain");
  });
});

describe("type check", () => {
  const demo = makeT<Demo>(words, "en");
  const real = makeT(words, "en");
  it("an unknown key, a missing value, a wrong kind or an extra value fails the type check", () => {
    // @ts-expect-error unknown key
    demo("demo.nothing");
    // @ts-expect-error missing value
    demo("demo.pct");
    // @ts-expect-error missing one of two values
    demo("demo.twice", { a: v.money(1) });
    // @ts-expect-error wrong kind of value
    demo("demo.pct", { x: v.money(1) });
    // @ts-expect-error text takes no typed value
    demo("demo.text", { name: v.money(1) });
    // @ts-expect-error unexpected value name
    demo("demo.pct", { x: v.pct(1), extra: 1 });
    // @ts-expect-error a word with no values takes none
    demo("demo.plain", { x: 1 });
    demo("demo.plain");
    demo("demo.pct", { x: v.pct(1) });
    // @ts-expect-error the generated keys reject a key no words file has
    real("no.such.key");
    real("today.title");
    expect(real("today.title")).toBe("today.title");
  });
});
